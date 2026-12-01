# Decisions

Choices with no obvious answer, one line of reasoning each.

- **Proxy, not SDK wrapper.** A local HTTP proxy works with any agent that honours `ANTHROPIC_BASE_URL` (Claude Code, the SDKs, curl) with no code changes in the agent.
- **Tags in the base URL path (`/t/<session>/<owner>/<repo>`), headers as fallback.** The proxy cannot read the agent's `AGENT_SESSION`/`AGENT_REPO` env vars, and every SDK already preserves a base-URL path, so encoding them there needs no extra agent support.
- **Proxy is transparent on auth.** It forwards the agent's own `x-api-key`/`Authorization`, so AgentLedger never holds or stores a provider key.
- **Proxy writes straight to the shared SQLite DB via the `/shared` Prisma client.** "A log format the web app reads directly" is satisfied with no ingest step or second file format to keep in sync.
- **Costs stored in USD, displayed with a GBP conversion from `config/pricing.json` `fx`.** Anthropic bills in USD; the FX rate is a user-editable number, not a provider fact, and it is labelled as such.
- **Unknown model ⇒ cost `null` + note, never estimated.** A wrong number in a cost tool is worse than a visible gap.
- **Fast-mode cache prices derived from the model's own cache/input ratio.** The pricing page says caching multipliers apply on top of fast prices but does not list fast cache prices.
- **Only `POST /v1/messages` is logged.** `count_tokens` is free; batches settle asynchronously and are out of v1 scope.
- **Error responses with no usage are recorded at $0.** Anthropic does not bill requests that return no usage.
- **Prisma 7 with the better-sqlite3 driver adapter.** Prisma 7 requires a driver adapter; better-sqlite3 is the documented SQLite one.
- **TypeScript 5.9, not 7.0.** Next.js 16 tooling is proven on 5.x; 7.0 (native compiler) is days old.
- **npm workspaces, no build step for `/shared`.** `tsx` (proxy) and Next `transpilePackages` (web) consume the TS source directly.
- **Pricing file is re-read when its mtime changes.** Price updates take effect without restarting the proxy.
