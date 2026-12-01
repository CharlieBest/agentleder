// AgentLedger local proxy. Point an agent at it with
//   ANTHROPIC_BASE_URL=http://127.0.0.1:8787/t/$AGENT_SESSION/$AGENT_REPO
// Every POST /v1/messages is forwarded to Anthropic, streamed back untouched, and logged
// (model, tokens, cost, session, repo) to the shared SQLite DB that the web app reads.

import "./env";
import http from "node:http";
import {
  agentFromUserAgent, applyIngestEvent, checkGuardrails, computeCostUsd, requestFactsFromBody, getDb, parseIngestEvent, recordClaudeCodeHook, syncSessionGitHub,
  touchSessionFromRequest, type NormalizedUsage,
} from "@agentledger/shared";
import { forwardToAnthropic } from "./providers/anthropic";
import { SseUsageParser, usageFromJsonBody } from "./providers/anthropic-usage";
import { parseTarget } from "./tags";

const HOST = "127.0.0.1"; // localhost only; v1 has no auth
const PORT = Number(process.env.AGENTLEDGER_PROXY_PORT || 8787);

function isBillable(method: string, path: string): boolean {
  return method === "POST" && /^\/v1\/messages(\?|$)/.test(path);
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function flatHeaders(h: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) if (v !== undefined) out[k] = Array.isArray(v) ? v.join(", ") : v;
  return out;
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const started = Date.now();
  const method = req.method || "GET";
  const target = parseTarget(req.url || "/", req.headers);

  if (method === "GET" && target.pathAndQuery === "/__agentledger/health") {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
    return;
  }

  const body = await readBody(req);

  if (target.pathAndQuery.startsWith("/__agentledger/")) {
    await handleIngest(method, target.pathAndQuery, body, req.headers, res);
    return;
  }

  const billable = isBillable(method, target.pathAndQuery);
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) abort.abort();
  });

  // ---- Guardrails: decide before anything is sent upstream ----
  let reservation: Reservation | null = null;
  if (billable) {
    const decision = await guard(target.sessionTag, target.repoTag, req.headers["user-agent"] || null, body);
    if (!decision.allowed) {
      // Mirrors Anthropic's own spend-limit response (400 invalid_request_error) with
      // x-should-retry: false so SDKs and agents stop instead of retrying.
      // https://platform.claude.com/docs/en/api/errors
      res.writeHead(400, { "content-type": "application/json", "x-should-retry": "false" });
      res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: decision.reason }, request_id: null }));
      console.warn(`[agentledger] BLOCKED (${decision.scope}) ${decision.reason}`);
      await logRequest({ method, path: target.pathAndQuery, sessionTag: target.sessionTag, repoTag: target.repoTag,
        userAgent: req.headers["user-agent"] || null, status: 400, streamed: false, requestId: null, error: null, usage: null,
        durationMs: Date.now() - started, blockReason: decision.reason, model: requestFactsFromBody(body).model });
      return;
    }
    reservation = decision.reservation;
  }

  let usage: NormalizedUsage | null = null;
  let status: number | null = null;
  let streamed = false;
  let requestId: string | null = null;
  let error: string | null = null;
  let sse: SseUsageParser | null = null;

  try {
    const up = await forwardToAnthropic({
      method,
      pathAndQuery: target.pathAndQuery,
      headers: flatHeaders(req.headers),
      body: method === "GET" || method === "HEAD" ? null : body,
      signal: abort.signal,
    });
    status = up.status;
    streamed = up.isEventStream;
    requestId = up.requestId;
    res.writeHead(up.status, up.headers);

    sse = up.isEventStream ? new SseUsageParser() : null;
    const jsonChunks: Buffer[] = [];
    const decoder = new TextDecoder();
    for await (const chunk of up.body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      res.write(buf);
      if (!billable) continue;
      if (sse) sse.push(decoder.decode(buf, { stream: true }));
      else jsonChunks.push(buf);
    }
    res.end();
    if (billable) {
      if (sse) {
        sse.end();
        usage = sse.usage;
      } else {
        usage = usageFromJsonBody(Buffer.concat(jsonChunks).toString("utf8"));
      }
    }
  } catch (e) {
    error = abort.signal.aborted ? "client disconnected" : (e as Error).message;
    // A stream cut off midway was still billed for what was generated: keep the usage seen so far
    // (message_start carries input + cache tokens; message_delta the output so far).
    if (billable && sse) {
      sse.end();
      if (sse.usage.model) usage = sse.usage;
    }
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "agentledger_proxy_error", message: error } }));
      status = 502;
    } else {
      res.destroy();
    }
  }

  if (!billable) return;
  try {
    await logRequest({ method, path: target.pathAndQuery, sessionTag: target.sessionTag, repoTag: target.repoTag,
      userAgent: req.headers["user-agent"] || null, status, streamed, requestId, error, usage, durationMs: Date.now() - started });
  } finally {
    reservation?.release();
  }
}

