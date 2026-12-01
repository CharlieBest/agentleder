import { describe, expect, it } from "vitest";
import { parseTarget } from "../src/tags";

describe("parseTarget", () => {
  it("parses session and owner/repo from the base-URL prefix", () => {
    expect(parseTarget("/t/sess-1/acme/web-app/v1/messages?beta=true", {})).toEqual({ sessionTag: "sess-1", repoTag: "acme/web-app", pathAndQuery: "/v1/messages?beta=true" });
  });
  it("falls back to headers and passes plain paths through", () => {
    expect(parseTarget("/v1/messages", { "x-agentledger-session": "s", "x-agentledger-repo": "a/b" })).toEqual({ sessionTag: "s", repoTag: "a/b", pathAndQuery: "/v1/messages" });
  });
  it("session only", () => {
    expect(parseTarget("/t/s2/v1/messages", {})).toMatchObject({ sessionTag: "s2", repoTag: null, pathAndQuery: "/v1/messages" });
  });
});
