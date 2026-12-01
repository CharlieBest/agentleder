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

## Phase 2: Correlation (2026-12-01)

### Built
- **Session tagging:** `agentledger run -- <agent>` (`bin/agentledger.mjs`). It creates or uses `AGENT_SESSION`, points `ANTHROPIC_BASE_URL` at the proxy, and records repo (from the `origin` remote), branch, working folder relative to the repo root, start commit and exit code. It sends a heartbeat every 15s. If you set `ANTHROPIC_BASE_URL` yourself without the wrapper, the session still appears: it's created from the request tags.
- **Files touched**, from three sources merged into one list per session:
  - *git diff*: the working tree compared with the start commit, plus untracked files. Files that were already modified at start only count if they change again.
  - *agent edit*: Claude Code hooks report each Write/Edit and shell command. Run `agentledger hooks` for the settings to paste.
  - *pushed commit*: commits GitHub reports on the session's branch, limited to commits this session actually made.
- **GitHub (read-only token):** `shared/src/github/activity.ts` is the only GitHub module. It has one exported function and a typed result, and reads repo, branch, commits and their files. The proxy syncs at session start, at session end, and every 5 minutes while a session is active.
- **Local event ingest** on the proxy: `POST /__agentledger/events` (wrapper start, heartbeat and end) and `POST /__agentledger/hooks/claude-code`.
- **Panel 1** at `/`: sessions grouped by repo. Each row shows status (live, idle, ended), agent and harness, branch and folder, start time, last heartbeat, files touched, tokens and cost in USD and £. You can filter by agent and by time window (1h, 24h, 7d, 30d, all).
- **Session detail** at `/sessions/<id>`: all the session's facts, files touched with their source, GitHub commits and per-request costs. The requests list moved to `/requests`.
- 3 new tests cover the git snapshot logic in a temporary repo and remote URL parsing, bringing the total to 15.

### Acceptance, verified here
`agentledger run --agent claude-code --session accept-1 -- <fake agent>` ran in `packages/billing` of a repo whose origin is `CharlieBest/agentleder`. The fake agent made a streamed opus request and a sonnet request through the proxy (against a mock Anthropic), wrote two files, sent Claude Code-style hook events, ran a command and committed. The session page shows all of this together:
- repo `CharlieBest/agentleder` (synced from the real GitHub API), branch `main`, folder `packages/billing`
- 2 files touched (from both git diff and agent edit), 1 command, exit 0
- cost **$0.0450**, which matches hand calculation: $0.0448 + $0.00017

### Skipped
- Commands are captured but only counted on the session page; the full command list belongs to the Phase 4 report.
- There's no "sync GitHub now" button (in BACKLOG).

### Uncertain
- **GitHub docs:** docs.github.com was unreachable from this environment. I implemented the calls from GitHub's official OpenAPI spec and checked them against live API responses: API version 2022-11-28, permissions `metadata=read` and `contents=read`. The links in the code comments point to the canonical docs pages, but I haven't read those pages.
- **GitHub token:** syncing was tested with this environment's GitHub credential, not a fine-grained personal access token. Please test with your own read-only token.
- **Claude Code hooks:** tested by sending payloads shaped like the documented ones, not from a real Claude Code session.
- **Two agents in one working tree:** git-based files touched can't tell them apart (in BACKLOG).

### Run it (real agent)
After `npm run setup`, put a read-only `GITHUB_TOKEN` in `.env` (see `.env.example`), then start the proxy and web as in Phase 1. Then, in the repo you want to work on:
```bash
node /path/to/agentleder/bin/agentledger.mjs hooks
```
Paste that output into `.claude/settings.local.json` (or `~/.claude/settings.json`). Then:
```bash
node /path/to/agentleder/bin/agentledger.mjs run -- claude
```
Optional: run `npm link` in the AgentLedger checkout so the command is just `agentledger run -- claude`.

### Test manually
1. A real Claude Code session under `agentledger run` should show repo, branch, folder, live status and growing files on http://127.0.0.1:3000, and turn "ended" when you exit.
2. With the hooks installed, edits and `Bash` commands should appear as "agent edit" on the session page.
3. Push a commit during a session: within 5 minutes, or at exit, it should appear under "Commits on GitHub".
4. Start one session in a subfolder and check the folder column.
