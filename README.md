# AgentLedger

A local-first control plane for AI coding agents: what each agent is doing, what it costs, and what happened in a repo.

**Status: Phase 1 (the spine).** A proxy logs every Anthropic request with tokens and cost, and a page lists them. See [REPORT.md](REPORT.md) for exact run steps; the full 5-minute setup guide arrives in Phase 5.

```bash
npm run setup
```
```bash
npm run proxy
```
```bash
npm run web
```

Point an agent at `ANTHROPIC_BASE_URL=http://127.0.0.1:8787/t/$AGENT_SESSION/$AGENT_REPO`, then open http://127.0.0.1:3000.

Layout: `/proxy` (local HTTP proxy), `/web` (Next.js UI), `/shared` (Prisma schema, pricing math), `config/pricing.json` (prices, editable without a code change).
Also see [DECISIONS.md](DECISIONS.md) and [BACKLOG.md](BACKLOG.md).
