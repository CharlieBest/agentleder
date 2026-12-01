import Link from "next/link";
import { AutoRefresh } from "../auto-refresh";
import { loadSpend, type Bucket } from "../../lib/spend";
import { fmtTime, fmtUsd } from "../../lib/format";
import { saveGuardrails } from "./actions";

export const dynamic = "force-dynamic";

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default async function SpendPage() {
  const s = await loadSpend();
  const sym = s.fx.displayCurrency === "GBP" ? "£" : s.fx.displayCurrency + " ";
  const m = (usd: number) => `${sym}${(usd * s.fx.usdToDisplay).toFixed(2)}`;
  const ceiling = s.settings.monthlyCeiling;
  const pct = ceiling ? Math.min(100, (s.spent / ceiling) * 100) : 0;
  const blockedNow = ceiling !== null && s.spent >= ceiling;
  const projectedOver = ceiling !== null && s.projected > ceiling;
  const recent = s.blocks.filter((b) => Date.now() - b.at.getTime() < 24 * 3600e3);
  // A monthly-ceiling block affects every agent, so it outranks a single session's block.
  const recentBlock = recent.find((b) => b.reason.includes("monthly ceiling")) ?? recent[0] ?? null;
  const daysLeft = Math.ceil((s.period.end.getTime() - Date.now()) / 86400e3);

  return (
    <div className="space-y-8">
      <AutoRefresh ms={5000} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Spend &amp; guardrails</h1>
          <p className="text-sm text-stone-500">
            Period {dateFmt(s.period.start)} – {dateFmt(new Date(s.period.end.getTime() - 1))} · resets {dateFmt(s.period.end)} ({daysLeft} day{daysLeft === 1 ? "" : "s"})
          </p>
        </div>
        <a href="/spend/export" className="rounded border border-stone-300 px-3 py-1.5 text-sm hover:bg-stone-100 dark:border-stone-700 dark:hover:bg-stone-900">
          Export CSV
        </a>
      </div>

      {recentBlock && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <div className="font-semibold">{recentBlock.reason.includes("monthly ceiling") ? "Requests are being blocked" : "A session hit its spending ceiling"}</div>
          <p className="mt-1">{recentBlock.reason}</p>
          <p className="mt-1 text-xs opacity-75">Last block {fmtTime(recentBlock.at)}</p>
        </div>
      )}

      <section className="grid gap-6 md:grid-cols-[1fr_20rem]">
        <div className="space-y-3">
          <div className="flex items-baseline gap-3">
            <span className="num text-3xl font-semibold">{sym}{s.spent.toFixed(2)}</span>
            <span className="text-stone-500">{ceiling !== null ? `of ${sym}${ceiling.toFixed(2)} ceiling` : "no monthly ceiling set"}</span>
          </div>
          {ceiling !== null && (
            <div className="h-3 overflow-hidden rounded bg-stone-200 dark:bg-stone-800" aria-label={`${pct.toFixed(0)}% of ceiling`}>
              <div className={`h-full ${blockedNow ? "bg-red-600" : pct > 80 ? "bg-amber-500" : "bg-emerald-600"}`} style={{ width: `${pct}%` }} />
            </div>
          )}
          <p className="num text-sm text-stone-600 dark:text-stone-400">
            {fmtUsd(s.spentUsd)} across {s.requests} request{s.requests === 1 ? "" : "s"} · on pace for {sym}{s.projected.toFixed(2)} by {dateFmt(s.period.end)}
            {projectedOver && !blockedNow && <span className="ml-1 font-medium text-amber-600">which is over the ceiling</span>}
            {s.unpriced > 0 && <span className="ml-1 text-amber-600">· {s.unpriced} unpriced</span>}
          </p>
          <p className="text-xs text-stone-500">
            The proxy refuses any request that would push spend past the ceiling: spend so far + requests in flight + this request&apos;s maximum output cost
            (max_tokens × output price) and its likely input cost.
          </p>
        </div>

        <form action={saveGuardrails} className="space-y-3 rounded border border-stone-200 p-4 text-sm dark:border-stone-800">
          <h2 className="font-semibold">Guardrails</h2>
          <Field label={`Monthly ceiling (${s.settings.currency})`} name="monthlyCeiling" value={ceiling} placeholder="none" />
          <Field label={`Default per-session ceiling (${s.settings.currency})`} name="defaultSessionCeiling" value={s.settings.defaultSessionCeiling} placeholder="none" />
          <label className="block">
            <span className="text-stone-500">Resets on day of month</span>
            <input name="resetDay" type="number" min={1} max={28} defaultValue={s.settings.resetDay} className="mt-1 w-full rounded border border-stone-300 bg-white px-2 py-1 dark:border-stone-700 dark:bg-stone-900" />
          </label>
          <button className="w-full rounded bg-stone-900 px-3 py-1.5 font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900">Save</button>
          <p className="text-xs text-stone-500">Leave a ceiling empty to turn it off. Set a single session&apos;s ceiling on its session page.</p>
        </form>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Per day</h2>
        <DayBars days={s.byDay} money={m} />
      </section>

      <div className="grid gap-8 md:grid-cols-2">
        <Breakdown title="By agent" rows={s.byAgent} money={m} />
        <Breakdown title="By repo" rows={s.byRepo} money={m} />
        <Breakdown title="By provider" rows={s.byProvider} money={m} />
        <Breakdown title="By model" rows={s.byModel} money={m} />
        <Breakdown title="Top sessions" rows={s.bySession} money={m} />
        {s.blocks.length > 0 && (
          <section>
            <h2 className="mb-2 font-semibold">Blocked requests</h2>
            <ul className="space-y-2 text-sm">
              {s.blocks.map((b, i) => (
                <li key={i} className="border-b border-stone-100 pb-2 dark:border-stone-900">
                  <span className="num text-xs text-stone-500">{fmtTime(b.at)}</span>
                  <p>{b.reason}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function Field({ label, name, value, placeholder }: { label: string; name: string; value: number | null; placeholder: string }) {
  return (
    <label className="block">
      <span className="text-stone-500">{label}</span>
      <input
        name={name}
        inputMode="decimal"
        defaultValue={value ?? ""}
        placeholder={placeholder}
        className="num mt-1 w-full rounded border border-stone-300 bg-white px-2 py-1 dark:border-stone-700 dark:bg-stone-900"
      />
    </label>
  );
}

function Breakdown({ title, rows, money }: { title: string; rows: Bucket[]; money: (usd: number) => string }) {
  const max = Math.max(...rows.map((r) => r.costUsd), 0);
  return (
    <section>
      <h2 className="mb-2 font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-stone-500">No spend this period.</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-stone-100 dark:border-stone-900">
                <td className="max-w-0 truncate py-1.5 pr-3 font-mono text-xs" title={r.label}>
                  {r.href ? <Link className="underline decoration-stone-300 underline-offset-2" href={r.href}>{r.label}</Link> : r.label}
                </td>
                <td className="w-1/3 py-1.5 pr-3">
                  <div className="h-1.5 rounded bg-stone-700 dark:bg-stone-300" style={{ width: `${max ? (r.costUsd / max) * 100 : 0}%` }} />
                </td>
                <td className="num w-24 py-1.5 text-right">{money(r.costUsd)}</td>
                <td className="num w-20 py-1.5 text-right text-xs text-stone-500">{fmtUsd(r.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function DayBars({ days, money }: { days: Bucket[]; money: (usd: number) => string }) {
  const max = Math.max(...days.map((d) => d.costUsd), 0);
  return (
    <div className="flex h-32 items-end gap-1 overflow-x-auto border-b border-stone-200 pb-px dark:border-stone-800">
      {days.map((d) => (
        <div key={d.key} className="group flex min-w-5 flex-1 flex-col items-center justify-end" title={`${d.label}: ${money(d.costUsd)} (${d.requests} requests)`}>
          <div className="w-full rounded-t bg-stone-700 dark:bg-stone-300" style={{ height: `${max ? Math.max(2, (d.costUsd / max) * 112) : 0}px` }} />
          <span className="mt-1 hidden text-[10px] text-stone-500 sm:block">{d.label.split(" ")[0]}</span>
        </div>
      ))}
    </div>
  );
}
