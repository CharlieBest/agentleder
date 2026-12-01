// How an agent tells the proxy which session and repo a request belongs to.
//
// Primary: encode the tags in the base URL, which every Anthropic SDK and Claude Code honor:
//   ANTHROPIC_BASE_URL=http://127.0.0.1:8787/t/$AGENT_SESSION/$AGENT_REPO
// The SDK then calls  /t/<session>/<owner>/<repo>/v1/messages . The repo may contain "/";
// everything between the session segment and "/v1/" is the repo.
//
// Fallback: headers x-agentledger-session / x-agentledger-repo (e.g. via Claude Code's
// ANTHROPIC_CUSTOM_HEADERS). Path tags win when both are present.

export interface ParsedTarget {
  sessionTag: string | null;
  repoTag: string | null;
  /** Upstream path + query, always starting with "/". */
  pathAndQuery: string;
}

export function parseTarget(url: string, headers: Record<string, string | string[] | undefined>): ParsedTarget {
  const h = (name: string) => {
    const v = headers[name];
    return (Array.isArray(v) ? v[0] : v)?.trim() || null;
  };
  let sessionTag = h("x-agentledger-session");
  let repoTag = h("x-agentledger-repo");
  let pathAndQuery = url.startsWith("/") ? url : "/" + url;

  const m = pathAndQuery.match(/^\/t\/([^/?]+)(.*)$/);
  if (m) {
    sessionTag = safeDecode(m[1]) || sessionTag;
    const rest = m[2]; // "" | "/owner/repo/v1/..." | "/v1/..."
    const v1 = rest.search(/\/v1(?=[/?]|$)/);
    const repoPart = (v1 === -1 ? rest : rest.slice(0, v1)).replace(/^\/+|\/+$/g, "");
    if (repoPart) repoTag = repoPart.split("/").map(safeDecode).join("/");
    pathAndQuery = v1 === -1 ? "/" : rest.slice(v1);
  }
  return { sessionTag, repoTag, pathAndQuery };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
