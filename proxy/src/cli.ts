// agentledger CLI
//
//   agentledger run [--agent NAME] [--session ID] [--repo OWNER/NAME] -- <command...>
//       Runs an agent with ANTHROPIC_BASE_URL pointed at the proxy and the session tagged.
//       Records repo, branch, working folder, heartbeats, and files touched (via git).
//   agentledger hooks
//       Prints the Claude Code hook settings that send file edits and shell commands
//       to AgentLedger. Paste into ~/.claude/settings.json or .claude/settings.json.

import "./env";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { commitDetailsSince, currentBranch, filesTouched, repoInfo, takeBaseline, type Baseline } from "./git";

const PORT = Number(process.env.AGENTLEDGER_PROXY_PORT || 8787);
const PROXY = process.env.AGENTLEDGER_URL || `http://127.0.0.1:${PORT}`;
const HEARTBEAT_MS = Number(process.env.AGENTLEDGER_HEARTBEAT_MS || 15_000);

function usage(code = 1): never {
  console.error(`usage:
  agentledger run [--agent NAME] [--session ID] [--repo OWNER/NAME] -- <command...>
  agentledger hooks`);
  process.exit(code);
}

async function post(body: unknown): Promise<boolean> {
  try {
    const r = await fetch(`${PROXY}/__agentledger/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) console.error(`[agentledger] ingest ${r.status}: ${await r.text()}`);
    return r.ok;
  } catch (e) {
    console.error(`[agentledger] could not reach proxy at ${PROXY}: ${(e as Error).message}`);
    return false;
  }
}

function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function cmdRun(argv: string[]) {
  const sep = argv.indexOf("--");
  if (sep === -1 || sep === argv.length - 1) usage();
  const opts = argv.slice(0, sep);
  const command = argv.slice(sep + 1);
  const opt = (name: string) => {
    const i = opts.indexOf(`--${name}`);
    return i !== -1 ? opts[i + 1] : undefined;
  };

  const cwd = process.cwd();
  const info = await repoInfo(cwd);
  const agent = opt("agent") || process.env.AGENT_NAME || path.basename(command[0]);
  const sessionId = (opt("session") || process.env.AGENT_SESSION || `${agent}-${stamp()}-${crypto.randomBytes(2).toString("hex")}`).replace(/[^\w.-]/g, "-");
  const repo = opt("repo") || process.env.AGENT_REPO || info?.githubRepo || (info ? path.basename(info.repoRoot) : undefined);

  // Proxy must be up: without it the agent's requests would fail anyway.
  try {
    await fetch(`${PROXY}/__agentledger/health`, { signal: AbortSignal.timeout(2000) });
  } catch {
    console.error(`[agentledger] proxy is not running at ${PROXY}. Start it with: npm run proxy`);
    process.exit(1);
  }

  let baseline: Baseline | null = null;
  if (info) baseline = await takeBaseline(info.repoRoot, info.headSha);

  await post({
    type: "session.start", sessionId, agent, repo, branch: info?.branch ?? undefined,
    workdir: cwd, repoRoot: info?.repoRoot, startSha: info?.headSha ?? undefined,
  });

  const baseUrl = `${PROXY}/t/${encodeURIComponent(sessionId)}${repo ? "/" + repo.split("/").map(encodeURIComponent).join("/") : ""}`;
  console.error(`[agentledger] session ${sessionId} · repo ${repo ?? "-"} · branch ${info?.branch ?? "-"} · folder ${cwd}`);

  const snapshot = async () => {
    if (!baseline || !info) return {};
    try {
      const commits = await commitDetailsSince(info.repoRoot, info.headSha);
      return {
        files: await filesTouched(baseline),
        localCommits: commits.map((c) => c.sha),
        commits,
        branch: (await currentBranch(info.repoRoot)) ?? undefined,
      };
    } catch (e) {
      console.error(`[agentledger] git snapshot failed: ${(e as Error).message}`);
      return {};
    }
  };

  const child = spawn(command[0], command.slice(1), {
    stdio: "inherit",
    env: { ...process.env, ANTHROPIC_BASE_URL: baseUrl, AGENT_SESSION: sessionId, ...(repo ? { AGENT_REPO: repo } : {}), AGENTLEDGER_URL: PROXY },
  });

  let beating = false;
  const timer = setInterval(async () => {
    if (beating) return;
    beating = true;
    await post({ type: "session.heartbeat", sessionId, ...(await snapshot()) });
    beating = false;
  }, HEARTBEAT_MS);

  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));

  child.on("error", async (e) => {
    clearInterval(timer);
    console.error(`[agentledger] failed to start '${command[0]}': ${e.message}`);
    await post({ type: "session.end", sessionId, exitCode: 127 });
    process.exit(127);
  });
  child.on("exit", async (code, signal) => {
    clearInterval(timer);
    const exitCode = code ?? (signal ? 128 : 1);
    await post({ type: "session.end", sessionId, exitCode, ...(await snapshot()) });
    process.exit(exitCode);
  });
}

function cmdHooks() {
  // Claude Code HTTP hook: https://code.claude.com/docs/en/hooks (HTTP hook fields; PostToolUse).
  // Header values interpolate only variables listed in allowedEnvVars.
  const hook = {
    hooks: {
      PostToolUse: [
        {
          matcher: "Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell",
          hooks: [
            {
              type: "http",
              url: `${PROXY}/__agentledger/hooks/claude-code`,
              timeout: 5,
              headers: { "X-AgentLedger-Session": "$AGENT_SESSION" },
              allowedEnvVars: ["AGENT_SESSION"],
            },
          ],
        },
      ],
    },
  };
  console.log(JSON.stringify(hook, null, 2));
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "run") cmdRun(rest);
else if (cmd === "hooks") cmdHooks();
else usage(cmd ? 1 : 0);
