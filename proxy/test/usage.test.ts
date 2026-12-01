import { describe, expect, it } from "vitest";
import { SseUsageParser, usageFromJsonBody } from "../src/providers/anthropic-usage";

describe("usageFromJsonBody", () => {
  it("reads model and usage incl. TTL split", () => {
    const u = usageFromJsonBody(JSON.stringify({
      model: "claude-opus-5-5",
      usage: { input_tokens: 12, output_tokens: 34, cache_creation_input_tokens: 300, cache_read_input_tokens: 5,
        cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 },
        server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 }, speed: "standard", inference_geo: "global", service_tier: "standard" },
    }));
    expect(u).toMatchObject({ model: "claude-opus-5-5", inputTokens: 12, outputTokens: 34, cacheWrite5mTokens: 100, cacheWrite1hTokens: 200, cacheReadTokens: 5, webSearchRequests: 1, speed: "standard" });
  });
  it("tolerates non-JSON", () => {
    expect(usageFromJsonBody("<html>").inputTokens).toBe(0);
  });
});

describe("SseUsageParser", () => {
  it("handles split chunks and cumulative message_delta", () => {
    const events = [
      `event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-5-5","usage":{"input_tokens":20,"output_tokens":1,"cache_creation_input_tokens":0,"cache_read_input_tokens":0}}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}\n\n`,
      `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":null,"output_tokens":57}}\n\n`,
      `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
    ].join("");
    const p = new SseUsageParser();
    for (let i = 0; i < events.length; i += 7) p.push(events.slice(i, i + 7));
    p.end();
    expect(p.usage).toMatchObject({ model: "claude-sonnet-5-5", inputTokens: 20, outputTokens: 57 });
  });
});
