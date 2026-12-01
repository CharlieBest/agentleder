// Seed the database with realistic, clearly fake data so the UI can be shown without an API key.
//
//   npm run seed            -> seeds the DB at AGENTLEDGER_DB_PATH (default data/agentledger.db)
//   npm run demo            -> seeds data/demo.db and starts the web app on it
//
// Costs are computed with the real pricing code from config/pricing.json, so every number
// on screen is internally consistent. Deterministic: the same seed gives the same data.

import { computeCostUsd, emptyUsage, getDb, saveSettings } from "@agentledger/shared";

export const DEMO_REPOS = [
  {
    repo: "northwind/storefront",
    folders: [".", "apps/web", "packages/checkout"],
    branches: ["main", "feat/checkout-redesign", "fix/cart-totals"],
    files: [
      "apps/web/src/pages/checkout.tsx", "apps/web/src/components/CartSummary.tsx", "packages/checkout/src/totals.ts",
      "packages/checkout/src/totals.test.ts", "packages/checkout/src/discounts.ts", "apps/web/src/styles/checkout.css",
      "README.md", "apps/web/src/lib/analytics.ts", "packages/checkout/package.json",
    ],
    commits: ["Fix rounding in cart totals", "Redesign checkout summary", "Add discount code validation", "Tests for multi-currency totals"],
  },
  {
    repo: "northwind/billing-api",
    folders: [".", "src/invoices"],
    branches: ["main", "feat/pdf-invoices"],
    files: ["src/invoices/render.ts", "src/invoices/render.test.ts", "src/routes/invoices.ts", "src/db/migrations/0042_invoice_pdf.sql", "openapi.yaml"],
    commits: ["Generate PDF invoices", "Add invoice download endpoint", "Migration for invoice PDF storage"],
  },
  {
    repo: "sam-dev/side-project",
    folders: ["."],
    branches: ["main"],
    files: ["src/index.ts", "src/parser.ts", "src/parser.test.ts", "package.json"],
    commits: ["Parse nested lists", "Speed up tokenizer"],
  },
];

const AGENTS = [
  { agent: "claude-code", harness: "claude-cli/2.1.300", weight: 9 },
  { agent: "aider", harness: "aider/0.90", weight: 2 },
  { agent: "triage-bot", harness: "Anthropic/JS 0.80.0", weight: 1 },
];
const MODELS = [
  { model: "claude-opus-5-5", weight: 5 },
  { model: "claude-sonnet-5-5", weight: 4 },
  { model: "claude-haiku-5-5", weight: 2 },
];
const COMMANDS = ["npm test", "npm run lint", "git status", "git diff --stat", "npm run build", "npx tsc --noEmit", "npm test -- totals", "git add -A && git commit"];

