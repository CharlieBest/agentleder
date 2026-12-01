# AgentLedger

A local-first control plane for developers running AI coding agents. One screen answers:

1. **What is each agent working on right now**, in which repo, branch and folder?
2. **What is each agent costing me**, and what is about to blow my budget?
3. **What happened in this repo this week**, in a one-page PDF I can hand to a client?

Everything runs on your machine: a small proxy your agent talks to, a SQLite file, and a dashboard on `127.0.0.1`. No account, no cloud.

![Activity panel](docs/activity.png)

## 5-minute setup

You need **Node.js 20.19+** (22 recommended), **git**, and an agent that calls the Anthropic API with an API key (for example Claude Code with `ANTHROPIC_API_KEY`).

**1. Install** (about a minute)

```bash
git clone https://github.com/CharlieBest/agentleder.git ~/agentledger
```
```bash
cd ~/agentledger && npm run setup
```

This installs dependencies, creates `.env` from `.env.example`, and creates the database in `data/`.

**2. Set two environment variables**

- `ANTHROPIC_API_KEY`: in the shell where you run your agent, as usual. AgentLedger passes it through to Anthropic and never stores it.
- `GITHUB_TOKEN`: in `~/agentledger/.env`. Use a [fine-grained token](https://github.com/settings/personal-access-tokens/new) limited to your repos, with **Metadata: Read-only** and **Contents: Read-only** and nothing else. This is optional; without it you get everything except pushed-commit links.

**3. Start AgentLedger**

```bash
npm start
```

This starts the proxy on `127.0.0.1:8787` and the dashboard on http://127.0.0.1:3000.

**4. Run your agent through it.** In another terminal, from the repo you want to work on:

```bash
node ~/agentledger/bin/agentledger.mjs run -- claude
```

The wrapper tags the session, points the agent at the proxy (`ANTHROPIC_BASE_URL`), and records repo, branch, folder and the files the agent changes. Tip: run `npm link` once in `~/agentledger` and it becomes just `agentledger run -- claude`.

**5. Look**

- **Activity** (`/`): your session, live, with repo, folder, files touched, tokens and the exact cost.
- **Report** (`/report`): pick the repo and dates, then **Download PDF**. You get a one-page summary written for a non-technical reader ([sample](docs/sample-report.pdf)).

### Optional: record edits and shell commands from Claude Code

Claude Code can report each file edit and shell command to AgentLedger, which makes reports more precise ("ran `npm test`"). Print the hook settings:

```bash
node ~/agentledger/bin/agentledger.mjs hooks
```

Paste the output into your project's `.claude/settings.local.json` (or `~/.claude/settings.json` for all projects). It's a local HTTP hook to `127.0.0.1:8787`; nothing leaves your machine.

## Try it without an API key

```bash
npm run demo
```

This fills a separate `data/demo.db` with two weeks of fake sessions for three repos, keeps two of them "live", and opens the dashboard on http://127.0.0.1:3000 with a demo banner. Your real data isn't touched.

## Spend guardrails

![Spend panel](docs/spend.png)

On **Spend** (`/spend`) you set:

- a **monthly ceiling** (in £)
- a **reset day** (your billing date)
- an optional **default per-session ceiling**

You can also set a ceiling on any single session from its page.

The proxy checks every request *before* it is sent. If spend so far, plus requests in flight, plus this request's maximum possible cost (its `max_tokens` × output price, plus its likely input) would cross a ceiling, the request is refused. The refusal is the same kind of error Anthropic returns for its own spend limits (400, `x-should-retry: false`), so the agent stops and shows you the reason:

> AgentLedger blocked this request from claude-code in acme/web-app (session claude-20261201-…): monthly ceiling £2.00 would be exceeded. Spent £1.90 this period + up to £0.51 for this request. Largest spender this period: claude-code in acme/web-app (£1.90). Resets 2027-01-01.

Raise the ceiling on `/spend` and the next request goes through immediately. **Export CSV** gives one row per request for the period.

## How it works

```
your agent ──ANTHROPIC_BASE_URL──▶ proxy (127.0.0.1:8787) ──▶ api.anthropic.com
     │                                │  logs model, tokens, cost; enforces ceilings
     │ agentledger run (wrapper)      ▼
     └─ session start/heartbeat/end ─▶ SQLite (data/agentledger.db) ◀── dashboard (127.0.0.1:3000)
        + files changed (git)          ▲
     Claude Code hooks (optional) ─────┘        GitHub API (read-only) ─▶ pushed commits
```

- **Cost** comes from the `usage` block of each response: input, cache writes (5m/1h), cache reads, output, fast mode, US-only inference, and web searches. These are priced from `config/pricing.json`. To update prices, edit that file; the proxy picks the change up without a restart. A model missing from the file shows as "unpriced" rather than guessed.
- **Session tagging** uses the base URL: `http://127.0.0.1:8787/t/<session>/<owner>/<repo>`. The wrapper sets this for you. Any agent that honours `ANTHROPIC_BASE_URL` can also set it by hand, which gets you cost per session without the git details.
- **Files touched** are files that differ from when the session started (files you'd already edited only count if they change again), plus what the agent's hooks report, plus files in commits pushed during the session.

## Commands

| Command | What it does |
|---|---|
| `npm run setup` | Install, create `.env` and the database |
| `npm start` | Proxy + dashboard |
| `npm run demo` | Dashboard with fake data (separate DB) |
| `npm run seed` | Load the fake data into the current DB (**replaces its contents**) |
| `npm run proxy` / `npm run web` | Run one half on its own |
| `npm test` | Unit tests |
| `node bin/agentledger.mjs run [--agent NAME] [--session ID] [--repo OWNER/NAME] -- <cmd>` | Run an agent through AgentLedger |
| `node bin/agentledger.mjs hooks` | Print Claude Code hook settings |

Configuration lives in `.env`; every variable is documented in [.env.example](.env.example). Prices and the £/$ rate are in [config/pricing.json](config/pricing.json).

## Good to know

- **Localhost only, no login.** Both servers bind to `127.0.0.1`. Don't expose them on a network.
- **Your API key** stays in your agent's environment. The proxy forwards it unchanged and never writes it anywhere.
- **The £ figures** use the rate in `config/pricing.json` → `fx.usdToDisplay`. Set it to today's rate; Anthropic bills in USD.
- **Claude subscriptions**: if Claude Code is signed in to a Pro or Max plan instead of using an API key, AgentLedger can't promise it routes through the proxy. Any costs shown would be API list-price equivalents, not what you're billed.

### Troubleshooting

- *"proxy is not running"* from `agentledger run`: start it with `npm start`.
- *Session shows no folder, branch or files*: you set `ANTHROPIC_BASE_URL` yourself instead of using `agentledger run`, or the folder isn't a git repo.
- *GitHub shows an error on the session page*: check `GITHUB_TOKEN` in `.env` and that the token covers that repo. A branch that was never pushed is reported as such, and that's normal.
- *A request was blocked unexpectedly*: the block reason (on `/spend` and in the agent's output) shows the numbers it used.

## Project docs

[REPORT.md](REPORT.md) has build notes for each phase, [DECISIONS.md](DECISIONS.md) has the design choices with reasons, and [BACKLOG.md](BACKLOG.md) has deferred ideas.
