// Token -> cost math for Anthropic usage.
//
// Source of the rules implemented here (read 2026-12-01):
//   https://platform.claude.com/docs/en/about-claude/pricing
//   - Prices per MTok for input, 5m cache write, 1h cache write, cache read, output.
//   - "Prompt caching multipliers apply on top of fast mode pricing" -> fast-mode cache
//     prices are the model's own cache/input ratio applied to the fast input price.
//   - Data residency: inference_geo "us" multiplies every token category by 1.1.
//   - Claude Haiku 5.5: prompt length (input + cache writes + cache reads) over 100K
//     tokens pays the higher tier for the whole request.
//   - Web search: $10 per 1,000 searches; web fetch: no extra charge.
// Usage field semantics:
//   https://platform.claude.com/docs/en/api/messages/create
//   - total input = input_tokens + cache_creation_input_tokens + cache_read_input_tokens
//   - cache_creation.{ephemeral_5m_input_tokens, ephemeral_1h_input_tokens} split writes by TTL.
//
// All numbers live in config/pricing.json; nothing price-related is hardcoded here.

import fs from "node:fs";
import { resolvePricingPath } from "./paths";
import type { NormalizedUsage } from "./types";

export interface TokenPrices {
  input: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  output: number;
}

export interface ModelPricing extends TokenPrices {
  fast?: { input: number; output: number };
  longPrompt?: TokenPrices & { overPromptTokens: number };
}

export interface PricingConfig {
  version: string;
  source: string;
  currency: "USD";
  fx: { displayCurrency: string; usdToDisplay: number };
  inferenceGeoMultipliers: Record<string, number>;
  serverTools: { webSearchPerRequestUsd: number; webFetchPerRequestUsd: number };
  models: Record<string, ModelPricing>;
}

export interface CostResult {
  costUsd: number | null;
  pricingVersion: string;
  note: string | null;
}

let cache: { path: string; mtimeMs: number; config: PricingConfig } | null = null;

/** Load config/pricing.json, re-reading it whenever the file changes on disk. */
export function loadPricing(path: string = resolvePricingPath()): PricingConfig {
  const mtimeMs = fs.statSync(path).mtimeMs;
  if (cache && cache.path === path && cache.mtimeMs === mtimeMs) return cache.config;
  const config = JSON.parse(fs.readFileSync(path, "utf8")) as PricingConfig;
  validatePricing(config);
  cache = { path, mtimeMs, config };
  return config;
}

function validatePricing(c: PricingConfig): void {
  if (!c || typeof c !== "object" || !c.models) throw new Error("pricing.json: missing 'models'");
  for (const [id, m] of Object.entries(c.models)) {
    for (const k of ["input", "cacheWrite5m", "cacheWrite1h", "cacheRead", "output"] as const) {
      if (typeof m[k] !== "number" || m[k] < 0) throw new Error(`pricing.json: ${id}.${k} must be a non-negative number`);
    }
  }
}

/** Exact id first, then the id with a trailing -YYYYMMDD snapshot date removed. */
export function findModelPricing(config: PricingConfig, model: string): ModelPricing | null {
  if (config.models[model]) return config.models[model];
  const undated = model.replace(/-\d{8}$/, "");
  return config.models[undated] ?? null;
}

const PER_MTOK = 1_000_000;

export function computeCostUsd(usage: NormalizedUsage, config: PricingConfig = loadPricing()): CostResult {
  const pricingVersion = config.version;
  if (!usage.model) return { costUsd: null, pricingVersion, note: "no model in response" };
  const mp = findModelPricing(config, usage.model);
  if (!mp) return { costUsd: null, pricingVersion, note: `model '${usage.model}' not in pricing.json` };

  const notes: string[] = [];
  const promptTokens = usage.inputTokens + usage.cacheWrite5mTokens + usage.cacheWrite1hTokens + usage.cacheReadTokens;

  let p: TokenPrices = mp;
  if (mp.longPrompt && promptTokens > mp.longPrompt.overPromptTokens) {
    p = mp.longPrompt;
    notes.push(`long-prompt tier (>${mp.longPrompt.overPromptTokens} prompt tokens)`);
  }

  if (usage.speed === "fast") {
    if (!mp.fast) return { costUsd: null, pricingVersion, note: `fast mode price for '${usage.model}' not in pricing.json` };
    const ratio = (x: number) => (p.input === 0 ? 0 : x / p.input);
    p = {
      input: mp.fast.input,
      output: mp.fast.output,
      cacheWrite5m: mp.fast.input * ratio(p.cacheWrite5m),
      cacheWrite1h: mp.fast.input * ratio(p.cacheWrite1h),
      cacheRead: mp.fast.input * ratio(p.cacheRead),
    };
    notes.push("fast mode");
  }

  let tokenCost =
    (usage.inputTokens * p.input +
      usage.cacheWrite5mTokens * p.cacheWrite5m +
      usage.cacheWrite1hTokens * p.cacheWrite1h +
      usage.cacheReadTokens * p.cacheRead +
      usage.outputTokens * p.output) /
    PER_MTOK;

  if (usage.inferenceGeo && usage.inferenceGeo !== "global") {
    const m = config.inferenceGeoMultipliers[usage.inferenceGeo];
    if (m === undefined) {
      notes.push(`no multiplier configured for inference_geo '${usage.inferenceGeo}'; standard price used`);
    } else if (m !== 1) {
      tokenCost *= m;
      notes.push(`inference_geo ${usage.inferenceGeo} x${m}`);
    }
  }

  if (usage.serviceTier === "priority") notes.push("priority tier: price not in pricing.json, standard price used");

  const toolCost = usage.webSearchRequests * config.serverTools.webSearchPerRequestUsd;
  return { costUsd: tokenCost + toolCost, pricingVersion, note: notes.length ? notes.join("; ") : null };
}

export function usdToDisplay(usd: number, config: PricingConfig = loadPricing()): number {
  return usd * config.fx.usdToDisplay;
}
