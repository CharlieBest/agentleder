import { getDb, sessionStatus, type Session } from "@agentledger/shared";

export const WINDOWS = { "1h": 3600e3, "24h": 86400e3, "7d": 7 * 86400e3, "30d": 30 * 86400e3, all: Infinity } as const;
export type WindowKey = keyof typeof WINDOWS;

export interface SessionFile {
  path: string;
  kind: string | null;
  sources: string[];
}

export interface SessionRow {
  session: Session;
  status: "live" | "idle" | "ended";
  files: SessionFile[];
  requests: number;
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number; total: number };
  costUsd: number;
  unpricedRequests: number;
}

export async function loadSessionRows(where: { sinceMs?: number; agent?: string; ids?: string[] }): Promise<SessionRow[]> {
  const db = getDb();
  const sessions = await db.session.findMany({
    where: {
      ...(where.ids ? { id: { in: where.ids } } : {}),
      ...(where.sinceMs !== undefined && Number.isFinite(where.sinceMs) ? { lastHeartbeatAt: { gte: new Date(Date.now() - where.sinceMs) } } : {}),
      ...(where.agent ? { agent: where.agent } : {}),
    },
    orderBy: { lastHeartbeatAt: "desc" },
    take: 500,
  });
  const ids = sessions.map((s) => s.id);
  if (!ids.length) return [];

  const [sums, unpriced, files] = await Promise.all([
    db.apiRequest.groupBy({
      by: ["sessionTag"],
      where: { sessionTag: { in: ids }, blocked: false },
      _sum: { inputTokens: true, outputTokens: true, cacheWrite5mTokens: true, cacheWrite1hTokens: true, cacheReadTokens: true, costUsd: true },
      _count: { _all: true },
    }),
    db.apiRequest.groupBy({ by: ["sessionTag"], where: { sessionTag: { in: ids }, costUsd: null, blocked: false }, _count: { _all: true } }),
    db.fileTouch.findMany({ where: { sessionId: { in: ids } }, orderBy: { path: "asc" } }),
  ]);

  const sumBy = new Map(sums.map((s) => [s.sessionTag, s]));
  const unpricedBy = new Map(unpriced.map((u) => [u.sessionTag, u._count._all]));
  const filesBy = new Map<string, Map<string, SessionFile>>();
  for (const f of files) {
    const m = filesBy.get(f.sessionId) ?? new Map<string, SessionFile>();
    const e = m.get(f.path) ?? { path: f.path, kind: f.changeKind, sources: [] };
    e.sources.push(f.source);
    if (f.source === "git") e.kind = f.changeKind; // the working tree is the latest truth
    m.set(f.path, e);
    filesBy.set(f.sessionId, m);
  }

  return sessions.map((s) => {
    const a = sumBy.get(s.id)?._sum;
    const input = a?.inputTokens ?? 0;
    const output = a?.outputTokens ?? 0;
    const cacheWrite = (a?.cacheWrite5mTokens ?? 0) + (a?.cacheWrite1hTokens ?? 0);
    const cacheRead = a?.cacheReadTokens ?? 0;
    return {
      session: s,
      status: sessionStatus(s),
      files: [...(filesBy.get(s.id)?.values() ?? [])],
      requests: sumBy.get(s.id)?._count._all ?? 0,
      tokens: { input, output, cacheWrite, cacheRead, total: input + output + cacheWrite + cacheRead },
      costUsd: a?.costUsd ?? 0,
      unpricedRequests: unpricedBy.get(s.id) ?? 0,
    };
  });
}

export async function distinctAgents(): Promise<string[]> {
  const rows = await getDb().session.findMany({ where: { agent: { not: null } }, distinct: ["agent"], select: { agent: true } });
  return rows.map((r) => r.agent!).sort();
}
