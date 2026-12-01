import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeCostUsd, emptyUsage, findModelPricing, loadPricing } from "../src/index";

const cfg = loadPricing(path.resolve(__dirname, "../../config/pricing.json"));
const u = (o: Partial<ReturnType<typeof emptyUsage>>) => ({ ...emptyUsage(), ...o });

// Expected values are hand-computed from the table at
// https://platform.claude.com/docs/en/about-claude/pricing (2026-12-01).
describe("computeCostUsd", () => {
  it("opus 5.5 basic input/output", () => {
    // 1000 in * $4/M + 500 out * $20/M = 0.004 + 0.01
    expect(computeCostUsd(u({ model: "claude-opus-5-5", inputTokens: 1000, outputTokens: 500 }), cfg).costUsd).toBeCloseTo(0.014, 10);
  });
  it("cache writes by TTL and reads", () => {
    // sonnet 5.5: 10k 5m-write*$2.5 + 2k 1h-write*$4 + 50k read*$0.10 + 100 in*$2 + 200 out*$10
    const r = computeCostUsd(u({ model: "claude-sonnet-5-5", inputTokens: 100, outputTokens: 200, cacheWrite5mTokens: 10_000, cacheWrite1hTokens: 2_000, cacheReadTokens: 50_000 }), cfg);
    expect(r.costUsd).toBeCloseTo((10_000 * 2.5 + 2_000 * 4 + 50_000 * 0.1 + 100 * 2 + 200 * 10) / 1e6, 12);
  });
  it("haiku 5.5 long-prompt tier counts cache reads toward the threshold", () => {
    const r = computeCostUsd(u({ model: "claude-haiku-5-5", inputTokens: 1_000, cacheReadTokens: 100_000, outputTokens: 1_000 }), cfg);
    expect(r.costUsd).toBeCloseTo((1_000 * 0.5 + 100_000 * 0.05 + 1_000 * 2.5) / 1e6, 12);
    expect(r.note).toMatch(/long-prompt/);
    const short = computeCostUsd(u({ model: "claude-haiku-5-5", inputTokens: 100_000, outputTokens: 0 }), cfg);
    expect(short.costUsd).toBeCloseTo((100_000 * 0.1) / 1e6, 12); // exactly 100K is not "over"
  });
  it("fast mode uses fast prices with the model's cache ratios", () => {
    // opus 5.5 fast: $8 in, $40 out; cache read ratio 0.05 -> $0.40
    const r = computeCostUsd(u({ model: "claude-opus-5-5", speed: "fast", inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 1000 }), cfg);
    expect(r.costUsd).toBeCloseTo((1000 * 8 + 1000 * 40 + 1000 * 0.4) / 1e6, 12);
  });
  it("inference_geo us applies 1.1x to tokens, not to web search", () => {
    const r = computeCostUsd(u({ model: "claude-opus-5-5", inputTokens: 1_000_000, inferenceGeo: "us", webSearchRequests: 2 }), cfg);
    expect(r.costUsd).toBeCloseTo(4 * 1.1 + 0.02, 10);
  });
  it("unknown model is null, never guessed", () => {
    const r = computeCostUsd(u({ model: "claude-unknown-9", inputTokens: 10 }), cfg);
    expect(r.costUsd).toBeNull();
    expect(r.note).toMatch(/not in pricing.json/);
  });
  it("dated snapshot ids resolve to the undated entry, but no loose prefix matching", () => {
    expect(findModelPricing(cfg, "claude-haiku-4-5-20251001")).toBe(cfg.models["claude-haiku-4-5"]);
    expect(findModelPricing(cfg, "claude-opus-4-9")).toBeNull();
  });
});
