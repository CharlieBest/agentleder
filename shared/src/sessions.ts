// Session correlation: lifecycle events from the wrapper, request tags from the proxy,
// tool events from Claude Code hooks, and commit activity from GitHub all land here.

import path from "node:path";
import { getDb } from "./db";
import { fetchGitHubActivity } from "./github/activity";

export interface FileChange {
  path: string;
  kind: "added" | "modified" | "deleted" | "renamed";
}

export type IngestEvent =
  | {
      type: "session.start";
      sessionId: string;
      agent?: string;
      harness?: string;
      repo?: string;
      branch?: string;
      workdir?: string;
      repoRoot?: string;
      startSha?: string;
    }
  | { type: "session.heartbeat"; sessionId: string; branch?: string; files?: FileChange[]; localCommits?: string[]; commits?: LocalCommitInfo[] }
  | { type: "session.end"; sessionId: string; branch?: string; exitCode?: number | null; files?: FileChange[]; localCommits?: string[]; commits?: LocalCommitInfo[] };

export interface LocalCommitInfo {
  sha: string;
  message: string;
  at: string;
}

const KINDS = new Set(["added", "modified", "deleted", "renamed"]);
const str = (v: unknown, max = 1000): string | undefined => (typeof v === "string" && v.length > 0 ? v.slice(0, max) : undefined);

/** Validate an untrusted JSON body into an IngestEvent, or return an error string. */
export function parseIngestEvent(body: unknown): IngestEvent | string {
  if (!body || typeof body !== "object") return "body must be a JSON object";
  const b = body as Record<string, unknown>;
  const sessionId = str(b.sessionId, 200);
  if (!sessionId) return "sessionId is required";
  const files = Array.isArray(b.files)
    ? (b.files as unknown[]).flatMap((f) => {
        const o = f as Record<string, unknown>;
        const p = str(o?.path, 1000);
        return p ? [{ path: p, kind: (KINDS.has(o.kind as string) ? o.kind : "modified") as FileChange["kind"] }] : [];
      }).slice(0, 5000)
    : undefined;
  const localCommits = Array.isArray(b.localCommits)
    ? (b.localCommits as unknown[]).filter((s): s is string => typeof s === "string" && /^[0-9a-f]{7,64}$/.test(s)).slice(0, 1000)
    : undefined;
  const commits = Array.isArray(b.commits)
    ? (b.commits as unknown[]).flatMap((c) => {
        const o = c as Record<string, unknown>;
        const sha = str(o?.sha, 64);
        if (!sha || !/^[0-9a-f]{7,64}$/.test(sha)) return [];
        const at = str(o.at, 40);
        return [{ sha, message: str(o.message, 1000) ?? "", at: at && !Number.isNaN(Date.parse(at)) ? at : new Date().toISOString() }];
      }).slice(0, 500)
    : undefined;
  switch (b.type) {
    case "session.start":
      return {
        type: "session.start", sessionId,
        agent: str(b.agent, 100), harness: str(b.harness, 200), repo: str(b.repo, 200), branch: str(b.branch, 300),
        workdir: str(b.workdir), repoRoot: str(b.repoRoot), startSha: str(b.startSha, 64),
      };
    case "session.heartbeat":
      return { type: "session.heartbeat", sessionId, branch: str(b.branch, 300), files, localCommits, commits };
    case "session.end":
      return { type: "session.end", sessionId, branch: str(b.branch, 300), exitCode: typeof b.exitCode === "number" ? b.exitCode : null, files, localCommits, commits };
    default:
      return `unknown event type '${String(b.type)}'`;
  }
}

function folderOf(workdir?: string, repoRoot?: string): string | undefined {
  if (!workdir || !repoRoot) return undefined;
  const rel = path.relative(repoRoot, workdir);
  return rel === "" ? "." : rel.startsWith("..") ? workdir : rel;
}

async function upsertFiles(sessionId: string, files: FileChange[], source: "git" | "hook" | "github", at = new Date()) {
  const db = getDb();
  for (const f of files) {
    await db.fileTouch.upsert({
      where: { sessionId_path_source: { sessionId, path: f.path, source } },
      create: { sessionId, path: f.path, source, changeKind: f.kind, firstSeenAt: at, lastSeenAt: at },
      update: { changeKind: f.kind, lastSeenAt: at },
    });
  }
}

