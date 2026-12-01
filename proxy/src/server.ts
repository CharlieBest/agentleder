// AgentLedger local proxy. Point an agent at it with
//   ANTHROPIC_BASE_URL=http://127.0.0.1:8787/t/$AGENT_SESSION/$AGENT_REPO
// Every POST /v1/messages is forwarded to Anthropic, streamed back untouched, and logged
// (model, tokens, cost, session, repo) to the shared SQLite DB that the web app reads.

import "./env";
import http from "node:http";
import { computeCostUsd, getDb, type NormalizedUsage } from "@agentledger/shared";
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
  const billable = isBillable(method, target.pathAndQuery);
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) abort.abort();
  });

  let usage: NormalizedUsage | null = null;
  let status: number | null = null;
  let streamed = false;
  let requestId: string | null = null;
  let error: string | null = null;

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

    const sse = up.isEventStream ? new SseUsageParser() : null;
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
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "agentledger_proxy_error", message: error } }));
      status = 502;
    } else {
      res.destroy();
    }
  }

  if (!billable) return;
  await logRequest({ method, path: target.pathAndQuery, sessionTag: target.sessionTag, repoTag: target.repoTag,
    userAgent: req.headers["user-agent"] || null, status, streamed, requestId, error, usage, durationMs: Date.now() - started });
}

async function logRequest(r: {
  method: string; path: string; sessionTag: string | null; repoTag: string | null; userAgent: string | null;
  status: number | null; streamed: boolean; requestId: string | null; error: string | null;
  usage: NormalizedUsage | null; durationMs: number;
}): Promise<void> {
  const u = r.usage;
  // A failed request that reports no model and no tokens produced nothing billable.
  const noUsage = !u || (!u.model && u.inputTokens === 0 && u.outputTokens === 0);
  const cost = noUsage && (r.status === null || r.status >= 400)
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
        model: u?.model ?? null,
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

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error("[agentledger] handler error:", e);
    if (!res.headersSent) res.writeHead(500).end();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[agentledger] proxy listening on http://${HOST}:${PORT}`);
  console.log(`[agentledger] forwarding to ${process.env.ANTHROPIC_UPSTREAM_URL || "https://api.anthropic.com"}`);
  console.log(`[agentledger] point an agent at: ANTHROPIC_BASE_URL=http://${HOST}:${PORT}/t/<session>/<owner>/<repo>`);
});
