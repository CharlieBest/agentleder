// npm run setup: install happens first (npm install), then this creates .env and the DB.
import { ensureDb, ensureEnvFile, loadEnv } from "./lib";

ensureEnvFile();
loadEnv();
ensureDb();
console.log(`
[agentledger] setup done.

  Start everything:     npm start            (proxy on :8787, dashboard on http://127.0.0.1:3000)
  Try it with fake data: npm run demo
  Run an agent:         node ${process.env.AGENTLEDGER_HOME}/bin/agentledger.mjs run -- claude
`);