/** Apply a wrapper lifecycle event. Returns the session id. */
export async function applyIngestEvent(ev: IngestEvent): Promise<string> {
  const db = getDb();
  const now = new Date();
  if (ev.type === "session.start") {
    const data = {
      agent: ev.agent, harness: ev.harness, repo: ev.repo, branch: ev.branch, workdir: ev.workdir,
      repoRoot: ev.repoRoot, folder: folderOf(ev.workdir, ev.repoRoot), startSha: ev.startSha,
    };
    await db.session.upsert({
      where: { id: ev.sessionId },
      create: { id: ev.sessionId, source: "wrapper", startedAt: now, lastHeartbeatAt: now, ...data },
      // A proxy request may have created the row first; the wrapper's facts win.
      update: { source: "wrapper", lastHeartbeatAt: now, endedAt: null, ...data },
    });
    await db.sessionEvent.create({ data: { sessionId: ev.sessionId, kind: "start", at: now, data: JSON.stringify(data) } });
    return ev.sessionId;
  }

  await ensureSession(ev.sessionId, "wrapper");
  await db.session.update({
    where: { id: ev.sessionId },
    data: {
      lastHeartbeatAt: now,
      ...(ev.branch ? { branch: ev.branch } : {}),
      ...(ev.localCommits ? { localCommits: JSON.stringify(ev.localCommits) } : {}),
      ...(ev.type === "session.end" ? { endedAt: now, exitCode: ev.exitCode ?? null } : {}),
    },
  });
  if (ev.files) await upsertFiles(ev.sessionId, ev.files, "git", now);
  for (const c of ev.commits ?? []) {
    // Local commits have no URL until GitHub sync sees them pushed; that sync fills `url` and files.
    await db.sessionCommit.upsert({
      where: { sessionId_sha: { sessionId: ev.sessionId, sha: c.sha } },
      create: { sessionId: ev.sessionId, sha: c.sha, message: c.message, authoredAt: new Date(c.at), url: "", files: "[]" },
      update: { message: c.message },
    });
  }
  if (ev.type === "session.end") {
    await db.sessionEvent.create({ data: { sessionId: ev.sessionId, kind: "end", at: now, data: JSON.stringify({ exitCode: ev.exitCode ?? null }) } });
  }
  return ev.sessionId;
}

async function ensureSession(id: string, source: string, extra: { repo?: string | null; agent?: string; harness?: string; workdir?: string } = {}) {
  const db = getDb();
  const now = new Date();
  await db.session.upsert({
    where: { id },
    create: { id, source, startedAt: now, lastHeartbeatAt: now, repo: extra.repo ?? undefined, agent: extra.agent, harness: extra.harness, workdir: extra.workdir },
    update: {},
  });
}

