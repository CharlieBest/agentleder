import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commitDetailsSince, commitsSince, filesTouched, parseGitHubRemote, repoInfo, takeBaseline } from "../src/git";

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "al-git-"));
  const g = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "t");
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  fs.writeFileSync(path.join(dir, "b.txt"), "b\n");
  fs.writeFileSync(path.join(dir, "dirty.txt"), "1\n");
  g("add", ".");
  g("commit", "-qm", "init");
  return { dir, g };
}

describe("parseGitHubRemote", () => {
  it("handles https and ssh", () => {
    expect(parseGitHubRemote("https://github.com/acme/web-app.git")).toBe("acme/web-app");
    expect(parseGitHubRemote("git@github.com:acme/web-app.git")).toBe("acme/web-app");
    expect(parseGitHubRemote("https://gitlab.com/acme/x.git")).toBeNull();
  });
});

describe("filesTouched", () => {
  it("reports changes since start, ignoring files already dirty and unchanged", async () => {
    const { dir, g } = repo();
    fs.writeFileSync(path.join(dir, "dirty.txt"), "pre-existing edit\n"); // dirty before the session
    const info = (await repoInfo(dir))!;
    expect(info.branch).toBe("main");
    const base = await takeBaseline(info.repoRoot, info.headSha);

    expect(await filesTouched(base)).toEqual([]);

    fs.writeFileSync(path.join(dir, "a.txt"), "changed\n");
    fs.writeFileSync(path.join(dir, "new.txt"), "n\n");
    fs.rmSync(path.join(dir, "b.txt"));
    g("add", "a.txt");
    g("commit", "-qm", "edit a");

    expect(await filesTouched(base)).toEqual([
      { path: "a.txt", kind: "modified" },
      { path: "b.txt", kind: "deleted" },
      { path: "new.txt", kind: "added" },
    ]);
    expect((await commitsSince(info.repoRoot, info.headSha)).length).toBe(1);
    const details = await commitDetailsSince(info.repoRoot, info.headSha);
    expect(details).toHaveLength(1);
    expect(details[0].message).toBe("edit a");
    expect(Number.isNaN(Date.parse(details[0].at))).toBe(false);

    fs.writeFileSync(path.join(dir, "dirty.txt"), "edited again in session\n");
    expect((await filesTouched(base)).map((f) => f.path)).toContain("dirty.txt");
  });
});
