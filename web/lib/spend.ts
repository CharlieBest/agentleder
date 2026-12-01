import { getDb, getSettings, loadPricing, periodBounds, runRateProjection } from "@agentledger/shared";

export interface Bucket {
  key: string;
  label: string;
  costUsd: number;
  requests: number;
  href?: string;
}

function group<T>(rows: T[], keyOf: (r: T) => string, cost: (r: T) => number): Map<string, { costUsd: number; requests: number }> {
  const m = new Map<string, { costUsd: number; requests: number }>();
  for (const r of rows) {
    const k = keyOf(r);
    const e = m.get(k) ?? { costUsd: 0, requests: 0 };
    e.costUsd += cost(r);
    e.requests += 1;
    m.set(k, e);
  }
  return m;
}

const sorted = (m: Map<string, { costUsd: number; requests: number }>, label = (k: string) => k, href?: (k: string) => string | undefined): Bucket[] =>
  [...m.entries()]
    .map(([key, v]) => ({ key, label: label(key), href: href?.(key), ...v }))
    .sort((a, b) => b.costUsd - a.costUsd);

export async function loadSpend(now = new Date()) {
  const db = getDb();
  const settings = await getSettings();
  const fx = loadPricing().fx;
  const { start, end } = periodBounds(settings.resetDay, now);

  const reqs = await db.apiRequest.findMany({
    where: { createdAt: { gte: start, lt: end } },
    select: { createdAt: true, costUsd: true, sessionTag: true, repoTag: true, provider: true, model: true, blocked: true, blockReason: true },
    orderBy: { createdAt: "asc" },
  });
  const sessionIds = [...new Set(reqs.map((r) => r.sessionTag).filter((x): x is string => !!x))];
  const sessions = await db.session.findMany({ where: { id: { in: sessionIds } }, select: { id: true, agent: true, repo: true } });
  const sess = new Map(sessions.map((s) => [s.id, s]));
  const billed = reqs.filter((r) => !r.blocked);
  const cost = (r: (typeof reqs)[number]) => r.costUsd ?? 0;

  const spentUsd = billed.reduce((s, r) => s + cost(r), 0);
  const spent = spentUsd * fx.usdToDisplay;
  const projected = runRateProjection(spent, start, end, now);

  const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const byDayMap = group(billed, (r) => dayKey(r.createdAt), cost);
  const days: Bucket[] = [];
  for (let d = new Date(start); d < end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const k = dayKey(d);
    days.push({ key: k, label: d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }), ...(byDayMap.get(k) ?? { costUsd: 0, requests: 0 }) });
  }

  const blocks = reqs.filter((r) => r.blocked).reverse();

  return {
    settings,
    fx,
    period: { start, end },
    spentUsd,
    spent,
    projected,
    requests: billed.length,
    unpriced: billed.filter((r) => r.costUsd === null).length,
    byDay: days,
    byAgent: sorted(group(billed, (r) => (r.sessionTag && sess.get(r.sessionTag)?.agent) || "unknown", cost)),
    byRepo: sorted(group(billed, (r) => (r.sessionTag && sess.get(r.sessionTag)?.repo) || r.repoTag || "untagged", cost)),
    byProvider: sorted(group(billed, (r) => r.provider, cost)),
    byModel: sorted(group(billed, (r) => r.model ?? "unknown", cost)),
    bySession: sorted(
      group(billed.filter((r) => r.sessionTag), (r) => r.sessionTag!, cost),
      (k) => k,
      (k) => `/sessions/${encodeURIComponent(k)}`,
    ).slice(0, 15),
    blocks: blocks.slice(0, 10).map((b) => ({ at: b.createdAt, reason: b.blockReason ?? "", sessionId: b.sessionTag })),
  };
}
