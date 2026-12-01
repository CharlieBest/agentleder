// The only module that talks to GitHub. Read-only; personal access token; no write scopes.
//
// Docs: docs.github.com was unreachable from the build environment, so the contract below
// was read from GitHub's official OpenAPI description (github/rest-api-description, as
// published in @octokit/openapi 24.0.0, file generated/api.github.com.deref.json). The
// canonical pages for each operation, per that spec's externalDocs:
//   Get a repository  GET /repos/{owner}/{repo}
//     https://docs.github.com/rest/repos/repos#get-a-repository
//     fields used: full_name, html_url, private, default_branch
//   Get a branch      GET /repos/{owner}/{repo}/branches/{branch}
//     https://docs.github.com/rest/branches/branches#get-a-branch
//     fields used: name, commit.sha
//   List commits      GET /repos/{owner}/{repo}/commits?sha=&since=&until=&per_page=
//     https://docs.github.com/rest/commits/commits#list-commits
//     since/until are ISO 8601 "YYYY-MM-DDTHH:MM:SSZ"; per_page max 100.
//   Get a commit      GET /repos/{owner}/{repo}/commits/{ref}
//     https://docs.github.com/rest/commits/commits#get-a-commit
//     files[].filename, files[].status (added|removed|modified|renamed|copied|changed|unchanged),
//     files[].previous_filename; over 300 files the list is paginated (we read page 1 only).
// Verified against live api.github.com responses (2026-12-01): the default
// X-GitHub-Api-Version is 2022-11-28, and the accepted fine-grained permissions are
// metadata=read (repo, branch) and contents=read (commits).

export interface GitHubActivityRequest {
  /** "owner/name" */
  repo: string;
  /** Branch to read commits from. Omit to use the repo's default branch. */
  branch?: string | null;
  since: Date;
  until?: Date;
  token: string;
  /** Max commits to fetch file lists for (each costs one request). Default 30. */
  maxCommits?: number;
}

export interface GitHubCommitFile {
  path: string;
  status: string;
  previousPath: string | null;
}

export interface GitHubCommit {
  sha: string;
  message: string;
  authoredAt: string;
  htmlUrl: string;
  files: GitHubCommitFile[];
  filesTruncated: boolean;
}

export type GitHubActivity =
  | {
      ok: true;
      repo: { fullName: string; htmlUrl: string; private: boolean; defaultBranch: string };
      branch: { name: string; headSha: string } | null;
      commits: GitHubCommit[];
      commitsTruncated: boolean;
    }
  | { ok: false; status: number | null; error: string };

const API = "https://api.github.com";
const API_VERSION = "2022-11-28";

class GitHubError extends Error {
  constructor(readonly status: number | null, message: string) {
    super(message);
  }
}

async function gh<T>(path: string, token: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API + path, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": API_VERSION,
        "User-Agent": "agentledger",
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new GitHubError(null, `network error: ${(e as Error).message}`);
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = ((await res.json()) as { message?: string }).message || msg;
    } catch {
      /* ignore */
    }
    throw new GitHubError(res.status, `${res.status} ${msg} (${path.split("?")[0]})`);
  }
  return (await res.json()) as T;
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export async function fetchGitHubActivity(req: GitHubActivityRequest): Promise<GitHubActivity> {
  const [owner, name] = req.repo.split("/");
  if (!owner || !name) return { ok: false, status: null, error: `repo must be owner/name, got '${req.repo}'` };
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const maxCommits = req.maxCommits ?? 30;

  try {
    const r = await gh<{ full_name: string; html_url: string; private: boolean; default_branch: string }>(base, req.token);
    const branchName = req.branch || r.default_branch;

    let branch: { name: string; headSha: string } | null = null;
    try {
      const b = await gh<{ name: string; commit: { sha: string } }>(`${base}/branches/${encodeURIComponent(branchName)}`, req.token);
      branch = { name: b.name, headSha: b.commit.sha };
    } catch (e) {
      // A local branch that was never pushed is normal; it simply has no remote commits.
      if (!(e instanceof GitHubError && e.status === 404)) throw e;
    }

    const commits: GitHubCommit[] = [];
    let commitsTruncated = false;
    if (branch) {
      const q = new URLSearchParams({ sha: branch.name, since: iso(req.since), per_page: "100" });
      if (req.until) q.set("until", iso(req.until));
      const list = await gh<Array<{ sha: string; html_url: string; commit: { message: string; author: { date: string } | null } }>>(
        `${base}/commits?${q}`,
        req.token,
      );
      commitsTruncated = list.length > maxCommits;
      for (const c of list.slice(0, maxCommits)) {
        const full = await gh<{ files?: Array<{ filename: string; status: string; previous_filename?: string }> }>(
          `${base}/commits/${c.sha}`,
          req.token,
        );
        const files = (full.files ?? []).map((f) => ({ path: f.filename, status: f.status, previousPath: f.previous_filename ?? null }));
        commits.push({
          sha: c.sha,
          message: c.commit.message,
          authoredAt: c.commit.author?.date ?? new Date(0).toISOString(),
          htmlUrl: c.html_url,
          files,
          filesTruncated: files.length >= 300,
        });
      }
    }

    return {
      ok: true,
      repo: { fullName: r.full_name, htmlUrl: r.html_url, private: r.private, defaultBranch: r.default_branch },
      branch,
      commits,
      commitsTruncated,
    };
  } catch (e) {
    if (e instanceof GitHubError) return { ok: false, status: e.status, error: e.message };
    return { ok: false, status: null, error: (e as Error).message };
  }
}
