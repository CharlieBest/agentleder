import { describe, expect, it } from "vitest";
import { crosses, periodBounds, requestFactsFromBody, runRateProjection } from "../src/guardrails";

describe("periodBounds", () => {
  it("period starts on the reset day at local midnight", () => {
    const { start, end } = periodBounds(15, new Date(2026, 11, 20, 10));
    expect(start).toEqual(new Date(2026, 11, 15));
    expect(end).toEqual(new Date(2027, 0, 15));
  });
  it("before the reset day, the period started last month", () => {
    const { start, end } = periodBounds(15, new Date(2026, 11, 3));
    expect(start).toEqual(new Date(2026, 10, 15));
    expect(end).toEqual(new Date(2026, 11, 15));
  });
  it("reset day is clamped to 1-28", () => {
    expect(periodBounds(31, new Date(2026, 1, 28, 12)).start).toEqual(new Date(2026, 1, 28));
  });
});

describe("crosses", () => {
  it("blocks when spent + in-flight + estimate exceeds the ceiling", () => {
    expect(crosses(1.9, 0, 0.11, 2)).toBe(true);
    expect(crosses(1.9, 0.05, 0.06, 2)).toBe(true);
    expect(crosses(1.9, 0, 0.1, 2)).toBe(false); // exactly reaching the ceiling is allowed
    expect(crosses(2, 0, 0, 2)).toBe(true); // at the ceiling, nothing more goes through
    expect(crosses(100, 0, 0, null)).toBe(false);
  });
});

describe("requestFactsFromBody", () => {
  it("reads model, max_tokens and speed", () => {
    expect(requestFactsFromBody('{"model":"claude-opus-5-5","max_tokens":32000,"speed":"fast"}')).toEqual({ model: "claude-opus-5-5", maxTokens: 32000, speed: "fast" });
    expect(requestFactsFromBody("nope")).toEqual({ model: null, maxTokens: null, speed: null });
  });
});

describe("runRateProjection", () => {
  it("extrapolates linearly over the period", () => {
    const start = new Date(2026, 11, 1);
    const end = new Date(2026, 11, 31);
    expect(runRateProjection(1, start, end, new Date(2026, 11, 11))).toBeCloseTo(3, 6);
  });
});