// ---- In-flight reservations, so concurrent requests can't jointly overshoot a ceiling ----
interface Reservation { release(): void }
let pendingGlobalUsd = 0;
const pendingBySession = new Map<string, number>();
let gate: Promise<unknown> = Promise.resolve();

type Guarded = { allowed: true; reservation: Reservation } | { allowed: false; scope: string; reason: string };

function guard(sessionId: string | null, repo: string | null, userAgent: string | null, body: Buffer): Promise<Guarded> {
  // Serialize check+reserve: each decision sees every earlier request's reservation.
  const run = gate.then(async (): Promise<Guarded> => {
    const facts = requestFactsFromBody(body);
    const sess = sessionId ? await getDb().session.findUnique({ where: { id: sessionId }, select: { agent: true, repo: true } }) : null;
    const d = await checkGuardrails(
      { sessionId, repo: sess?.repo ?? repo, agent: sess?.agent ?? agentFromUserAgent(userAgent).agent ?? null, ...facts },
      { globalUsd: pendingGlobalUsd, sessionUsd: sessionId ? pendingBySession.get(sessionId) ?? 0 : 0 },
    );
    if (!d.allowed) return { allowed: false, scope: d.scope, reason: d.reason };
    const est = d.estimateUsd;
    pendingGlobalUsd += est;
    if (sessionId) pendingBySession.set(sessionId, (pendingBySession.get(sessionId) ?? 0) + est);
    let released = false;
    return {
      allowed: true,
      reservation: {
        release() {
          if (released) return;
          released = true;
          pendingGlobalUsd = Math.max(0, pendingGlobalUsd - est);
          if (sessionId) {
            const left = (pendingBySession.get(sessionId) ?? 0) - est;
            if (left > 1e-12) pendingBySession.set(sessionId, left);
            else pendingBySession.delete(sessionId);
          }
        },
      },
    };
  });
  gate = run.catch(() => undefined);
  return run.catch((e) => {
    // Fail closed would stop all agents if the DB hiccups; fail open but say so loudly.
    console.error("[agentledger] guardrail check failed, allowing request:", (e as Error).message);
    return { allowed: true as const, reservation: { release() {} } };
  });
}

async function logRequest(r: {
  method: string; path: string; sessionTag: string | null; repoTag: string | null; userAgent: string | null;
  status: number | null; streamed: boolean; requestId: string | null; error: string | null;
  usage: NormalizedUsage | null; durationMs: number; blockReason?: string; model?: string | null;
}): Promise<void> {
  if (r.sessionTag) {
    try {
      await touchSessionFromRequest(r.sessionTag, r.repoTag, r.userAgent);
      maybeSyncGitHub(r.sessionTag);
    } catch (e) {
      console.error("[agentledger] failed to update session:", (e as Error).message);
    }
  }
  const u = r.usage;
  // A failed request that reports no model and no tokens produced nothing billable.
  const noUsage = !u || (!u.model && u.inputTokens === 0 && u.outputTokens === 0);
  const cost = r.blockReason
    ? { costUsd: 0, pricingVersion: null, note: "blocked by AgentLedger, not sent to provider" }
    : noUsage && (r.status === null || r.status >= 400)
    ? { costUsd: 0, pricingVersion: null, note: "error response, no usage reported" }
    : u ? computeCostUsd(u) : null;
  try {
    const row = await getDb().apiRequest.create({
      data: {
        provider: "anthropic",
        method: r.method,
        path: r.path,
        sessionTag: r.sessionTag,
        repoTag: r.repoTag,
        userAgent: r.userAgent,
        model: u?.model ?? r.model ?? null,
        blocked: !!r.blockReason,
        blockReason: r.blockReason ?? null,
        statusCode: r.status,
        streamed: r.streamed,
        upstreamRequestId: r.requestId,
        durationMs: r.durationMs,
        completedAt: new Date(),
        error: r.error,
        inputTokens: u?.inputTokens ?? 0,
        outputTokens: u?.outputTokens ?? 0,
        cacheWrite5mTokens: u?.cacheWrite5mTokens ?? 0,
        cacheWrite1hTokens: u?.cacheWrite1hTokens ?? 0,
        cacheReadTokens: u?.cacheReadTokens ?? 0,
        webSearchRequests: u?.webSearchRequests ?? 0,
        speed: u?.speed ?? null,
        inferenceGeo: u?.inferenceGeo ?? null,
        serviceTier: u?.serviceTier ?? null,
        costUsd: cost?.costUsd ?? null,
        pricingVersion: cost?.pricingVersion ?? null,
        costNote: cost?.note ?? null,
      },
    });
    const c = row.costUsd === null ? "unpriced" : `$${row.costUsd.toFixed(6)}`;
    console.log(`[agentledger] ${row.statusCode} ${row.model ?? "?"} in=${row.inputTokens} out=${row.outputTokens} ` +
      `cache_w=${row.cacheWrite5mTokens + row.cacheWrite1hTokens} cache_r=${row.cacheReadTokens} cost=${c} ` +
      `session=${row.sessionTag ?? "-"} repo=${row.repoTag ?? "-"}`);
  } catch (e) {
    console.error("[agentledger] failed to log request:", (e as Error).message);
  }
}

