// npm run demo: the dashboard with fake data, no API key needed.
// Uses its own database (data/demo.db) so your real data is never touched.
import path from "node:path";
import { ensureDb, loadEnv, ROOT, runAll } from "./lib";

loadEnv();
process.env.AGENTLEDGER_DB_PATH = path.join(ROOT, "data", "demo.db");
process.env.AGENTLEDGER_DEMO = "1";
ensureDb();

const { seed, demoTick } = await import("./seed");
const r = await seed();
console.log(`[agentledger] demo: seeded ${r.sessions} fake sessions into data/demo.db`);
console.log("[agentledger] demo: open http://127.0.0.1:3000  (Ctrl-C to stop)");

setInterval(() => demoTick().catch((e) => console.error("[agentledger] demo tick failed:", e.message)), 8000);
runAll([{ name: "web", cmd: "npm", args: ["run", "dev", "-w", "web", "--silent"] }]);
