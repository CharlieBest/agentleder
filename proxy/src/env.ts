// Load the repo-root .env (if any) before anything else reads process.env.
import path from "node:path";
import { config } from "dotenv";
import { findRepoRoot } from "@agentledger/shared";

config({ path: path.join(findRepoRoot(), ".env"), quiet: true });
