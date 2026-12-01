// Spend guardrails: a global monthly ceiling and per-session ceilings, enforced by the proxy
// BEFORE a request is forwarded.
//
// "Projected spend" for a request = spend already recorded in the period (or session)
//   + cost of requests currently in flight (their estimates)
//   + this request's estimated cost.
// This request's estimate = an upper bound on its output (max_tokens x output price, exact
// from the request body and config/pricing.json) + its likely input cost (the input side of
// the same session's previous request on the same model, which is a lower bound, since prompts
// grow). If projected spend would cross the ceiling, the request is refused.
//
// Ceilings are in the display currency (fx.displayCurrency, GBP by default); recorded costs
// are USD and converted with fx.usdToDisplay.

import { getDb } from "./db";
import { computeCostUsd, findModelPricing, loadPricing, type PricingConfig } from "./pricing";
import { emptyUsage } from "./types";

export interface GuardrailSettings {
  currency: string;
  monthlyCeiling: number | null;
  defaultSessionCeiling: number | null;
  resetDay: number;
}

export async function getSettings(): Promise<GuardrailSettings> {
  const s = await getDb().settings.findUnique({ where: { id: 1 } });
  const currency = loadPricing().fx.displayCurrency;
  return {
    currency: s?.currency ?? currency,
    monthlyCeiling: s?.monthlyCeiling ?? null,
    defaultSessionCeiling: s?.defaultSessionCeiling ?? null,
    resetDay: s?.resetDay ?? 1,
  };
}

export async function saveSettings(patch: Partial<Omit<GuardrailSettings, "currency">>): Promise<void> {
  const currency = loadPricing().fx.displayCurrency;
  const data = {
    ...(patch.monthlyCeiling !== undefined ? { monthlyCeiling: patch.monthlyCeiling } : {}),
    ...(patch.defaultSessionCeiling !== undefined ? { defaultSessionCeiling: patch.defaultSessionCeiling } : {}),
    ...(patch.resetDay !== undefined ? { resetDay: clampResetDay(patch.resetDay) } : {}),
    currency,
  };
  await getDb().settings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
}

const clampResetDay = (d: number) => Math.min(28, Math.max(1, Math.round(d)));

/** Current spend period [start, end): starts on `resetDay` at local midnight. */
export function periodBounds(resetDay: number, now = new Date()): { start: Date; end: Date } {
  const day = clampResetDay(resetDay);
  let start = new Date(now.getFullYear(), now.getMonth(), day);
  if (start > now) start = new Date(now.getFullYear(), now.getMonth() - 1, day);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, day);
  return { start, end };
}

/** Month-end projection from the run rate so far (shown in the UI only; never used to block). */
export function runRateProjection(spent: number, start: Date, end: Date, now = new Date()): number {
  const elapsed = Math.max(now.getTime() - start.getTime(), 24 * 60 * 60 * 1000); // at least a day, so the first hours aren't noise
  return (spent / elapsed) * (end.getTime() - start.getTime());
}

export interface RequestFacts {
  sessionId: string | null;
  repo: string | null;
  agent: string | null;
  model: string | null;
  maxTokens: number | null;
  speed: string | null;
}

/** Parse what we need from a Messages API request body. https://platform.claude.com/docs/en/api/messages/create */
export function requestFactsFromBody(body: Buffer | string): Pick<RequestFacts, "model" | "maxTokens" | "speed"> {
  try {
    const j = JSON.parse(typeof body === "string" ? body : body.toString("utf8")) as Record<string, unknown>;
    return {
      model: typeof j.model === "string" ? j.model : null,
      maxTokens: typeof j.max_tokens === "number" ? j.max_tokens : null,
      speed: typeof j.speed === "string" ? j.speed : null,
    };
  } catch {
    return { model: null, maxTokens: null, speed: null };
  }
}

/** Upper bound on output cost + input cost of the session's previous request on this model. USD. */
export async function estimateRequestUsd(f: RequestFacts, pricing: PricingConfig = loadPricing()): Promise<number> {
  if (!f.model) return 0;
  const mp = findModelPricing(pricing, f.model);
  if (!mp) return 0;
  const outPrice = f.speed === "fast" && mp.fast ? mp.fast.output : mp.output;
  const output = ((f.maxTokens ?? 0) * outPrice) / 1_000_000;

  let input = 0;
  if (f.sessionId) {
    const prev = await getDb().apiRequest.findFirst({
      where: { sessionTag: f.sessionId, model: f.model, blocked: false, costUsd: { not: null } },
      orderBy: { createdAt: "desc" },
    });
    if (prev) {
      input =
        computeCostUsd(
          {
            ...emptyUsage(),
            model: prev.model,
            inputTokens: prev.inputTokens,
            cacheWrite5mTokens: prev.cacheWrite5mTokens,
            cacheWrite1hTokens: prev.cacheWrite1hTokens,
            cacheReadTokens: prev.cacheReadTokens,
            speed: prev.speed,
            inferenceGeo: prev.inferenceGeo,
          },
          pricing,
        ).costUsd ?? 0;
    }
  }
  return output + input;
}

