/** Provider-neutral usage record the proxy extracts from a response. */
export interface NormalizedUsage {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  cacheReadTokens: number;
  webSearchRequests: number;
  speed: string | null;
  inferenceGeo: string | null;
  serviceTier: string | null;
  upstreamRequestId: string | null;
}

export function emptyUsage(): NormalizedUsage {
  return {
    model: null,
    inputTokens: 0,
    outputTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    cacheReadTokens: 0,
    webSearchRequests: 0,
    speed: null,
    inferenceGeo: null,
    serviceTier: null,
    upstreamRequestId: null,
  };
}
