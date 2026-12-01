// Session audit report: what each agent did in a repo over a date range, in plain terms.
// Used by the HTML preview and the PDF export so both say exactly the same thing.

import { getDb } from "./db";
import { loadPricing } from "./pricing";

export interface ReportRequest {
  repo: string;
  from: Date; // inclusive
  to: Date; // inclusive
}

export interface ReportSession {
  id: string;
  agentName: string;
  branch: string | null;
  folder: string | null;
  startedAt: Date;
  endedAt: Date; // endedAt or last heartbeat
  durationMs: number;
  finished: boolean;
  exitCode: number | null;
  costUsd: number;
  requests: number;
  blockedRequests: number;
  files: { path: string; kind: string | null }[];
  commands: { at: Date; command: string }[];
  commits: { sha: string; message: string; url: string }[];
}

export interface Report {
  repo: string;
  repoUrl: string | null;
  from: Date;
  to: Date;
  generatedAt: Date;
  currency: string;
  usdToDisplay: number;
  pricingVersion: string;
  totals: { sessions: number; costUsd: number; durationMs: number; files: number; commands: number; commits: number; agents: string[] };
  sessions: ReportSession[];
}

const AGENT_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  claude: "Claude Code",
  "anthropic-sdk-js": "Anthropic SDK (JS)",
  "anthropic-sdk-python": "Anthropic SDK (Python)",
};
export const agentDisplayName = (a: string | null) => (a ? AGENT_NAMES[a] ?? a : "Unknown agent");

export async function buildReport(r: ReportRequest): Promise<Report> {
  const db = getDb();
  const pricing = loadPricing();
  const sessions = await db.session.findMany({
    where: { repo: r.repo, startedAt: { lte: r.to }, lastHeartbeatAt: { gte: r.from } },
    orderBy: { startedAt: "asc" },
    include: {
      files: { orderBy: { path: "asc" } },
      commits: { orderBy: { authoredAt: "asc" } },
      events: { where: { kind: "command" }, orderBy: { at: "asc" } },
    },
  });
  const ids = sessions.map((s) => s.id);
  const sums = ids.length
    ? await db.apiRequest.groupBy({ by: ["sessionTag", "blocked"], where: { sessionTag: { in: ids } }, _sum: { costUsd: true }, _count: { _all: true } })
    : [];

  const out: ReportSession[] = sessions.map((s) => {
    const billed = sums.find((x) => x.sessionTag === s.id && !x.blocked);
    const blocked = sums.find((x) => x.sessionTag === s.id && x.blocked);
    const files = new Map<string, string | null>();
    for (const f of s.files) if (!files.has(f.path) || f.source === "git") files.set(f.path, f.changeKind);
    const end = s.endedAt ?? s.lastHeartbeatAt;
    return {
      id: s.id,
      agentName: agentDisplayName(s.agent),
      branch: s.branch,
      folder: s.folder,
      startedAt: s.startedAt,
      endedAt: end,
      durationMs: Math.max(0, end.getTime() - s.startedAt.getTime()),
      finished: !!s.endedAt,
      exitCode: s.exitCode,
      costUsd: billed?._sum.costUsd ?? 0,
      requests: billed?._count._all ?? 0,
      blockedRequests: blocked?._count._all ?? 0,
      files: [...files.entries()].map(([path, kind]) => ({ path, kind })),
      commands: s.events.map((e) => ({ at: e.at, command: e.summary ?? "" })),
      commits: s.commits.map((c) => ({ sha: c.sha, message: c.message.split("\n")[0], url: c.url })),
    };
  });

  const allFiles = new Set(out.flatMap((s) => s.files.map((f) => f.path)));
  return {
    repo: r.repo,
    repoUrl: sessions.find((s) => s.githubUrl)?.githubUrl ?? null,
    from: r.from,
    to: r.to,
    generatedAt: new Date(),
    currency: pricing.fx.displayCurrency,
    usdToDisplay: pricing.fx.usdToDisplay,
    pricingVersion: pricing.version,
    totals: {
      sessions: out.length,
      costUsd: out.reduce((a, s) => a + s.costUsd, 0),
      durationMs: out.reduce((a, s) => a + s.durationMs, 0),
      files: allFiles.size,
      commands: out.reduce((a, s) => a + s.commands.length, 0),
      commits: out.reduce((a, s) => a + s.commits.length, 0),
      agents: [...new Set(out.map((s) => s.agentName))],
    },
    sessions: out,
  };
}

// ---- Plain-English helpers shared by HTML and PDF ----

export function money(report: Pick<Report, "currency" | "usdToDisplay">, usd: number): string {
  const v = usd * report.usdToDisplay;
  const sym = report.currency === "GBP" ? "£" : report.currency === "USD" ? "$" : report.currency + " ";
  return `${sym}${v.toFixed(2)}`;
}

export function humanDuration(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

const d = (x: Date) => x.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const t = (x: Date) => x.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const humanDate = d;
export const humanRange = (a: Date, b: Date) => (d(a) === d(b) ? `${d(a)}, ${t(a)}–${t(b)}` : `${d(a)} ${t(a)} – ${d(b)} ${t(b)}`);

const plural = (n: number, w: string) => `${n === 0 ? "no" : n} ${w}${n === 1 ? "" : "s"}`;

/** One sentence a non-technical reader can follow. */
export function sessionSentence(r: Pick<Report, "currency" | "usdToDisplay">, s: ReportSession): string {
  const where = s.folder && s.folder !== "." ? `in the ${s.folder} folder` : "across the project";
  const branch = s.branch ? ` on the "${s.branch}" branch` : "";
  const did = [plural(s.files.length, "file") + " changed", plural(s.commands.length, "command") + " run", ...(s.commits.length ? [plural(s.commits.length, "commit") + " saved"] : [])];
  const status = s.finished ? "" : " (still running when this report was made)";
  return `${s.agentName} worked ${where}${branch} for ${humanDuration(s.durationMs)}${status}: ${did.join(", ")}. Cost ${money(r, s.costUsd)}.`;
}

export function summarySentence(r: Report): string {
  const tt = r.totals;
  if (!tt.sessions) return "No agent sessions were recorded for this project in this period.";
  return (
    `${plural(tt.sessions, "agent session")} by ${tt.agents.join(" and ")}, ${humanDuration(tt.durationMs)} of working time in total. ` +
    `${plural(tt.files, "file")} changed, ${plural(tt.commands, "command")} run${tt.commits ? `, ${plural(tt.commits, "commit")} saved` : ""}. ` +
    `Total AI cost ${money(r, tt.costUsd)}.`
  );
}

export const blockedSentence = (n: number) =>
  n === 1 ? "1 request was stopped by the spending limit." : `${n} requests were stopped by the spending limit.`;

export const KIND_WORD: Record<string, string> = { added: "new", modified: "edited", deleted: "removed", renamed: "renamed" };