export interface SpendBy {
  key: string;
  costUsd: number;
}

/** Who spent the most this period, as "agent in repo". */
export async function topSpender(since: Date): Promise<{ agent: string | null; repo: string | null; costUsd: number } | null> {
  const db = getDb();
  const sums = await db.apiRequest.groupBy({ by: ["sessionTag", "repoTag"], where: { createdAt: { gte: since } }, _sum: { costUsd: true } });
  if (!sums.length) return null;
  const sessions = await db.session.findMany({ where: { id: { in: sums.map((s) => s.sessionTag).filter((x): x is string => !!x) } }, select: { id: true, agent: true, repo: true } });
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const totals = new Map<string, { agent: string | null; repo: string | null; costUsd: number }>();
  for (const s of sums) {
    const sess = s.sessionTag ? byId.get(s.sessionTag) : undefined;
    const agent = sess?.agent ?? null;
    const repo = sess?.repo ?? s.repoTag ?? null;
    const k = `${agent}\u0000${repo}`;
    const t = totals.get(k) ?? { agent, repo, costUsd: 0 };
    t.costUsd += s._sum.costUsd ?? 0;
    totals.set(k, t);
  }
  return [...totals.values()].sort((a, b) => b.costUsd - a.costUsd)[0] ?? null;
}

export type GuardrailDecision =
  | { allowed: true; estimateUsd: number }
  | { allowed: false; scope: "monthly" | "session"; reason: string; estimateUsd: number };

const money = (amount: number, currency: string) => `${currency === "GBP" ? "£" : currency + " "}${amount.toFixed(2)}`;
const who = (agent: string | null, repo: string | null) => `${agent ?? "unknown agent"} in ${repo ?? "an untagged repo"}`;

/** Pure decision: would spent + pending + estimate cross the ceiling? Amounts in display currency. */
export function crosses(spent: number, pending: number, estimate: number, ceiling: number | null): boolean {
  if (ceiling === null) return false;
  return spent >= ceiling || spent + pending + estimate > ceiling;
}

/**
 * Decide whether a request may be forwarded. `pendingUsd` is the sum of estimates of requests
 * already in flight (globally, and for this session).
 */
export async function checkGuardrails(
  f: RequestFacts,
  pending: { globalUsd: number; sessionUsd: number },
  now = new Date(),
): Promise<GuardrailDecision> {
  const db = getDb();
  const pricing = loadPricing();
  const rate = pricing.fx.usdToDisplay;
  const settings = await getSettings();
  const estimateUsd = await estimateRequestUsd(f, pricing);
  const est = estimateUsd * rate;

  if (settings.monthlyCeiling !== null) {
    const { start, end } = periodBounds(settings.resetDay, now);
    const agg = await db.apiRequest.aggregate({ where: { createdAt: { gte: start } }, _sum: { costUsd: true } });
    const spent = (agg._sum.costUsd ?? 0) * rate;
    const pend = pending.globalUsd * rate;
    if (crosses(spent, pend, est, settings.monthlyCeiling)) {
      const top = await topSpender(start);
      const c = settings.currency;
      const reason =
        `AgentLedger blocked this request from ${who(f.agent, f.repo)}${f.sessionId ? ` (session ${f.sessionId})` : ""}: ` +
        `monthly ceiling ${money(settings.monthlyCeiling, c)} would be exceeded. ` +
        `Spent ${money(spent, c)} this period${pend > 0 ? ` + ${money(pend, c)} in flight` : ""} + up to ${money(est, c)} for this request. ` +
        (top ? `Largest spender this period: ${who(top.agent, top.repo)} (${money(top.costUsd * rate, c)}). ` : "") +
        `Resets ${end.toISOString().slice(0, 10)}. Raise the ceiling at http://127.0.0.1:3000/spend.`;
      return { allowed: false, scope: "monthly", reason, estimateUsd };
    }
  }

  if (f.sessionId) {
    const sess = await db.session.findUnique({ where: { id: f.sessionId }, select: { ceiling: true } });
    const ceiling = sess?.ceiling ?? settings.defaultSessionCeiling;
    if (ceiling !== null) {
      const agg = await db.apiRequest.aggregate({ where: { sessionTag: f.sessionId }, _sum: { costUsd: true } });
      const spent = (agg._sum.costUsd ?? 0) * rate;
      const pend = pending.sessionUsd * rate;
      if (crosses(spent, pend, est, ceiling)) {
        const c = settings.currency;
        const reason =
          `AgentLedger blocked this request from ${who(f.agent, f.repo)} (session ${f.sessionId}): ` +
          `session ceiling ${money(ceiling, c)} would be exceeded. ` +
          `This session has spent ${money(spent, c)}${pend > 0 ? ` + ${money(pend, c)} in flight` : ""} + up to ${money(est, c)} for this request. ` +
          `Raise it at http://127.0.0.1:3000/sessions/${encodeURIComponent(f.sessionId)}.`;
        return { allowed: false, scope: "session", reason, estimateUsd };
      }
    }
  }
  return { allowed: true, estimateUsd };
}
