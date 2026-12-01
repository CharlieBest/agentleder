export const fmtInt = (n: number) => n.toLocaleString("en-GB");
export const fmtUsd = (n: number) => `$${n.toFixed(n !== 0 && n < 0.01 ? 6 : n < 100 ? 4 : 2)}`;
export const fmtDisplay = (usd: number, fx: { displayCurrency: string; usdToDisplay: number }) =>
  `${fx.displayCurrency === "GBP" ? "£" : fx.displayCurrency + " "}${(usd * fx.usdToDisplay).toFixed(2)}`;
export const fmtTime = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" });

export function fmtAgo(d: Date, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - d.getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function fmtDuration(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}
