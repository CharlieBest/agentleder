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
- **`agentledger run -- <agent>` wrapper for session facts.** The proxy only sees HTTP; repo root, branch, working folder, start commit and exit code are only knowable where the agent runs.
- **Files touched = git diff against the start commit, ignoring files already dirty at start unless they change again.** Works for any agent with no integration; hooks add precision but aren't required.
- **Claude Code integration as an HTTP hook, not a script.** Claude Code POSTs PostToolUse payloads straight to the proxy, so there's nothing to install and no shell parsing.
- **Hook events record shell commands now, shown in Phase 4.** It's the only source for "which commands ran"; capturing it costs one row per command.
- **GitHub commits filtered by the wrapper's local commit list.** Without it, a teammate's push to the same branch in the same hour would be attributed to the agent.
- **GitHub calls made by the proxy (session start/end + every 5 min while active), not the web app.** One process owns the token, and syncs happen without anyone opening the page.
- **GitHub contract read from GitHub's official OpenAPI description (@octokit/openapi 24.0.0).** docs.github.com was unreachable from the build environment; the spec is the same source the docs are generated from, and live responses confirmed the API version and permissions.
- **A request whose session tag has no session row creates one.** Plain `ANTHROPIC_BASE_URL` users still get Panel 1, just without folder/branch/files.
- **Liveness: live = heartbeat in last 2 min, idle = no heartbeat but not ended, ended = wrapper reported exit.**
- **Ceilings are set in the display currency (GBP) and compared against USD costs converted with `fx.usdToDisplay`.** The buyer budgets in pounds; the conversion rate is explicit and editable.
- **"Projected spend" for blocking = spent + in-flight + this request's worst-case output (max_tokens x output price) + its likely input (the session's previous request's input cost).** A month-end run-rate projection would hard-stop agents on day one; it's shown in the UI as information only.
- **Blocked requests return 400 `invalid_request_error` with `x-should-retry: false`.** That is how Anthropic itself reports a spend limit you set, so agents surface the message instead of retrying (https://platform.claude.com/docs/en/api/errors).
- **Guardrail checks are serialized and reserve their estimate until the request finishes.** Without it, parallel subagents could each pass the check and jointly overshoot.
- **If the guardrail check itself errors, the request is allowed and logged loudly (fail open).** A DB hiccup shouldn't silently stop every agent; revisit if users prefer fail-closed.
- **Spend period resets on a configurable day of month (1-28), local midnight.** Matches card billing cycles; 29-31 avoided so every month has the day.
- **PDF via pdf-lib with standard fonts, not a headless browser.** Pure JS, so nothing extra to install; HTML preview and PDF share one data builder and the same sentences.
- **"Single page" is guaranteed by fitting, not by hoping.** The renderer shortens lists, then drops the cheapest sessions into a "Plus N smaller sessions, costing £x" line, never silently.
- **Report language is plain English** ("Claude Code worked in the packages/billing folder for 42 min: 3 files changed, 2 commands run, 1 commit saved. Cost £0.84."); file paths and commands appear in small type as supporting detail.
- **Local commits recorded from the wrapper with their subject line**, so the report lists work that hasn't been pushed yet; GitHub sync adds the link once it is.
- **A session is in a report if it overlaps the date range** (started before the end, last active after the start).
