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

## Phase 3: Guardrails (2026-12-01)

### Built
- `Settings` (a single row): monthly ceiling, default per-session ceiling, and reset day (1-28). `Session.ceiling` overrides the default for one session. Amounts are in £ (the display currency).
- **Hard stop in the proxy**, before anything is forwarded. A request is refused if this period's spend, plus requests in flight, plus this request's estimate would exceed the ceiling. The estimate is the request's maximum output cost (max_tokens × output price) plus the input cost of the session's previous request on the same model. Checks run one at a time and hold back their estimate until the request finishes, so parallel agents can't jointly overshoot.
- **Blocked response**: `400 invalid_request_error` with `x-should-retry: false`, the same way Anthropic reports a spend limit. The message names the agent, repo and session, gives spent / in flight / estimate, the largest spender this period, the reset date, and where to raise the ceiling. Each block is logged as a request with `blocked=true`, $0 cost, and the reason.
- **Panel 2** at `/spend`:
  - spent vs ceiling with a progress bar, and a run-rate projection to the end of the period
  - period dates and reset date
  - guardrail settings form
  - spend per day, agent, repo, provider, model and top sessions
  - recent blocks
  - CSV export (`/spend/export`, with optional `?from=&to=`)
- Block banners on Spend and Activity, a per-session ceiling form on the session page, and blocked requests marked on `/requests`.
- 6 new tests (period boundaries, threshold maths, request parsing, run rate), 21 in total.

### Acceptance, verified here
On a fresh DB I set a **£2** ceiling through the UI form. A session from `agentledger run --agent claude-code` in a repo with origin `CharlieBest/agentleder` spent **£1.90**: one opus 5.5 request with 120,253 output tokens = $2.40506 at 0.79. The next request (max_tokens 32,000, Claude Code-sized) was refused without being forwarded:
> 400 · x-should-retry: false · "AgentLedger blocked this request from claude-code in CharlieBest/agentleder (session ceiling-test): monthly ceiling £2.00 would be exceeded. Spent £1.90 this period + up to £0.51 for this request. Largest spender this period: claude-code in CharlieBest/agentleder (£1.90). Resets 2027-01-01. Raise the ceiling at http://127.0.0.1:3000/spend."

A per-session ceiling of £0.10 (set through the session page) blocked a 32k request in that session the same way. CSV export returns one row per request, blocked ones included.

### Important for your manual test
Blocking is based on what the next request *could* cost. At £1.90, a tiny request (e.g. max_tokens 100 on Haiku) still goes through, because it can't push spend past £2. Claude Code requests set large max_tokens, so they are blocked, as in the acceptance run above. If you test with curl, use a realistic `max_tokens`.

### Uncertain
- How Claude Code shows a 400 from the proxy to you. It should print the message; please check.
- The estimate can under-count input for the first request of a session, because there's no previous request to base it on.

### Test manually
1. Set a ceiling just above your current spend, then run `agentledger run -- claude` and ask for something. You should get a block message naming claude-code and your repo, and a banner on `/spend`.
2. Raise the ceiling: the next request should go through immediately, with no proxy restart.
3. Set a session ceiling on a running session's page.
4. Export the CSV and open it in a spreadsheet.

## Phase 4: Report (2026-12-01)

### Built
- `shared/src/report.ts`: builds a report for a repo and date range. It includes every session that overlaps the range, with agent, branch, folder, time span and duration, cost, files changed (and how), commands run (from Claude Code hooks), commits, and requests stopped by the spending limit. It also writes the plain-English sentences shared by the HTML and the PDF.
- `shared/src/report-pdf.ts`: an **A4 single-page PDF** built with pdf-lib, so no browser is needed. It always fits on one page: lists are shortened first ("and 12 more"), then the cheapest sessions are summarised in one line with their total cost. Non-WinAnsi characters (emoji, arrows) are replaced rather than crashing the render.
- **Panel 3** at `/report`: choose the repo, from and to dates (default: the last 7 days). It shows an HTML preview, and **Download PDF** calls `/report/pdf?repo=&from=&to=`.
- The wrapper now also sends local commit subjects, so unpushed work appears in reports. GitHub sync adds the link once a commit is pushed.
- 2 new test cases: the one-page guarantee for an empty report, a one-session report and a 40-session × 60-file report with emoji, plus the exact wording of a session sentence. 23 tests in total.