// Small deterministic PRNG (mulberry32).
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function seed({ days = 14, sessionsPerDay = 3, liveSessions = 2, seedValue = 42, now = new Date() } = {}) {
  const r = rng(seedValue);
  const int = (lo: number, hi: number) => Math.floor(lo + r() * (hi - lo + 1));
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const weighted = <T extends { weight: number }>(xs: T[]) => {
    let x = r() * xs.reduce((s, i) => s + i.weight, 0);
    for (const i of xs) if ((x -= i.weight) < 0) return i;
    return xs[xs.length - 1];
  };
  const hex = (n: number) => Array.from({ length: n }, () => int(0, 15).toString(16)).join("");
  const db = getDb();

  // Wipe in dependency order.
  await db.sessionEvent.deleteMany();
  await db.fileTouch.deleteMany();
  await db.sessionCommit.deleteMany();
  await db.apiRequest.deleteMany();
  await db.session.deleteMany();

  let made = 0;
  const total = days * sessionsPerDay + liveSessions;
  for (let i = 0; i < total; i++) {
    const live = i >= days * sessionsPerDay;
    const repo = r() < 0.55 ? DEMO_REPOS[0] : r() < 0.7 ? DEMO_REPOS[1] : DEMO_REPOS[2];
    const a = weighted(AGENTS);
    const durationMin = live ? int(5, 40) : int(6, 95);
    const start = live
      ? new Date(now.getTime() - durationMin * 60000)
      : new Date(now.getTime() - (days - Math.floor(i / sessionsPerDay)) * 86400e3 + int(8 * 60, 18 * 60) * 60000);
    if (start > now) continue;
    const end = live ? null : new Date(start.getTime() + durationMin * 60000);
    const lastBeat = live ? new Date(now.getTime() - int(5, 40) * 1000) : end!;
    const stamp = start.toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const id = `${a.agent}-${stamp}-${hex(4)}`;
    const folder = pick(repo.folders);

    await db.session.create({
      data: {
        id, source: "wrapper", agent: a.agent, harness: a.harness, repo: repo.repo, branch: pick(repo.branches),
        workdir: `/Users/sam/code/${repo.repo.split("/")[1]}${folder === "." ? "" : "/" + folder}`,
        repoRoot: `/Users/sam/code/${repo.repo.split("/")[1]}`, folder, startSha: hex(40),
        startedAt: start, lastHeartbeatAt: lastBeat, endedAt: end, exitCode: end ? 0 : null,
        githubUrl: `https://github.com/${repo.repo}`, githubDefaultBranch: "main", githubPrivate: true, githubSyncedAt: lastBeat,
      },
    });

    // Model requests, spread across the session.
    const n = Math.max(2, Math.round(durationMin / int(3, 7)));
    let context = int(8_000, 25_000);
    for (let k = 0; k < n; k++) {
      const at = new Date(start.getTime() + ((k + 0.5) / n) * (lastBeat.getTime() - start.getTime()));
      const m = a.agent === "triage-bot" ? MODELS[2] : weighted(MODELS);
      context += int(500, 6_000);
      const u = {
        ...emptyUsage(),
        model: m.model,
        inputTokens: int(200, 3_000),
        cacheReadTokens: k === 0 ? 0 : Math.round(context * 0.9),
        cacheWrite5mTokens: k === 0 ? context : int(500, 6_000),
        outputTokens: int(150, 3_500),
        speed: "standard",
        inferenceGeo: "global",
        serviceTier: "standard",
      };
      const c = computeCostUsd(u);
      await db.apiRequest.create({
        data: {
          createdAt: at, completedAt: at, provider: "anthropic", method: "POST", path: "/v1/messages", sessionTag: id, repoTag: repo.repo,
          userAgent: a.harness, model: m.model, statusCode: 200, streamed: true, upstreamRequestId: `req_demo_${hex(16)}`, durationMs: int(1500, 40_000),
          inputTokens: u.inputTokens, outputTokens: u.outputTokens, cacheWrite5mTokens: u.cacheWrite5mTokens, cacheReadTokens: u.cacheReadTokens,
          speed: "standard", inferenceGeo: "global", serviceTier: "standard", costUsd: c.costUsd, pricingVersion: c.pricingVersion, costNote: c.note,
        },
      });
    }

    // Files, commands, commits.
    const files = [...repo.files].sort(() => r() - 0.5).slice(0, int(1, Math.min(6, repo.files.length)));
    for (const f of files) {
      const kind = r() < 0.2 ? "added" : "modified";
      await db.fileTouch.create({ data: { sessionId: id, path: f, source: "git", changeKind: kind, firstSeenAt: start, lastSeenAt: lastBeat } });
      if (a.agent === "claude-code") {
        await db.fileTouch.create({ data: { sessionId: id, path: f, source: "hook", changeKind: kind, firstSeenAt: start, lastSeenAt: lastBeat } });
        const at = new Date(start.getTime() + r() * (lastBeat.getTime() - start.getTime()));
        await db.sessionEvent.create({ data: { sessionId: id, kind: "file_edit", tool: kind === "added" ? "Write" : "Edit", at, summary: f } });
      }
    }
    if (a.agent === "claude-code") {
      for (let k = 0, nc = int(2, 9); k < nc; k++) {
        const at = new Date(start.getTime() + r() * (lastBeat.getTime() - start.getTime()));
        await db.sessionEvent.create({ data: { sessionId: id, kind: "command", tool: "Bash", at, summary: pick(COMMANDS) } });
      }
    }
    if (!live && r() < 0.6) {
      const sha = hex(40);
      await db.sessionCommit.create({
        data: { sessionId: id, sha, message: pick(repo.commits), authoredAt: end!, url: `https://github.com/${repo.repo}/commit/${sha}`, files: JSON.stringify(files.map((p) => ({ path: p, status: "modified" }))) },
      });
    }
    made++;
  }

  // One historic block, so the guardrail UI has something to show.
  const blockedSession = await db.session.findFirst({ where: { agent: "claude-code", endedAt: { not: null } }, orderBy: { startedAt: "desc" } });
  if (blockedSession) {
    await db.apiRequest.create({
      data: {
        createdAt: new Date(blockedSession.lastHeartbeatAt.getTime() - 60000), provider: "anthropic", method: "POST", path: "/v1/messages",
        sessionTag: blockedSession.id, repoTag: blockedSession.repo, model: "claude-opus-5-5", statusCode: 400, blocked: true, costUsd: 0,
        costNote: "blocked by AgentLedger, not sent to provider",
        blockReason: `AgentLedger blocked this request from claude-code in ${blockedSession.repo} (session ${blockedSession.id}): session ceiling £5.00 would be exceeded. This session has spent £4.71 + up to £0.51 for this request.`,
      },
    });
  }

  await db.settings.deleteMany();
  // Start the spend period where the demo history starts, so the Spend page is full on any date.
  const resetDay = Math.min(28, new Date(now.getTime() - days * 86400e3).getDate());
  await saveSettings({ monthlyCeiling: 120, defaultSessionCeiling: 10, resetDay });
  return { sessions: made };
}

/** Keep the demo's live sessions alive: a new request + heartbeat every few seconds. */
export async function demoTick(now = new Date()) {
  const db = getDb();
  const live = await db.session.findMany({ where: { endedAt: null } });
  const r = rng(now.getTime() & 0xffffffff);
  for (const s of live) {
    const u = { ...emptyUsage(), model: "claude-sonnet-5-5", inputTokens: 400 + Math.floor(r() * 2000), cacheReadTokens: 30_000 + Math.floor(r() * 40_000), cacheWrite5mTokens: 500 + Math.floor(r() * 3000), outputTokens: 200 + Math.floor(r() * 1500) };
    const c = computeCostUsd(u);
    await db.apiRequest.create({
      data: {
        createdAt: now, completedAt: now, provider: "anthropic", method: "POST", path: "/v1/messages", sessionTag: s.id, repoTag: s.repo, userAgent: s.harness,
        model: u.model, statusCode: 200, streamed: true, inputTokens: u.inputTokens, outputTokens: u.outputTokens, cacheWrite5mTokens: u.cacheWrite5mTokens,
        cacheReadTokens: u.cacheReadTokens, costUsd: c.costUsd, pricingVersion: c.pricingVersion, costNote: c.note,
      },
    });
    await db.session.update({ where: { id: s.id }, data: { lastHeartbeatAt: now } });
  }
}

const isMain = process.argv[1] && /seed\.ts$/.test(process.argv[1]);
if (isMain) {
  seed().then((r) => {
    console.log(`[agentledger] seeded ${r.sessions} demo sessions`);
    process.exit(0);
  });
}
