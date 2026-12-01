import { buildReport, renderReportPdf } from "@agentledger/shared";
import { parseReportParams } from "../../../lib/report-params";

export const dynamic = "force-dynamic";

/** GET /report/pdf?repo=owner/name&from=YYYY-MM-DD&to=YYYY-MM-DD -> single-page PDF */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const p = parseReportParams({ repo: q.get("repo"), from: q.get("from"), to: q.get("to") });
  if (!p.repo) return new Response("repo is required", { status: 400 });
  const report = await buildReport({ repo: p.repo, from: p.from, to: p.to });
  const pdf = await renderReportPdf(report);
  const name = `work-report-${p.repo.replace(/[^\w.-]+/g, "-")}-${p.fromStr}-to-${p.toStr}.pdf`;
  return new Response(Buffer.from(pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}"` },
  });
}
