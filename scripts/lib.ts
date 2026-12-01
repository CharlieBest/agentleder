// Helpers shared by the setup / start / demo scripts.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.AGENTLEDGER_HOME ||= ROOT;

/** Load <root>/.env into process.env (without overriding variables already set). */
export function loadEnv() {
  const file = path.join(ROOT, ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[m[1]] === undefined && value !== "") process.env[m[1]] = value;
  }
}

export function ensureEnvFile() {
  const env = path.join(ROOT, ".env");
  if (!fs.existsSync(env)) {
    fs.copyFileSync(path.join(ROOT, ".env.example"), env);
    console.log("[agentledger] created .env from .env.example");
  }
}

/** Create or migrate the SQLite schema (idempotent). */
export function ensureDb(env: NodeJS.ProcessEnv = process.env) {
  fs.mkdirSync(path.join(ROOT, "data"), { recursive: true });
  execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["prisma", "db", "push"], {
    cwd: path.join(ROOT, "shared"),
    env,
    stdio: ["ignore", "ignore", "inherit"],
  });
}

const COLORS = ["\x1b[36m", "\x1b[35m", "\x1b[33m"];

/** Run several long-lived processes with prefixed output; Ctrl-C stops them all. */
export function runAll(procs: { name: string; cmd: string; args: string[]; env?: NodeJS.ProcessEnv }[]) {
  const children: ChildProcess[] = [];
  let stopping = false;
  const stop = (code = 0) => {
    if (stopping) return;
    stopping = true;
    for (const c of children) c.kill("SIGINT");
    setTimeout(() => process.exit(code), 500);
  };
  procs.forEach((p, i) => {
    const color = process.stdout.isTTY ? COLORS[i % COLORS.length] : "";
    const reset = color ? "\x1b[0m" : "";
    const child = spawn(p.cmd, p.args, { cwd: ROOT, env: { ...process.env, ...p.env }, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
    const prefix = `${color}${p.name.padEnd(5)}${reset} | `;
    const pipe = (stream: NodeJS.ReadableStream, out: NodeJS.WriteStream) => {
      let buf = "";
      stream.on("data", (d: Buffer) => {
        buf += d.toString();
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const l of lines) out.write(prefix + l + "\n");
      });
    };
    pipe(child.stdout!, process.stdout);
    pipe(child.stderr!, process.stderr);
    child.on("exit", (code) => {
      if (!stopping) {
        console.error(`[agentledger] ${p.name} exited (${code}); stopping`);
        stop(code ?? 1);
      }
    });
    children.push(child);
  });
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => stop(0));
}
