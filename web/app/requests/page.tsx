import { getDb, loadPricing } from "@agentledger/shared";
import Link from "next/link";
import { AutoRefresh } from "../auto-refresh";

export const dynamic = "force-dynamic";

const fmtInt = (n: number) => n.toLocaleString("en-GB");
const fmtUsd = (n: number) => `$${n.toFixed(n < 0.01 ? 6 : 4)}`;

export default async function RequestsPage() {
  const db = getDb();
  const pricing = loadPricing();
  const rows = await db.apiRequest.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
  const totalUsd = rows.reduce((s, r) => s + (r.costUsd ?? 0), 0);
  const fx = pricing.fx;
  const sym = fx.displayCurrency === "GBP" ? "£" : fx.displayCurrency + " ";

  return (
    <div className="space-y-4">
      <AutoRefresh />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Logged requests</h1>
          <p className="text-sm text-stone-500">
            Latest {rows.length} requests through the proxy · pricing {pricing.version}
          </p>
        </div>
        <div className="text-right">
          <div className="num text-lg font-semibold">{fmtUsd(totalUsd)}</div>
          <div className="num text-xs text-stone-500">
            ≈ {sym}
            {(totalUsd * fx.usdToDisplay).toFixed(4)} at {fx.usdToDisplay} per USD
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded border border-dashed border-stone-300 p-8 text-center text-sm text-stone-500 dark:border-stone-700">
          No requests yet. Start the proxy and set{" "}
          <code className="rounded bg-stone-200 px-1 dark:bg-stone-800">
            ANTHROPIC_BASE_URL=http://127.0.0.1:8787/t/&lt;session&gt;/&lt;owner&gt;/&lt;repo&gt;
          </code>
        </div>
      ) : (
        <div className="overflow-x-auto rounded border border-stone-200 dark:border-stone-800">
          <table className="w-full text-sm">
            <thead className="bg-stone-100 text-left text-xs uppercase tracking-wide text-stone-500 dark:bg-stone-900">
              <tr>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Session</th>
                <th className="px-3 py-2">Repo</th>
                <th className="px-3 py-2">Model</th>
                <th className="px-3 py-2 text-right">Input</th>
                <th className="px-3 py-2 text-right">Cache write</th>
                <th className="px-3 py-2 text-right">Cache read</th>
                <th className="px-3 py-2 text-right">Output</th>
                <th className="px-3 py-2 text-right">Cost (USD)</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200 dark:divide-stone-800">
              {rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="num whitespace-nowrap px-3 py-2 text-stone-500">{r.createdAt.toLocaleString("en-GB")}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {r.sessionTag ? (
                      <Link className="underline decoration-stone-300 underline-offset-2 hover:decoration-stone-600" href={`/sessions/${encodeURIComponent(r.sessionTag)}`}>
                        {r.sessionTag}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{r.repoTag ?? "—"}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {r.model ?? "—"}
                    {r.streamed && <span className="ml-1 text-stone-400">stream</span>}
                  </td>
                  <td className="num px-3 py-2 text-right">{fmtInt(r.inputTokens)}</td>
                  <td className="num px-3 py-2 text-right">{fmtInt(r.cacheWrite5mTokens + r.cacheWrite1hTokens)}</td>
                  <td className="num px-3 py-2 text-right">{fmtInt(r.cacheReadTokens)}</td>
                  <td className="num px-3 py-2 text-right">{fmtInt(r.outputTokens)}</td>
                  <td className="num px-3 py-2 text-right font-medium" title={r.costNote ?? undefined}>
                    {r.costUsd === null ? <span className="text-amber-600">unpriced</span> : fmtUsd(r.costUsd)}
                    {r.costNote && <div className="text-xs font-normal text-stone-500">{r.costNote}</div>}
                  </td>
                  <td className="px-3 py-2">
                    <span className={r.statusCode && r.statusCode < 400 ? "text-emerald-600" : "text-red-600"}>
                      {r.statusCode ?? "—"}
                    </span>
                    {r.blocked && <div className="text-xs font-medium text-red-600">blocked</div>}
                    {r.blockReason && <div className="max-w-md text-xs text-red-700 dark:text-red-400">{r.blockReason}</div>}
                    {r.error && <div className="text-xs text-red-600">{r.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
