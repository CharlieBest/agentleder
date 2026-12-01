#!/usr/bin/env node
// Entry point for the `agentledger` command. Works from any directory: it loads the
// TypeScript CLI from this checkout via tsx.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

process.env.AGENTLEDGER_HOME ||= path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
register();
await import("../proxy/src/cli.ts");