### Acceptance, verified here
I exported the PDF for `CharlieBest/agentleder` covering four sessions recorded through the real wrapper, proxy and hook path (against a mock Anthropic). `pdfinfo` reports **Pages: 1, A4**. On the rendered page:
- **Headline:** "4 agent sessions by Claude Code … 4 files changed, 3 commands run, 1 commit saved. Total AI cost £2.01."
- **Key figures:** sessions, working time, files changed and AI cost.
- **One paragraph per session**, e.g. "Claude Code worked in the packages/billing folder on the "main" branch for under a minute: 2 files changed, 1 command run, 1 commit saved. Cost £0.04." File paths, commands and "Saved d465c32: feat: invoice module" follow in small type.
- **Footer:** explains where the cost comes from (Anthropic list prices, price-table date, exchange rate).

### Skipped
- Branding (out of scope for v1). Logged in BACKLOG.

### Uncertain
- Whether "commands" from a long session are meaningful to a client. Only the first few appear in the PDF; all of them are in the preview.
- Characters outside WinAnsi appear as "?" in the PDF (BACKLOG: embed a Unicode font).

### Test manually
1. After a real Claude Code session, open `/report`, pick the repo and today, and download the PDF. Would you send it to a client as-is?
2. Pick a range with many sessions and check it's still one page, with the "Plus N smaller sessions" line.

## Phase 5: Ship (2026-12-01)

### Built
- **README** with a 5-minute setup: install, two env vars, `npm start`, `agentledger run -- claude`, look. It also covers optional Claude Code hooks, demo mode, guardrails, how it works, commands, troubleshooting and caveats, with screenshots and a sample PDF made from demo data (`docs/`).
- **`npm run setup`**: npm install, then creates `.env` from `.env.example` and the database.
- **`npm start`**: one command for the proxy and dashboard, with prefixed output. Ctrl-C stops both. It re-applies the DB schema on every start, so a `git pull` with schema changes just works.
- **`npm run demo`**: a separate `data/demo.db` seeded with about 44 fake sessions across 3 repos and 3 agents over 14 days, with 2 live sessions that keep making requests and a historic block. A demo banner appears on every page. No API key needed.
- **`npm run seed`**: the same fake data in the current DB (replaces its contents).
- **`.env.example`** documents every variable, including the agent-side and internal ones.
- **`config/pricing.json`** is the pricing config (since Phase 1).

### Definition of done, verified here
From a **fresh clone into an empty folder**:
- `npm run setup` took **23 s** (warm npm cache).
- `npm start` brought both servers up in **6 s**.
- `agentledger run -- <agent>` in a separate git repo showed the session on the dashboard with its repo (`acme/client-site`), folder, files touched (`src/invoice.ts`, `README.md`) and cost.
- `/report/pdf` returned a **1-page** PDF.

The model API in this run was a local mock of Anthropic's documented responses, the same as in every phase.

### Uncertain / not verified (please test)
- **No real Anthropic or Claude Code run anywhere in this build**: this environment has no API key. Costs were checked against hand calculations from the official pricing page, but the first real session is the true acceptance test.
- How Claude Code behaves with a `/t/<session>/<repo>` base URL path, and how it displays the proxy's 400 block message.
- Claude Code signed in with a Pro or Max subscription instead of an API key (see README, "Good to know").
- GitHub sync with your own fine-grained token (tested with this environment's GitHub credential).
- Untested on macOS and Windows (built and tested on Linux, Node 22).

### What to test manually, in order
1. `npm run demo`, then click through Activity, Spend, Report and Download PDF.
2. Follow the README's 5-minute setup with a real API key, then run one Claude Code task through `agentledger run -- claude`. Check that the session shows repo, folder, files and cost, compare the cost with the Anthropic Console, and export the PDF.
3. Set the ceiling just above current spend and confirm the next Claude Code request is blocked with your agent and repo named.
4. Install the hooks (`agentledger hooks`) and confirm commands appear in the report.