/** Best-effort agent name from an HTTP User-Agent. */
export function agentFromUserAgent(ua: string | null | undefined): { agent?: string; harness?: string } {
  if (!ua) return {};
  const harness = ua.split(" ")[0].slice(0, 200);
  if (/^claude-cli\//i.test(ua)) return { agent: "claude-code", harness };
  if (/^Anthropic\/JS/i.test(ua)) return { agent: "anthropic-sdk-js", harness };
  if (/^Anthropic\/Python/i.test(ua)) return { agent: "anthropic-sdk-python", harness };
  if (/^curl\//i.test(ua)) return { agent: "curl", harness };
  return { harness };
}

/** Called by the proxy for every tagged request: the request itself is a heartbeat. */
export async function touchSessionFromRequest(sessionId: string, repoTag: string | null, userAgent: string | null): Promise<void> {
  const db = getDb();
  const { agent, harness } = agentFromUserAgent(userAgent);
  await ensureSession(sessionId, "proxy", { repo: repoTag, agent, harness });
  const s = await db.session.findUnique({ where: { id: sessionId } });
  if (!s) return;
  await db.session.update({
    where: { id: sessionId },
    data: {
      lastHeartbeatAt: new Date(),
      ...(!s.repo && repoTag ? { repo: repoTag } : {}),
      ...(!s.agent && agent ? { agent } : {}),
      ...(!s.harness && harness ? { harness } : {}),
    },
  });
}

// ---- Claude Code hooks --------------------------------------------------------------
// Payload shape: https://code.claude.com/docs/en/hooks (Common input fields, PostToolUse input,
// PreToolUse "tool_input fields depend on the tool"). Write/Edit/Read file_path is absolute;
// Bash has tool_input.command; PostToolUse may carry tool_response.bashEditDiff.changedFiles.

export interface ClaudeCodeHookResult {
  sessionId: string;
  recorded: "file_edit" | "command" | "ignored";
}

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);

export async function recordClaudeCodeHook(payload: unknown, headerSessionId: string | null): Promise<ClaudeCodeHookResult | string> {
  if (!payload || typeof payload !== "object") return "body must be a JSON object";
  const p = payload as Record<string, any>;
  const ccSession = str(p.session_id, 200);
  const sessionId = headerSessionId || (ccSession ? `claude-${ccSession}` : undefined);
  if (!sessionId) return "no session: set AGENT_SESSION or send session_id";
  const tool = str(p.tool_name, 100);
  const input = (p.tool_input ?? {}) as Record<string, any>;
  const response = p.tool_response;
  const cwd = str(p.cwd);

  const db = getDb();
  await ensureSession(sessionId, "hook", { agent: "claude-code", workdir: cwd });
  const session = await db.session.findUnique({ where: { id: sessionId } });
  const root = session?.repoRoot ?? null;
  const rel = (abs: string) => {
    const norm = abs.replace(/\\/g, "/");
    if (root) {
      const r = path.relative(root, norm);
      if (r && !r.startsWith("..") && !path.isAbsolute(r)) return r.split(path.sep).join("/");
    }
    return norm;
  };
  const now = new Date();
  await db.session.update({ where: { id: sessionId }, data: { lastHeartbeatAt: now } });

  if (tool && FILE_TOOLS.has(tool)) {
    const fp = str(input.file_path) ?? str(input.notebook_path);
    if (!fp) return { sessionId, recorded: "ignored" };
    const kind: FileChange["kind"] = tool === "Write" && response && typeof response === "object" && response.type === "create" ? "added" : "modified";
    await upsertFiles(sessionId, [{ path: rel(fp), kind }], "hook", now);
    await db.sessionEvent.create({ data: { sessionId, kind: "file_edit", tool, at: now, summary: rel(fp) } });
    return { sessionId, recorded: "file_edit" };
  }

  if (tool && SHELL_TOOLS.has(tool)) {
    const command = str(input.command, 2000);
    if (!command) return { sessionId, recorded: "ignored" };
    const changed: string[] = Array.isArray(response?.bashEditDiff?.changedFiles) ? response.bashEditDiff.changedFiles.filter((x: unknown) => typeof x === "string") : [];
    if (changed.length) await upsertFiles(sessionId, changed.map((c) => ({ path: rel(c), kind: "modified" as const })), "hook", now);
    await db.sessionEvent.create({
      data: {
        sessionId, kind: "command", tool, at: now, summary: command,
        data: JSON.stringify({ description: str(input.description, 500) ?? null, cwd: cwd ?? null, durationMs: typeof p.duration_ms === "number" ? p.duration_ms : null, changedFiles: changed.map(rel) }),
      },
    });
    return { sessionId, recorded: "command" };
  }
  return { sessionId, recorded: "ignored" };
}

// ---- GitHub ---------------------------------------------------------------------------

const GH_STATUS: Record<string, FileChange["kind"]> = { added: "added", removed: "deleted", renamed: "renamed", copied: "added" };

/** Pull branch + commit activity for a session from GitHub. Never throws. */
export async function syncSessionGitHub(sessionId: string, token = process.env.GITHUB_TOKEN): Promise<{ ok: boolean; error?: string }> {
  const db = getDb();
  const s = await db.session.findUnique({ where: { id: sessionId } });
  if (!s) return { ok: false, error: "no such session" };
  if (!s.repo || !s.repo.includes("/")) return { ok: false, error: "session has no owner/repo" };
  if (!token) {
    await db.session.update({ where: { id: sessionId }, data: { githubError: "GITHUB_TOKEN not set", githubSyncedAt: new Date() } });
    return { ok: false, error: "GITHUB_TOKEN not set" };
  }

  const since = new Date(s.startedAt.getTime() - 60_000);
  const until = s.endedAt ? new Date(s.endedAt.getTime() + 60_000) : undefined;
  const r = await fetchGitHubActivity({ repo: s.repo, branch: s.branch, since, until, token });
  if (!r.ok) {
    await db.session.update({ where: { id: sessionId }, data: { githubError: r.error, githubSyncedAt: new Date() } });
    return { ok: false, error: r.error };
  }

  // With a wrapper we know exactly which commits this session made locally; only those count.
  // Without one, every commit on the branch inside the session window is attributed.
  const local: string[] | null = s.localCommits ? JSON.parse(s.localCommits) : null;
  const mine = local ? r.commits.filter((c) => local.some((l) => c.sha.startsWith(l) || l.startsWith(c.sha))) : r.commits;

  for (const c of mine) {
    await db.sessionCommit.upsert({
      where: { sessionId_sha: { sessionId, sha: c.sha } },
      create: { sessionId, sha: c.sha, message: c.message.slice(0, 5000), authoredAt: new Date(c.authoredAt), url: c.htmlUrl, files: JSON.stringify(c.files) },
      update: { message: c.message.slice(0, 5000), url: c.htmlUrl, files: JSON.stringify(c.files) },
    });
    await upsertFiles(sessionId, c.files.map((f) => ({ path: f.path, kind: GH_STATUS[f.status] ?? "modified" })), "github");
  }
  await db.session.update({
    where: { id: sessionId },
    data: {
      githubUrl: r.repo.htmlUrl, githubDefaultBranch: r.repo.defaultBranch, githubPrivate: r.repo.private,
      githubSyncedAt: new Date(), githubError: r.branch ? null : `branch '${s.branch ?? r.repo.defaultBranch}' not on GitHub (not pushed yet?)`,
    },
  });
  return { ok: true };
}

/** Session liveness for display. */
export function sessionStatus(s: { endedAt: Date | null; lastHeartbeatAt: Date }, now = Date.now()): "live" | "idle" | "ended" {
  if (s.endedAt) return "ended";
  return now - s.lastHeartbeatAt.getTime() < 2 * 60_000 ? "live" : "idle";
}
