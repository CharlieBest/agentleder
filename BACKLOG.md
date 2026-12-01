# Backlog

Deferred ideas. Not in v1 unless a phase requires it.

- Message Batches cost attribution (results settle asynchronously; 50% discount).
- Priority Tier pricing (not on the public pricing page; currently priced at standard with a note).
- Live FX rate for GBP display (currently a manual number in `config/pricing.json`).
- Pricing-page change detection (warn when `config/pricing.json` is older than N days).
- `npm audit` flags a ReDoS in `effect`, pulled in by the Prisma 7 CLI (dev tooling only, not the runtime path). Revisit when Prisma ships a fix.
