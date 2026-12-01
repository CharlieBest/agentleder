"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function Filters({ agents, agent, window }: { agents: string[]; agent: string; window: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = (key: string, value: string) => {
    const p = new URLSearchParams(params.toString());
    if (value) p.set(key, value);
    else p.delete(key);
    router.push(`${pathname}?${p}`);
  };
  const cls = "rounded border border-stone-300 bg-white px-2 py-1 text-sm dark:border-stone-700 dark:bg-stone-900";
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-2">
        <span className="text-stone-500">Agent</span>
        <select className={cls} value={agent} onChange={(e) => set("agent", e.target.value)}>
          <option value="">All agents</option>
          {agents.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        <span className="text-stone-500">Active in</span>
        <select className={cls} value={window} onChange={(e) => set("window", e.target.value)}>
          <option value="1h">last hour</option>
          <option value="24h">last 24 hours</option>
          <option value="7d">last 7 days</option>
          <option value="30d">last 30 days</option>
          <option value="all">all time</option>
        </select>
      </label>
    </div>
  );
}
