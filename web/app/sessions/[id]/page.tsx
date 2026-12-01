import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb, getSettings, loadPricing } from "@agentledger/shared";
import { saveSessionCeiling } from "../../spend/actions";
import { AutoRefresh } from "../../auto-refresh";
import { StatusDot } from "../../status-dot";
import { loadSessionRows } from "../../../lib/activity";
import { fmtAgo, fmtDisplay, fmtDuration, fmtInt, fmtTime, fmtUsd } from "../../../lib/format";

export const dynamic = "force-dynamic";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const SOURCE_LABEL: Record<string, string> = { git: "git diff", hook: "agent edit", github: "pushed commit" };

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sessionId = decodeURIComponent(id);
  const [row] = await loadSessionRows({ ids: [sessionId] });
  if (!row) notFound();
  const db = getDb();
  const [commits, requests, counts] = await Promise.all([
    db.sessionCommit.findMany({ where: { sessionId }, orderBy: { authoredAt: "asc" } }),
    db.apiRequest.findMany({ where: { sessionTag: sessionId }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.sessionEvent.groupBy({ by: ["kind"], where: { sessionId }, _count: { _all: true } }),
  ]);
  const fx = loadPricing().fx;
  const settings = await getSettings();
  const s = row.session;
  const end = s.endedAt ?? s.lastHeartbeatAt;
  const count = (k: string) => counts.find((c) => c.kind === k)?._count._all ?? 0;

  const facts: [string, React.ReactNode][] = [
    ["Repo", s.repo ? (s.githubUrl ? <a className="underline" href={s.githubUrl}>{s.repo}</a> : s.repo) : "—"],
    ["Branch", s.branch ?? "—"],
    ["Folder", s.folder ?? "—"],
    ["Working directory", s.workdir ?? "—"],
    ["Agent", [s.agent, s.harness].filter(Boolean).join(" · ") || "—"],
    ["Started", fmtTime(s.startedAt)],
    ["Last heartbeat", `${fmtAgo(s.lastHeartbeatAt)} (${fmtTime(s.lastHeartbeatAt)})`],
    ["Duration", fmtDuration(end.getTime() - s.startedAt.getTime()) + (s.endedAt ? `, exit ${s.exitCode ?? "?"}` : " so far")],
    ["Start commit", s.startSha ? s.startSha.slice(0, 10) : "—"],
    ["GitHub", s.githubError ? <span className="text-amber-600">{s.githubError}</span> : s.githubSyncedAt ? `synced ${fmtAgo(s.githubSyncedAt)}` : "not synced"],
  ];

  return (
    <div className="space-y-8">
      <AutoRefresh ms={5000} />
      <div>
        <Link href="/" className="text-sm text-stone-500 hover:underline">
          ← Activity
        </Link>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-mono text-lg font-semibold">{s.id}</h1>
            <StatusDot status={row.status} />
          </div>
          <div className="text-right">
            <div className="num text-2xl font-semibold">{fmtUsd(row.costUsd)}</div>
            <div className="num text-sm text-stone-500">
              {fmtDisplay(row.costUsd, fx)} · {fmtInt(row.tokens.total)} tokens · {row.requests} requests
            </div>
          </div>
        </div>
      </div>

      <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        {facts.map(([k, v]) => (
          <div key={k} className="flex gap-3 border-b border-stone-100 py-1 dark:border-stone-900">
            <dt className="w-36 shrink-0 text-stone-500">{k}</dt>
            <dd className="min-w-0 break-all font-mono text-xs leading-5">{v}</dd>
          </div>
        ))}
      </dl>

      <form action={saveSessionCeiling} className="flex flex-wrap items-end gap-3 rounded border border-stone-200 p-3 text-sm dark:border-stone-800">
        <input type="hidden" name="sessionId" value={s.id} />
        <label>
          <span className="block text-stone-500">Session ceiling ({settings.currency})</span>
          <input
            name="ceiling"
            inputMode="decimal"
            defaultValue={s.ceiling ?? ""}
            placeholder={settings.defaultSessionCeiling !== null ? `default ${settings.defaultSessionCeiling}` : "none"}
            className="num mt-1 w-32 rounded border border-stone-300 bg-white px-2 py-1 dark:border-stone-700 dark:bg-stone-900"
          />
        </label>
        <button className="rounded bg-stone-900 px-3 py-1.5 font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900">Set</button>
        <span className="text-xs text-stone-500">Requests that would push this session past it are refused. Empty = use the default.</span>
      </form>

      <section>
        <h2 className="mb-2 font-semibold">
          Files touched <span className="font-normal text-stone-500">({row.files.length})</span>
        </h2>
        {row.files.length === 0 ? (
          <p className="text-sm text-stone-500">No file changes recorded yet.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody className="divide-y divide-stone-200 dark:divide-stone-800">
              {row.files.map((f) => (
                <tr key={f.path}>
                  <td className="py-1.5 pr-4 font-mono text-xs">{f.path}</td>
                  <td className="py-1.5 pr-4 text-xs text-stone-500">{f.kind ?? ""}</td>
                  <td className="py-1.5 text-right text-xs text-stone-500">{f.sources.map((x) => SOURCE_LABEL[x] ?? x).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-stone-500">
          {plural(count("file_edit"), "file edit")} and {plural(count("command"), "shell command")} reported by agent hooks.
        </p>
      </section>

      {commits.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Commits</h2>
          <ul className="space-y-1 text-sm">
            {commits.map((c) => (
              <li key={c.sha} className="flex gap-3">
                {c.url ? (
                  <a href={c.url} className="font-mono text-xs underline">
                    {c.sha.slice(0, 7)}
                  </a>
                ) : (
                  <span className="font-mono text-xs" title="not pushed to GitHub yet">{c.sha.slice(0, 7)}</span>
                )}
                <span>{c.message.split("\n")[0]}</span>
                <span className="text-xs text-stone-500">{c.url ? `${(JSON.parse(c.files) as unknown[]).length} files on GitHub` : "local, not pushed"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 font-semibold">Requests</h2>
        {requests.length === 0 ? (
          <p className="text-sm text-stone-500">No model requests yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th className="py-1">Time</th>
                <th className="py-1">Model</th>
                <th className="py-1 text-right">In</th>
                <th className="py-1 text-right">Cache w/r</th>
                <th className="py-1 text-right">Out</th>
                <th className="py-1 text-right">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200 dark:divide-stone-800">
              {requests.map((r) => (
                <tr key={r.id}>
                  <td className="num py-1.5 text-stone-500">{fmtTime(r.createdAt)}</td>
                  <td className="py-1.5 font-mono text-xs">{r.model ?? `— (${r.statusCode ?? "error"})`}</td>
                  <td className="num py-1.5 text-right">{fmtInt(r.inputTokens)}</td>
                  <td className="num py-1.5 text-right">
                    {fmtInt(r.cacheWrite5mTokens + r.cacheWrite1hTokens)} / {fmtInt(r.cacheReadTokens)}
                  </td>
                  <td className="num py-1.5 text-right">{fmtInt(r.outputTokens)}</td>
                  <td className="num py-1.5 text-right">{r.costUsd === null ? <span className="text-amber-600">unpriced</span> : fmtUsd(r.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
