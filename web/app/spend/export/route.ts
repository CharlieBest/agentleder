import { getDb, getSettings, loadPricing, periodBounds } from "@agentledger/shared";

export const dynamic = "force-dynamic";

const COLUMNS = [
  "timestamp", "session", "agent", "repo", "branch", "provider", "model", "status", "blocked",
  "input_tokens", "cache_write_5m_tokens", "cache_write_1h_tokens", "cache_read_tokens", "output_tokens",
  "web_search_requests", "cost_usd", "cost_display", "display_currency", "pricing_version", "cost_note", "block_reason",
] as const;

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  // Quote when needed; neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** GET /spend/export?from=YYYY-MM-DD&to=YYYY-MM-DD (defaults to the current spend period). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const settings = await getSettings();
  const { start, end } = periodBounds(settings.resetDay);
  const from = url.searchParams.get("from") ? new Date(url.searchParams.get("from") + "T00:00:00") : start;
  const to = url.searchParams.get("to") ? new Date(url.searchParams.get("to") + "T23:59:59.999") : end;
  const fx = loadPricing().fx;
  const db = getDb();

  const rows = await db.apiRequest.findMany({ where: { createdAt: { gte: from, lte: to } }, orderBy: { createdAt: "asc" } });
  const sessions = await db.session.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sessionTag).filter((x): x is string => !!x))] } } });
  const sess = new Map(sessions.map((s) => [s.id, s]));

  const lines = [COLUMNS.join(",")];
  for (const r of rows) {
    const s = r.sessionTag ? sess.get(r.sessionTag) : undefined;
    lines.push(
      [
        r.createdAt.toISOString(), r.sessionTag, s?.agent, s?.repo ?? r.repoTag, s?.branch, r.provider, r.model, r.statusCode, r.blocked,
        r.inputTokens, r.cacheWrite5mTokens, r.cacheWrite1hTokens, r.cacheReadTokens, r.outputTokens, r.webSearchRequests,
        r.costUsd?.toFixed(8), r.costUsd === null ? null : (r.costUsd * fx.usdToDisplay).toFixed(6), fx.displayCurrency,
        r.pricingVersion, r.costNote, r.blockReason,
      ].map(cell).join(","),
    );
  }
  const name = `agentledger-spend-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.csv`;
  return new Response(lines.join("\n") + "\n", {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"` },
  });
}
