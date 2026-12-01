// Local git inspection for the wrapper (runs `git` in the agent's working folder).
// Files touched = paths whose content now differs from what it was when the session
// started. Files that were already dirty at start count only if they change again.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FileChange } from "@agentledger/shared";

const run = promisify(execFile);

async function git(cwd: string, args: string[], input?: string): Promise<string> {
  if (input !== undefined) {
    return new Promise((resolve, reject) => {
      const child = execFile("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
      child.stdin!.end(input);
    });
  }
  const { stdout } = await run("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

async function tryGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    return (await git(cwd, args)).trim();
  } catch {
    return null;
  }
}

export interface RepoInfo {
  repoRoot: string;
  branch: string | null;
  headSha: string | null;
  /** owner/name parsed from the origin remote, if it is a GitHub URL. */
  githubRepo: string | null;
}

export function parseGitHubRemote(url: string): string | null {
  const m = url.trim().match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}` : null;
}

export async function repoInfo(cwd: string): Promise<RepoInfo | null> {
  const repoRoot = await tryGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!repoRoot) return null;
  const branch = await tryGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = await tryGit(cwd, ["rev-parse", "--verify", "-q", "HEAD"]);
  const remote = await tryGit(cwd, ["remote", "get-url", "origin"]);
  return { repoRoot, branch: branch === "HEAD" ? null : branch, headSha, githubRepo: remote ? parseGitHubRemote(remote) : null };
}

const MAX_FILES = 5000;
const DELETED = "<deleted>";

/** Paths (repo-relative) differing from `base` (a commit, or the empty tree), incl. untracked. */
async function changedPaths(root: string, base: string | null): Promise<Map<string, FileChange["kind"]>> {
  const out = new Map<string, FileChange["kind"]>();
  if (base) {
    const diff = await git(root, ["diff", "--name-status", "--no-renames", "-z", base, "--"]);
    const parts = diff.split("\0").filter(Boolean);
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const s = parts[i];
      out.set(parts[i + 1], s.startsWith("A") ? "added" : s.startsWith("D") ? "deleted" : "modified");
    }
  } else {
    for (const p of (await git(root, ["ls-files", "-z"])).split("\0").filter(Boolean)) out.set(p, "added");
  }
  for (const p of (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean)) out.set(p, "added");
  return out;
}

async function hashes(root: string, paths: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!paths.length) return result;
  const fs = await import("node:fs");
  const existing = paths.filter((p) => fs.existsSync(`${root}/${p}`) && fs.statSync(`${root}/${p}`).isFile());
  for (const p of paths) if (!existing.includes(p)) result.set(p, DELETED);
  if (existing.length) {
    const out = (await git(root, ["hash-object", "--stdin-paths"], existing.join("\n") + "\n")).trim().split("\n");
    existing.forEach((p, i) => result.set(p, out[i]));
  }
  return result;
}

export interface Baseline {
  root: string;
  startSha: string | null;
  dirty: Map<string, string>; // path -> content hash at session start
}

export async function takeBaseline(root: string, startSha: string | null): Promise<Baseline> {
  const changed = await changedPaths(root, startSha);
  const paths = [...changed.keys()].slice(0, MAX_FILES);
  return { root, startSha, dirty: await hashes(root, paths) };
}

/** Files this session has changed so far. */
export async function filesTouched(b: Baseline): Promise<FileChange[]> {
  const changed = await changedPaths(b.root, b.startSha);
  const candidates = new Set<string>([...changed.keys(), ...b.dirty.keys()]);
  const list = [...candidates].slice(0, MAX_FILES);
  const now = await hashes(b.root, list);
  const out: FileChange[] = [];
  for (const p of list) {
    const before = b.dirty.get(p);
    const after = now.get(p);
    if (before !== undefined && before === after) continue; // pre-existing change, untouched
    if (before === undefined && !changed.has(p)) continue;
    const kind = after === DELETED ? "deleted" : changed.get(p) ?? "modified";
    out.push({ path: p, kind });
  }
  return out.sort((a, b2) => a.path.localeCompare(b2.path));
}

/** SHAs committed on HEAD since the session started. */
export async function commitsSince(root: string, startSha: string | null): Promise<string[]> {
  if (!startSha) {
    const all = await tryGit(root, ["rev-list", "--max-count=500", "HEAD"]);
    return all ? all.split("\n").filter(Boolean) : [];
  }
  const r = await tryGit(root, ["rev-list", "--max-count=500", `${startSha}..HEAD`]);
  return r ? r.split("\n").filter(Boolean) : [];
}

export async function currentBranch(root: string): Promise<string | null> {
  const b = await tryGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return b && b !== "HEAD" ? b : null;
}

export interface LocalCommit {
  sha: string;
  message: string;
  at: string;
}

/** Commits on HEAD since the session started, with subject line and author date. */
export async function commitDetailsSince(root: string, startSha: string | null): Promise<LocalCommit[]> {
  const range = startSha ? [`${startSha}..HEAD`] : ["HEAD"];
  const out = await tryGit(root, ["log", "--max-count=200", "--format=%H%x1f%s%x1f%aI", ...range]);
  if (!out) return [];
  return out.split("\n").filter(Boolean).map((l) => {
    const [sha, message, at] = l.split("\x1f");
    return { sha, message, at };
  });
}
