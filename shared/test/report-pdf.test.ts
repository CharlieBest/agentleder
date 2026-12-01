import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { renderReportPdf } from "../src/report-pdf";
import { sessionSentence, summarySentence, type Report, type ReportSession } from "../src/report";

function session(i: number, files: number, commands: number): ReportSession {
  const start = new Date(2026, 11, 1, 9 + (i % 8), 0);
  return {
    id: `s${i}`,
    agentName: "Claude Code",
    branch: "main",
    folder: i % 2 ? "packages/billing" : ".",
    startedAt: start,
    endedAt: new Date(start.getTime() + 42 * 60000),
    durationMs: 42 * 60000,
    finished: true,
    exitCode: 0,
    costUsd: 0.5 + i / 10,
    requests: 10,
    blockedRequests: 0,
    files: Array.from({ length: files }, (_, k) => ({ path: `src/very/long/path/to/module-${k}/index.ts`, kind: "modified" })),
    commands: Array.from({ length: commands }, (_, k) => ({ at: start, command: `npm test -- --grep "case ${k}" → ✓ 😀` })),
    commits: [{ sha: "abcdef1234567", message: "feat: invoice module", url: "https://github.com/a/b/commit/abc" }],
  };
}

function report(sessions: ReportSession[]): Report {
  return {
    repo: "acme/web-app",
    repoUrl: null,
    from: new Date(2026, 11, 1),
    to: new Date(2026, 11, 7),
    generatedAt: new Date(2026, 11, 8),
    currency: "GBP",
    usdToDisplay: 0.79,
    pricingVersion: "2026-12-01",
    totals: {
      sessions: sessions.length,
      costUsd: sessions.reduce((a, s) => a + s.costUsd, 0),
      durationMs: sessions.reduce((a, s) => a + s.durationMs, 0),
      files: 10,
      commands: 5,
      commits: 1,
      agents: ["Claude Code"],
    },
    sessions,
  };
}

describe("renderReportPdf", () => {
  it("always produces exactly one page, even for a huge report with non-Latin characters", async () => {
    for (const r of [report([]), report([session(1, 3, 2)]), report(Array.from({ length: 40 }, (_, i) => session(i, 60, 40)))]) {
      const bytes = await renderReportPdf(r);
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(1);
      expect(doc.getTitle()).toBe("Work report: acme/web-app");
    }
  });
});

describe("plain-English sentences", () => {
  it("describe a session without jargon", () => {
    const r = report([session(1, 3, 2)]);
    expect(sessionSentence(r, r.sessions[0])).toBe(
      'Claude Code worked in the packages/billing folder on the "main" branch for 42 min: 3 files changed, 2 commands run, 1 commit saved. Cost £0.47.',
    );
    expect(summarySentence(report([]))).toMatch(/No agent sessions/);
  });
});