// ---- Local event ingest --------------------------------------------------------------
//   POST /__agentledger/events               wrapper lifecycle: session.start | session.heartbeat | session.end
//   POST /__agentledger/hooks/claude-code    Claude Code HTTP hook (PostToolUse) payloads

function json(res: http.ServerResponse, status: number, obj: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(obj));
}

async function handleIngest(method: string, p: string, body: Buffer, headers: http.IncomingHttpHeaders, res: http.ServerResponse) {
  if (method !== "POST") return json(res, 405, { error: "POST only" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8") || "null");
  } catch {
    return json(res, 400, { error: "invalid JSON" });
  }
  try {
    if (p === "/__agentledger/events") {
      const ev = parseIngestEvent(parsed);
      if (typeof ev === "string") return json(res, 400, { error: ev });
      const id = await applyIngestEvent(ev);
      if (ev.type !== "session.heartbeat") lastSync.delete(id); // force a sync at start and end
      maybeSyncGitHub(id);
      return json(res, 200, { ok: true, sessionId: id });
    }
    if (p === "/__agentledger/hooks/claude-code") {
      const h = headers["x-agentledger-session"];
      const r = await recordClaudeCodeHook(parsed, (Array.isArray(h) ? h[0] : h)?.trim() || null);
      // Hooks treat a 2xx empty body as success; never block the agent on our account.
      if (typeof r === "string") console.error("[agentledger] hook ignored:", r);
      res.writeHead(200).end();
      return;
    }
    return json(res, 404, { error: "unknown endpoint" });
  } catch (e) {
    console.error("[agentledger] ingest error:", (e as Error).message);
    return json(res, 500, { error: "ingest failed" });
  }
}

// GitHub sync: at session start/end, and at most every 5 minutes while a session is active.
const lastSync = new Map<string, number>();
const syncing = new Set<string>();
function maybeSyncGitHub(sessionId: string) {
  if (!process.env.GITHUB_TOKEN || syncing.has(sessionId)) return;
  const last = lastSync.get(sessionId) ?? 0;
  if (Date.now() - last < 5 * 60_000) return;
  lastSync.set(sessionId, Date.now());
  syncing.add(sessionId);
  syncSessionGitHub(sessionId)
    .then((r) => { if (!r.ok) console.error(`[agentledger] github sync ${sessionId}: ${r.error}`); })
    .finally(() => syncing.delete(sessionId));
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error("[agentledger] handler error:", e);
    if (!res.headersSent) res.writeHead(500).end();
  });
});

// WAL lets the dashboard read while the proxy writes, without "database is locked" stalls.
getDb()
  .$queryRawUnsafe("PRAGMA journal_mode=WAL")
  .catch((e: Error) => console.error("[agentledger] could not enable WAL:", e.message));

server.listen(PORT, HOST, () => {
  console.log(`[agentledger] proxy listening on http://${HOST}:${PORT}`);
  console.log(`[agentledger] forwarding to ${process.env.ANTHROPIC_UPSTREAM_URL || "https://api.anthropic.com"}`);
  console.log(`[agentledger] point an agent at: ANTHROPIC_BASE_URL=http://${HOST}:${PORT}/t/<session>/<owner>/<repo>`);
});
