import { getDb } from "@agentledger/shared";

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export async function reportRepos(): Promise<string[]> {
  const rows = await getDb().session.findMany({ where: { repo: { not: null } }, distinct: ["repo"], select: { repo: true }, orderBy: { lastHeartbeatAt: "desc" } });
  return rows.map((r) => r.repo!);
}

/** Parse ?repo=&from=YYYY-MM-DD&to=YYYY-MM-DD; dates are local, `to` is inclusive. Defaults: last 7 days. */
export function parseReportParams(p: { repo?: string | null; from?: string | null; to?: string | null }, fallbackRepo?: string) {
  const today = new Date();
  const valid = (s?: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const toStr = valid(p.to) ?? ymd(today);
  const fromStr = valid(p.from) ?? ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6));
  const [fy, fm, fd] = fromStr.split("-").map(Number);
  const [ty, tm, td] = toStr.split("-").map(Number);
  return {
    repo: p.repo || fallbackRepo || "",
    fromStr,
    toStr,
    from: new Date(fy, fm - 1, fd, 0, 0, 0, 0),
    to: new Date(ty, tm - 1, td, 23, 59, 59, 999),
  };
}
