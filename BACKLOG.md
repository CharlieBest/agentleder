# Backlog

Deferred ideas. Not in v1 unless a phase requires it.

- Message Batches cost attribution (results settle asynchronously; 50% discount).
- Priority Tier pricing (not on the public pricing page; currently priced at standard with a note).
- Live FX rate for GBP display (currently a manual number in `config/pricing.json`).
- Pricing-page change detection (warn when `config/pricing.json` is older than N days).
- `npm audit` flags a ReDoS in `effect`, pulled in by the Prisma 7 CLI (dev tooling only, not the runtime path). Revisit when Prisma ships a fix.
- Two agents in the same working tree at once: git-based files-touched can't tell them apart (hook-sourced files can). Consider `git worktree` guidance or per-agent attribution.
- Session detail: "Sync from GitHub now" button (web currently doesn't hold the token).
- Read GitHub commit file lists past the first 300 files (paginated).
- Hooks for other harnesses (Cursor, Aider, Codex CLI) once their hook payloads are documented.
- Option to fail closed when the guardrail check errors.
- Warn (not block) at a configurable % of the ceiling, e.g. desktop notification at 80%.
- Count input tokens exactly before forwarding (free count_tokens endpoint) for a tighter estimate, at the cost of an extra round-trip.
- Report branding (logo, client name, custom footer) — v1 explicitly has none.
- Multi-page "full detail" PDF variant.
- Non-Latin characters in the PDF (standard Helvetica is WinAnsi-only; others are shown as "?"). Embed a Unicode font.
- Production build mode for the dashboard (`next build` + `next start`) as an option.
- Windows: the wrapper and scripts are written to work, but they're untested there.
- A packaged CLI (`npx agentledger`) instead of `node ~/agentledger/bin/agentledger.mjs` or `npm link`.
