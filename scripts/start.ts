// npm start: one command for the proxy and the dashboard.
import { ensureDb, ensureEnvFile, loadEnv, runAll } from "./lib";

ensureEnvFile();
loadEnv();
ensureDb(); // applies any schema change after a git pull

const port = process.env.AGENTLEDGER_PROXY_PORT || "8787";
console.log(`[agentledger] dashboard: http://127.0.0.1:3000   proxy: http://127.0.0.1:${port}`);
if (!process.env.GITHUB_TOKEN) console.log("[agentledger] GITHUB_TOKEN not set: GitHub commit sync is off (everything else works).");

runAll([
  { name: "proxy", cmd: "npm", args: ["run", "start", "-w", "proxy", "--silent"] },
  { name: "web", cmd: "npm", args: ["run", "dev", "-w", "web", "--silent"] },
]);
