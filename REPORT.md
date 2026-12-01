# Phase reports

## Phase 1 — The spine (2026-12-01)

### Built
- npm-workspace monorepo: `/shared` (Prisma schema + client, pricing math, types), `/proxy` (local HTTP proxy), `/web` (Next.js 16 + Tailwind 4).
- SQLite schema with one table, `ApiRequest`: tags, model, token counts split by category, computed cost, pricing version, cost note, status, latency.
- Proxy on `127.0.0.1:8787` that forwards to `api.anthropic.com` and streams responses back unchanged, both JSON and SSE. For each `POST /v1/messages` it logs model, input/output/cache tokens, cost, timestamp, session and repo to the DB.
- `config/pricing.json`, transcribed from https://platform.claude.com/docs/en/about-claude/pricing. It covers 5m/1h cache writes, cache reads, fast mode, `inference_geo: "us"` at 1.1x, the Haiku 5.5 long-prompt tier and web search. It is re-read on change.
- Page at http://127.0.0.1:3000 that lists logged requests with token and cost columns and refreshes every 3s.
- 13 unit tests covering cost math (hand-computed expected values), JSON/SSE usage parsing and tag parsing.

### Verified here
- With a local mock of the Messages API: a JSON request on `claude-opus-5-5` (25 in / 12 out) logged **$0.000340**. A streamed request on `claude-sonnet-5-5` (1,200 in, 3,000 cache-write, 40,000 cache-read, 850 out) logged **$0.0224**. Both match hand calculation, and both show in the UI with session `demo-1` and repo `acme/web-app`.
- A 401 is passed back to the agent unchanged and recorded at $0.

### Skipped (by design: later phases)
- Sessions table, GitHub resolution, files touched (Phase 2); ceilings and blocking (Phase 3); reports and PDF (Phase 4); README, seed and demo mode (Phase 5).

### Uncertain
- **Not tested against the real Anthropic API**: this environment has no API key, and I didn't want to spend your money without asking. Please run the acceptance steps below once.
- Claude Code should keep the `/t/<session>/<repo>` path in `ANTHROPIC_BASE_URL` (the SDKs do). Please confirm.
- The GBP figure uses a placeholder rate of **0.79** in `config/pricing.json` → `fx.usdToDisplay`. Set it to the real rate.
- `npm audit`: 3 high-severity findings in `effect`, which the Prisma 7 CLI depends on. It's dev tooling only. Logged in BACKLOG.

### Reproduce (acceptance)
```bash
git clone https://github.com/CharlieBest/agentleder && cd agentleder
```
```bash
npm run setup
```
Terminal 1:
```bash
npm run proxy
```
Terminal 2:
```bash
npm run web
```
Terminal 3 (your agent; keep your normal `ANTHROPIC_API_KEY` set):
```bash
export AGENT_SESSION=test-1 AGENT_REPO=yourname/yourrepo
```
```bash
export ANTHROPIC_BASE_URL="http://127.0.0.1:8787/t/$AGENT_SESSION/$AGENT_REPO"
```
```bash
claude -p "Say hello in five words"
```
Then open http://127.0.0.1:3000. The request should appear with tokens and cost. To check the cost, multiply each token column by its price per million in `config/pricing.json`.

Quick check without an agent:
```bash
curl -s "$ANTHROPIC_BASE_URL/v1/messages" -H "x-api-key: $ANTHROPIC_API_KEY" -H "anthropic-version: 2026-10-21" -H "content-type: application/json" -d '{"model":"claude-haiku-5-5","max_tokens":32,"messages":[{"role":"user","content":"hi"}]}'
```

### Test manually
1. The real-API request above: confirm that the cost matches the Anthropic Console for that request.
2. A Claude Code session with streaming and prompt caching: cache read/write columns should be non-zero after the first turn.
3. Edit a price in `config/pricing.json` while the proxy is running: the next request should use it.
