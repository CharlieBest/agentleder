// Render a Report to a single A4 page PDF with pdf-lib (pure JS, standard Helvetica fonts).
// The layout tries progressively shorter lists, then fewer sessions, until everything fits
// on one page; anything left out is summarised in a "+N more" line, never silently dropped.

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { blockedSentence, humanDate, humanDuration, humanRange, KIND_WORD, money, sessionSentence, summarySentence, type Report, type ReportSession } from "./report";

const W = 595.28;
const H = 841.89;
const M = 48; // margin
const CONTENT_W = W - 2 * M;
const INK = rgb(0.11, 0.1, 0.09);
const MUTED = rgb(0.42, 0.4, 0.38);
const RULE = rgb(0.85, 0.83, 0.8);

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  mono: PDFFont;
}

type Op =
  | { kind: "text"; text: string; font: keyof Fonts; size: number; color: "ink" | "muted"; x: number; dy: number; align?: "right" }
  | { kind: "rule"; dy: number }
  | { kind: "gap"; dy: number };

interface Limits {
  files: number;
  commands: number;
  commits: number;
  sessions: number;
}

// Helvetica only encodes WinAnsi; replace anything else so drawing never throws.
function sanitizer(font: PDFFont) {
  const ok = new Map<string, boolean>();
  return (s: string) =>
    [...s.replace(/[→←]/g, "->").replace(/\t/g, " ")]
      .map((ch) => {
        if (!ok.has(ch)) {
          try {
            font.encodeText(ch);
            ok.set(ch, true);
          } catch {
            ok.set(ch, false);
          }
        }
        return ok.get(ch) ? ch : "?";
      })
      .join("");
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    // Break very long tokens (paths, commands) by characters.
    let w = word;
    while (!fits(w)) {
      let i = w.length;
      while (i > 1 && !fits(w.slice(0, i))) i--;
      lines.push(w.slice(0, i));
      w = w.slice(i);
    }
    line = w;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function layout(report: Report, sessions: ReportSession[], omitted: ReportSession[], lim: Limits, f: Fonts, clean: (s: string) => string): { ops: Op[]; height: number } {
  const ops: Op[] = [];
  let height = 0;
  const para = (text: string, font: keyof Fonts, size: number, color: "ink" | "muted", indent = 0, lead = 1.35) => {
    for (const l of wrap(clean(text), f[font], size, CONTENT_W - indent)) {
      ops.push({ kind: "text", text: l, font, size, color, x: M + indent, dy: size * lead });
      height += size * lead;
    }
  };
  const gap = (dy: number) => {
    ops.push({ kind: "gap", dy });
    height += dy;
  };

  para(`Work report: ${report.repo}`, "bold", 18, "ink", 0, 1.2);
  para(`${humanDate(report.from)} – ${humanDate(report.to)}  ·  prepared ${humanDate(report.generatedAt)}`, "regular", 9.5, "muted");
  gap(10);
  para(summarySentence(report), "regular", 11, "ink", 0, 1.4);
  gap(8);

  // Key figures
  const t = report.totals;
  const figures: [string, string][] = [
    ["Sessions", String(t.sessions)],
    ["Working time", humanDuration(t.durationMs)],
    ["Files changed", String(t.files)],
    ["AI cost", money(report, t.costUsd)],
  ];
  const colW = CONTENT_W / figures.length;
  figures.forEach(([label, value], i) => {
    ops.push({ kind: "text", text: clean(label.toUpperCase()), font: "regular", size: 7.5, color: "muted", x: M + i * colW, dy: i === 0 ? 10 : 0 });
  });
  height += 10;
  figures.forEach(([, value], i) => {
    ops.push({ kind: "text", text: clean(value), font: "bold", size: 14, color: "ink", x: M + i * colW, dy: i === 0 ? 18 : 0 });
  });
  height += 18;
  gap(12);
  ops.push({ kind: "rule", dy: 0 });

  for (const s of sessions) {
    gap(12);
    // Heading line with cost on the right
    ops.push({ kind: "text", text: clean(`${humanRange(s.startedAt, s.endedAt)}  ·  ${s.agentName}`), font: "bold", size: 10.5, color: "ink", x: M, dy: 14 });
    ops.push({ kind: "text", text: clean(money(report, s.costUsd)), font: "bold", size: 10.5, color: "ink", x: W - M, dy: 0, align: "right" });
    height += 14;
    para(sessionSentence(report, s), "regular", 9.5, "ink", 0, 1.4);
    if (s.blockedRequests) para(blockedSentence(s.blockedRequests), "regular", 8.5, "muted", 10);

    if (s.files.length && lim.files > 0) {
      const shown = s.files.slice(0, lim.files).map((x) => `${x.path}${x.kind && KIND_WORD[x.kind] ? ` (${KIND_WORD[x.kind]})` : ""}`);
      const more = s.files.length - shown.length;
      para(`Files: ${shown.join(",  ")}${more > 0 ? `,  and ${more} more` : ""}`, "mono", 7.5, "muted", 10, 1.45);
    }
    if (s.commands.length && lim.commands > 0) {
      const shown = s.commands.slice(0, lim.commands).map((c) => (c.command.length > 70 ? c.command.slice(0, 67) + "..." : c.command));
      const more = s.commands.length - shown.length;
      para(`Commands: ${shown.join("  ;  ")}${more > 0 ? `  ;  and ${more} more` : ""}`, "mono", 7.5, "muted", 10, 1.45);
    }
    if (s.commits.length && lim.commits > 0) {
      for (const c of s.commits.slice(0, lim.commits)) para(`Saved ${c.sha.slice(0, 7)}: ${c.message}`, "regular", 8.5, "muted", 10);
      if (s.commits.length > lim.commits) para(`and ${s.commits.length - lim.commits} more commits`, "regular", 8.5, "muted", 10);
    }
  }
  if (omitted.length) {
    gap(10);
    const cost = omitted.reduce((a, s) => a + s.costUsd, 0);
    para(`Plus ${omitted.length === 1 ? "1 smaller session" : `${omitted.length} smaller sessions`} not shown, together costing ${money(report, cost)}. Full detail is in AgentLedger.`, "regular", 9, "muted");
  }
  if (!sessions.length && !omitted.length) {
    gap(12);
    para("Nothing to report for this period.", "regular", 10, "muted");
  }
  return { ops, height };
}

const FOOTER_H = 30;

export async function renderReportPdf(report: Report): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Work report: ${report.repo}`);
  doc.setProducer("AgentLedger");
  doc.setCreationDate(report.generatedAt);
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    mono: await doc.embedFont(StandardFonts.Courier),
  };
  const clean = sanitizer(fonts.regular);
  const available = H - 2 * M - FOOTER_H;

  // Fit to one page: shrink lists first, then drop the cheapest sessions.
  // Files matter most to a client reader, so commands are dropped first.
  const levels: Omit<Limits, "sessions">[] = [
    { files: 12, commands: 8, commits: 4 },
    { files: 8, commands: 4, commits: 3 },
    { files: 6, commands: 2, commits: 2 },
    { files: 4, commands: 0, commits: 2 },
    { files: 3, commands: 0, commits: 1 },
    { files: 0, commands: 0, commits: 0 },
  ];
  let chosen: { ops: Op[] } | null = null;
  const byCost = [...report.sessions].sort((a, b) => b.costUsd - a.costUsd);
  for (let n = report.sessions.length; n >= 0 && !chosen; n--) {
    const keep = new Set(byCost.slice(0, n).map((s) => s.id));
    const shown = report.sessions.filter((s) => keep.has(s.id));
    const omitted = report.sessions.filter((s) => !keep.has(s.id));
    for (const lv of levels) {
      const l = layout(report, shown, omitted, { ...lv, sessions: n }, fonts, clean);
      if (l.height <= available) {
        chosen = l;
        break;
      }
    }
  }
  chosen ??= layout(report, [], report.sessions, { files: 0, commands: 0, commits: 0, sessions: 0 }, fonts, clean);

  const page: PDFPage = doc.addPage([W, H]);
  let y = H - M;
  for (const op of chosen.ops) {
    if (op.kind === "gap") {
      y -= op.dy;
    } else if (op.kind === "rule") {
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: RULE });
    } else {
      y -= op.dy;
      const font = fonts[op.font];
      const x = op.align === "right" ? op.x - font.widthOfTextAtSize(op.text, op.size) : op.x;
      page.drawText(op.text, { x, y, size: op.size, font, color: op.color === "ink" ? INK : MUTED });
    }
  }

  const foot = clean(
    `AI cost is model usage at Anthropic list prices (price table ${report.pricingVersion})` +
      (report.currency !== "USD" ? `, converted at ${report.usdToDisplay} ${report.currency} per USD` : "") +
      `. Generated by AgentLedger from activity recorded on this computer.`,
  );
  const footLines = wrap(foot, fonts.regular, 7, CONTENT_W);
  let fy = M + (footLines.length - 1) * 9;
  page.drawLine({ start: { x: M, y: fy + 12 }, end: { x: W - M, y: fy + 12 }, thickness: 0.5, color: RULE });
  for (const l of footLines) {
    page.drawText(l, { x: M, y: fy, size: 7, font: fonts.regular, color: MUTED });
    fy -= 9;
  }
  return doc.save();
}
