const STYLES = {
  live: "bg-emerald-500 ring-emerald-500/30",
  idle: "bg-amber-400 ring-amber-400/30",
  ended: "bg-stone-400 ring-stone-400/20",
} as const;

export function StatusDot({ status }: { status: keyof typeof STYLES }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-stone-600 dark:text-stone-400">
      <span className={`inline-block h-2 w-2 rounded-full ring-4 ${STYLES[status]}`} />
      {status}
    </span>
  );
}
