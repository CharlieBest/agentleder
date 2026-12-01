import Link from "next/link";
import { buildReport, humanDate, humanRange, KIND_WORD, money, sessionSentence, summarySentence } from "@agentledger/shared";
import { parseReportParams, reportRepos } from "../../lib/report-params";

export const dynamic = "force-dynamic";

type Search = Promise<{ repo?: string; from?: string; to?: string }>;

export default async function ReportPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const repos = await reportRepos();
  const p = parseReportParams(sp, repos[0]);
  const report = p.repo ? await buildReport({ repo: p.repo, from: p.from, to: p.to }) : null;
  const pdfHref = `/report/pdf?${new URLSearchParams({ repo: p.repo, from: p.fromStr, to: p.toStr })}`;
  const input = "mt-1 rounded border border-stone-300 bg-white px-2 py-1 dark:border-stone-700 dark:bg-stone-900";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Session audit report</h1>
        <p className="text-sm text-stone-500">A one-page summary of agent work in a repo, written for someone who doesn&apos;t read code.</p>
      </div>

      <form className="flex flex-wrap items-end gap-3 text-sm" method="get">
        <label>
          <span className="block text-stone-500">Repo</span>
          <select name="repo" defaultValue={p.repo} className={input}>
            {repos.length === 0 && <option value="">No repos yet</option>}
            {repos.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="block text-stone-500">From</span>
          <input type="date" name="from" defaultValue={p.fromStr} className={input} />
        </label>
        <label>
          <span className="block text-stone-500">To</span>
          <input type="date" name="to" defaultValue={p.toStr} className={input} />
        </label>
        <button className="rounded border border-stone-300 px-3 py-1.5 hover:bg-stone-100 dark:border-stone-700 dark:hover:bg-stone-900">Update preview</button>
        {report && (
          <a href={pdfHref} className="rounded bg-stone-900 px-3 py-1.5 font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900">
            Download PDF
          </a>
        )}
      </form>

      {report && (
        <article className="mx-auto max-w-3xl rounded border border-stone-200 bg-white p-8 text-stone-900 shadow-sm dark:border-stone-800">
          <h2 className="text-2xl font-semibold">Work report: {report.repo}</h2>
          <p className="text-sm text-stone-500">
            {humanDate(report.from)} – {humanDate(report.to)} · prepared {humanDate(report.generatedAt)}
          </p>
          <p className="mt-4 leading-relaxed">{summarySentence(report)}</p>

          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              ["Sessions", String(report.totals.sessions)],
              ["Working time", humanDurationShort(report.totals.durationMs)],
              ["Files changed", String(report.totals.files)],
              ["AI cost", money(report, report.totals.costUsd)],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs uppercase tracking-wide text-stone-500">{k}</dt>
                <dd className="num text-xl font-semibold">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-6 divide-y divide-stone-200 border-t border-stone-200">
            {report.sessions.map((s) => (
              <section key={s.id} className="py-4">
                <div className="flex justify-between gap-4 font-semibold">
                  <span>
                    {humanRange(s.startedAt, s.endedAt)} · {s.agentName}
                  </span>
                  <span className="num">{money(report, s.costUsd)}</span>
                </div>
                <p className="mt-1 text-sm">{sessionSentence(report, s)}</p>
                {s.files.length > 0 && (
                  <p className="mt-2 font-mono text-xs text-stone-600">
                    Files: {s.files.map((f) => `${f.path}${f.kind && KIND_WORD[f.kind] ? ` (${KIND_WORD[f.kind]})` : ""}`).join(", ")}
                  </p>
                )}
                {s.commands.length > 0 && <p className="mt-1 font-mono text-xs text-stone-600">Commands: {s.commands.map((c) => c.command).join(" ; ")}</p>}
                {s.commits.map((c) => (
                  <p key={c.sha} className="mt-1 text-xs text-stone-600">
                    Saved {c.url ? <a className="underline" href={c.url}>{c.sha.slice(0, 7)}</a> : c.sha.slice(0, 7)}: {c.message}
                  </p>
                ))}
                <Link href={`/sessions/${encodeURIComponent(s.id)}`} className="mt-1 inline-block text-xs text-stone-400 hover:underline">
                  session {s.id}
                </Link>
              </section>
            ))}
          </div>
          <p className="mt-4 border-t border-stone-200 pt-2 text-xs text-stone-500">
            AI cost is model usage at Anthropic list prices (price table {report.pricingVersion})
            {report.currency !== "USD" && `, converted at ${report.usdToDisplay} ${report.currency} per USD`}. The PDF fits on one page, so long lists are shortened there.
          </p>
        </article>
      )}
    </div>
  );
}

function humanDurationShort(ms: number) {
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
