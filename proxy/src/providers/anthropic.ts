// The only module that talks to the Anthropic API. Swap this file to change provider.
//
// Docs (read 2026-12-01):
//   https://platform.claude.com/docs/en/api/messages/create  (request/response, headers)
// The proxy is transparent: it forwards the agent's own method, path, headers (including
// its x-api-key or Authorization) and body unchanged, so whatever auth the agent already
// uses keeps working. The only header we change is accept-encoding (forced to identity) so
// the response body can be read to extract usage.

import { Readable } from "node:stream";

export interface ForwardRequest {
  method: string;
  /** Path + query after the proxy's tag prefix, e.g. "/v1/messages?beta=true". */
  pathAndQuery: string;
  headers: Record<string, string>;
  body: Buffer | null;
  signal?: AbortSignal;
}

export interface ForwardResponse {
  status: number;
  headers: Record<string, string>;
  /** Raw response body bytes as they arrive. */
  body: Readable;
  /** Anthropic's `request-id` response header, if present. */
  requestId: string | null;
  isEventStream: boolean;
}

const HOP_BY_HOP = new Set([
  "host", "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade", "content-length", "accept-encoding",
]);

export async function forwardToAnthropic(req: ForwardRequest): Promise<ForwardResponse> {
  const base = (process.env.ANTHROPIC_UPSTREAM_URL || "https://api.anthropic.com").replace(/\/+$/, "");
  const headers: Record<string, string> = { "accept-encoding": "identity" };
  for (const [k, v] of Object.entries(req.headers)) {
    const key = k.toLowerCase();
    if (HOP_BY_HOP.has(key) || key.startsWith("x-agentledger-")) continue;
    headers[key] = v;
  }

  const res = await fetch(base + req.pathAndQuery, {
    method: req.method,
    headers,
    body: req.body && req.body.length ? new Uint8Array(req.body) : undefined,
    signal: req.signal,
  });

  const outHeaders: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    if (!HOP_BY_HOP.has(k) && k !== "content-encoding") outHeaders[k] = v;
  });

  const body = res.body ? Readable.fromWeb(res.body as import("node:stream/web").ReadableStream) : Readable.from([]);
  return {
    status: res.status,
    headers: outHeaders,
    body,
    requestId: res.headers.get("request-id"),
    isEventStream: (res.headers.get("content-type") || "").includes("text/event-stream"),
  };
}
