import Link from "next/link";
import { getDb, loadPricing } from "@agentledger/shared";
import { AutoRefresh } from "./auto-refresh";
import { Filters } from "./filters";
import { StatusDot } from "./status-dot";
import { distinctAgents, loadSessionRows, WINDOWS, type SessionRow, type WindowKey } from "../lib/activity";
import { fmtAgo, fmtDisplay, fmtInt, fmtTime, fmtUsd } from "../lib/format";

export const dynamic = "force-dynamic";

type Search = Promise<{ agent?: string; window?: string }>;

export default async function ActivityPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const windowKey = (sp.window && sp.window in WINDOWS ? sp.window : "24h") as WindowKey;
  const agent = sp.agent ?? "";
  const [rows, agents] = await Promise.all([loadSessionRows({ sinceMs: WINDOWS[windowKey], agent: agent || undefined }), distinctAgents()]);
  const fx = loadPricing().fx;
  const lastBlock = await getDb().apiRequest.findFirst({
    where: { blocked: true, createdAt: { gte: new Date(Date.now() - 3600e3) } },
    orderBy: { createdAt: "desc" },
    select: { blockReason: true, createdAt: true },
  });

  const groups = new Map<string, SessionRow[]>();
  for (const r of rows) {
    const k = r.session.repo ?? "";
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const live = rows.filter((r) => r.status === "live").length;
  const total = rows.reduce((s, r) => s + r.costUsd, 0);

  return (
    <div className="space-y-6">
      <AutoRefresh />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Live agent activity</h1>
          <p className="text-sm text-stone-500">
            {rows.length} session{rows.length === 1 ? "" : "s"} · {live} live · {fmtUsd(total)} ({fmtDisplay(total, fx)})
          </p>
        </div>
        <Filters agents={agents} agent={agent} window={windowKey} />
      </div>

      {lastBlock && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <span className="font-semibold">Blocked {fmtAgo(lastBlock.createdAt)}:</span> {lastBlock.blockReason}{" "}
          <Link href="/spend" className="underline">
            Spend &amp; guardrails
          </Link>
        </div>
      )}

      {rows.length === 0 && (
        <div className="rounded border border-dashed border-stone-300 p-8 text-center text-sm text-stone-500 dark:border-stone-700">
          No sessions in this window. Start one from your repo with{" "}
          <code className="rounded bg-stone-200 px-1 dark:bg-stone-800">agentledger run -- claude</code>
        </div>
      )}

      {[...groups.entries()].map(([repo, list]) => {
        const gh = list.find((r) => r.session.githubUrl)?.session.githubUrl;
        const cost = list.reduce((s, r) => s + r.costUsd, 0);
        return (
          <section key={repo || "untagged"} className="space-y-2">
            <div className="flex items-baseline justify-between border-b border-stone-200 pb-1 dark:border-stone-800">
              <h2 className="font-mono text-sm font-semibold">
                {repo ? gh ? <a href={gh} className="hover:underline">{repo}</a> : repo : <span className="text-stone-500">No repo tag</span>}
              </h2>
              <span className="num text-xs text-stone-500">
                {list.length} session{list.length === 1 ? "" : "s"} · {fmtUsd(cost)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="px-2 py-1.5">Session</th>
                    <th className="px-2 py-1.5">Agent</th>
                    <th className="px-2 py-1.5">Branch · folder</th>
                    <th className="px-2 py-1.5">Started</th>
                    <th className="px-2 py-1.5">Last heartbeat</th>
                    <th className="px-2 py-1.5">Files touched</th>
                    <th className="px-2 py-1.5 text-right">Tokens</th>
                    <th className="px-2 py-1.5 text-right">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200 dark:divide-stone-800">
                  {list.map((r) => (
                    <SessionTableRow key={r.session.id} r={r} fx={fx} />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function SessionTableRow({ r, fx }: { r: SessionRow; fx: { displayCurrency: string; usdToDisplay: number } }) {
  const s = r.session;
  const shown = r.files.slice(0, 3);
  return (
    <tr className="align-top">
      <td className="px-2 py-2">
        <Link href={`/sessions/${encodeURIComponent(s.id)}`} className="font-mono text-xs underline decoration-stone-300 underline-offset-2 hover:decoration-stone-600">
          {s.id}
        </Link>
        <div className="mt-1">
          <StatusDot status={r.status} />
        </div>
      </td>
      <td className="px-2 py-2">
        <div>{s.agent ?? "—"}</div>
        {s.harness && <div className="font-mono text-xs text-stone-500">{s.harness}</div>}
      </td>
      <td className="px-2 py-2 font-mono text-xs">
        <div>{s.branch ?? "—"}</div>
        <div className="text-stone-500" title={s.workdir ?? undefined}>
          {s.folder ?? s.workdir ?? "—"}
        </div>
      </td>
      <td className="num whitespace-nowrap px-2 py-2 text-stone-600 dark:text-stone-400">{fmtTime(s.startedAt)}</td>
      <td className="num whitespace-nowrap px-2 py-2 text-stone-600 dark:text-stone-400" title={s.lastHeartbeatAt.toISOString()}>
        {fmtAgo(s.lastHeartbeatAt)}
      </td>
      <td className="px-2 py-2 font-mono text-xs">
        {r.files.length === 0 ? (
          <span className="text-stone-400">none yet</span>
        ) : (
          <>
            {shown.map((f) => (
              <div key={f.path} className="max-w-72 truncate" title={f.path}>
                {f.path}
              </div>
            ))}
            {r.files.length > shown.length && <div className="text-stone-500">+{r.files.length - shown.length} more</div>}
          </>
        )}
      </td>
      <td className="num px-2 py-2 text-right" title={`in ${fmtInt(r.tokens.input)} · out ${fmtInt(r.tokens.output)} · cache write ${fmtInt(r.tokens.cacheWrite)} · cache read ${fmtInt(r.tokens.cacheRead)}`}>
        {fmtInt(r.tokens.total)}
        <div className="text-xs text-stone-500">{r.requests} req</div>
      </td>
      <td className="num px-2 py-2 text-right font-medium">
        {fmtUsd(r.costUsd)}
        <div className="text-xs font-normal text-stone-500">{fmtDisplay(r.costUsd, fx)}</div>
        {r.unpricedRequests > 0 && <div className="text-xs font-normal text-amber-600">{r.unpricedRequests} unpriced</div>}
      </td>
    </tr>
  );
}
