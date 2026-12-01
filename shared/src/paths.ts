import fs from "node:fs";
import path from "node:path";

/** Walk up from `start` to the monorepo root (the dir holding config/pricing.json). */
export function findRepoRoot(start: string = process.env.AGENTLEDGER_HOME || process.cwd()): string {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, "config", "pricing.json")) && fs.existsSync(path.join(dir, "shared"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`AgentLedger: could not find repo root above ${start}`);
    dir = parent;
  }
}

/** Absolute path to the SQLite file. AGENTLEDGER_DB_PATH overrides; default <root>/data/agentledger.db. */
export function resolveDbPath(): string {
  const p = process.env.AGENTLEDGER_DB_PATH;
  if (p) return path.resolve(p);
  return path.join(findRepoRoot(), "data", "agentledger.db");
}

export function resolveDbUrl(): string {
  return `file:${resolveDbPath()}`;
}

export function resolvePricingPath(): string {
  const p = process.env.AGENTLEDGER_PRICING_PATH;
  if (p) return path.resolve(p);
  return path.join(findRepoRoot(), "config", "pricing.json");
}
