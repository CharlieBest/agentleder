// Extract billing usage from an Anthropic Messages API response, JSON or SSE.
//
// Docs (read 2026-12-01): https://platform.claude.com/docs/en/api/messages/create
//   Non-streaming: the Message object carries `model` and `usage`.
//   Streaming: `message_start.message` carries `model` and initial `usage`;
//   `message_delta.usage` carries CUMULATIVE counts (input_tokens, output_tokens,
//   cache_creation_input_tokens, cache_read_input_tokens, server_tool_use), any of
//   which may be null -> keep the last non-null value per field.
//   usage.cache_creation.{ephemeral_5m_input_tokens, ephemeral_1h_input_tokens} splits
//   cache writes by TTL. If only cache_creation_input_tokens is present, it is billed
//   as 5-minute writes (the default TTL).

import { emptyUsage, type NormalizedUsage } from "@agentledger/shared";

interface RawUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
  speed?: string | null;
  inference_geo?: string | null;
  service_tier?: string | null;
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Merge a raw usage block into the accumulator (later non-null values win). */
export function mergeUsage(acc: NormalizedUsage, raw: RawUsage | null | undefined): void {
  if (!raw) return;
  acc.inputTokens = num(raw.input_tokens) ?? acc.inputTokens;
  acc.outputTokens = num(raw.output_tokens) ?? acc.outputTokens;
  acc.cacheReadTokens = num(raw.cache_read_input_tokens) ?? acc.cacheReadTokens;

  const w5 = num(raw.cache_creation?.ephemeral_5m_input_tokens);
  const w1 = num(raw.cache_creation?.ephemeral_1h_input_tokens);
  const total = num(raw.cache_creation_input_tokens);
  if (w5 !== undefined || w1 !== undefined) {
    acc.cacheWrite5mTokens = w5 ?? 0;
    acc.cacheWrite1hTokens = w1 ?? 0;
  } else if (total !== undefined) {
    // No TTL breakdown in this event. Keep any earlier 1h split; attribute the rest to 5m.
    acc.cacheWrite5mTokens = Math.max(0, total - acc.cacheWrite1hTokens);
  }

  acc.webSearchRequests = num(raw.server_tool_use?.web_search_requests) ?? acc.webSearchRequests;
  if (typeof raw.speed === "string") acc.speed = raw.speed;
  if (typeof raw.inference_geo === "string") acc.inferenceGeo = raw.inference_geo;
  if (typeof raw.service_tier === "string") acc.serviceTier = raw.service_tier;
}

export function usageFromJsonBody(body: string): NormalizedUsage {
  const u = emptyUsage();
  try {
    const msg = JSON.parse(body) as { model?: string; usage?: RawUsage };
    if (typeof msg.model === "string") u.model = msg.model;
    mergeUsage(u, msg.usage);
  } catch {
    /* not JSON (e.g. an HTML error page) -> zero usage */
  }
  return u;
}

/** Incremental SSE parser: feed text chunks, read `.usage` at the end. */
export class SseUsageParser {
  readonly usage: NormalizedUsage = emptyUsage();
  private buf = "";

  push(chunk: string): void {
    this.buf += chunk;
    const sep = /\r?\n\r?\n/g;
    let start = 0;
    let m: RegExpExecArray | null;
    // Events are separated by a blank line.
    while ((m = sep.exec(this.buf)) !== null) {
      this.handleEvent(this.buf.slice(start, m.index));
      start = m.index + m[0].length;
    }
    this.buf = this.buf.slice(start);
  }

  end(): void {
    if (this.buf.trim()) this.handleEvent(this.buf);
    this.buf = "";
  }

  private handleEvent(raw: string): void {
    const data = raw
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!data) return;
    let ev: { type?: string; message?: { model?: string; usage?: RawUsage }; usage?: RawUsage };
    try {
      ev = JSON.parse(data);
    } catch {
      return;
    }
    if (ev.type === "message_start" && ev.message) {
      if (typeof ev.message.model === "string") this.usage.model = ev.message.model;
      mergeUsage(this.usage, ev.message.usage);
    } else if (ev.type === "message_delta") {
      mergeUsage(this.usage, ev.usage);
    }
  }
}
