// CVs Hepi writes: a general one from the person's profile and CV, or one tailored to a job.
// Tailoring only rewords, reorders and chooses what to stress: nothing is made up. Contact
// details come from the profile (never from the AI), and dates that aren't in the person's own
// material are flagged on the review card. The result is a plain, ATS-friendly one-column PDF.

import type { Profile } from "./types";

export interface CvEntry {
  heading: string; // e.g. "Customer Support Lead"
  subheading: string; // e.g. "Acme Ltd, Lagos"
  dates: string; // e.g. "2021 – 2024"
  bullets: string[];
}

export interface CvSection {
  title: string; // e.g. "Experience", "Education"
  entries: CvEntry[];
}

export interface Cv {
  name: string;
  contact: string[];
  headline: string;
  summary: string;
  sections: CvSection[];
  skills: string[];
}

const clip = (s: unknown, max: number) => String(s ?? "").replace(/[ \t]+/g, " ").trim().slice(0, max);

/** Builds the CV from what the AI wrote plus the person's own contact details. */
export function buildCv(input: Record<string, unknown>, profile: Profile): Cv {
  const sections = Array.isArray(input.sections) ? input.sections : [];
  return {
    name: clip(profile.fullName, 100) || "Your name",
    contact: [profile.email, profile.phone, [profile.city, profile.country].filter(Boolean).join(", "), ...profile.links.split(/[\n,]+/)]
      .map((x) => clip(x, 120))
      .filter(Boolean)
      .slice(0, 6),
    headline: clip(input.headline, 140),
    summary: clip(input.summary, 1200),
    sections: sections.slice(0, 8).map((s: Record<string, unknown>) => ({
      title: clip(s?.title, 60),
      entries: (Array.isArray(s?.entries) ? s.entries : []).slice(0, 12).map((e: Record<string, unknown>) => ({
        heading: clip(e?.heading, 120),
        subheading: clip(e?.subheading, 160),
        dates: clip(e?.dates, 60),
        bullets: (Array.isArray(e?.bullets) ? e.bullets : []).slice(0, 10).map((b: unknown) => clip(b, 400)).filter(Boolean),
      })),
    })),
    skills: (Array.isArray(input.skills) ? input.skills : []).slice(0, 40).map((x: unknown) => clip(x, 60)).filter(Boolean),
  };
}

/** The CV as plain text: shown on the review card and kept as the document's text. */
export function cvText(cv: Cv): string {
  const out = [cv.name, cv.contact.join(" · ")];
  if (cv.headline) out.push(cv.headline);
  if (cv.summary) out.push("", cv.summary);
  for (const s of cv.sections) {
    out.push("", s.title.toUpperCase());
    for (const e of s.entries) {
      out.push([e.heading, e.subheading, e.dates].filter(Boolean).join(" | "));
      for (const b of e.bullets) out.push(`• ${b}`);
    }
  }
  if (cv.skills.length) out.push("", "SKILLS", cv.skills.join(", "));
  return out.join("\n");
}

/**
 * Years in the new CV that appear nowhere in the person's own material (profile, CV text,
 * documents, notes). A tailored CV should never add any; if one shows up, the person checks it.
 */
export function unsupportedYears(cv: Cv, source: string): string[] {
  const have = new Set(source.match(/\b(19|20)\d{2}\b/g) ?? []);
  const found = cvText(cv).match(/\b(19|20)\d{2}\b/g) ?? [];
  return [...new Set(found.filter((y) => !have.has(y)))];
}

/** A file name like "CV - Ada Obi - Support Engineer at Acme.pdf". */
export function cvFileName(name: string, jobTitle: string, company: string): string {
  const job = [jobTitle, company && `at ${company}`].filter(Boolean).join(" ");
  return `${["CV", name, job].filter(Boolean).join(" - ").replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 120)}.pdf`;
}

// ---------- PDF ----------

// Helvetica widths (1/1000 em) for characters 32–126, from the standard font metrics.
const W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778,
  722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

// Characters outside Latin-1 that the PDF's WinAnsi encoding has.
const WIN: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e,
  "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};
// Letters that don't break down into a plain letter plus an accent.
const PLAIN: Record<string, string> = { Ł: "L", ł: "l", Đ: "D", đ: "d", Ħ: "H", ħ: "h", ı: "i", ẞ: "SS", Ŋ: "N", ŋ: "n", Ɗ: "D", ɗ: "d", Ƙ: "K", ƙ: "k", Ƴ: "Y", ƴ: "y" };

/** Text in the PDF's encoding: one byte per character (accents kept, others approximated). */
export function winAnsi(s: string): string {
  let out = "";
  for (const ch of s.replace(/₦/g, "NGN ").replace(/[\u00A0\u2007\u202F]/g, " ")) {
    const c = ch.codePointAt(0)!;
    if (c < 0x7f || (c >= 0xa0 && c <= 0xff)) out += ch;
    else if (WIN[ch]) out += String.fromCharCode(WIN[ch]);
    else if (PLAIN[ch]) out += PLAIN[ch];
    else {
      const plain = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      out += plain && plain.codePointAt(0)! < 0x7f ? plain : "?";
    }
  }
  return out;
}

function width(s: string, size: number, bold: boolean): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    w += c >= 32 && c <= 126 ? W[c - 32] : 556;
  }
  return (w * size * (bold ? 1.08 : 1)) / 1000;
}

function wrap(s: string, size: number, bold: boolean, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  // A word wider than the line (a long web address) is split across lines.
  const words = s.split(/\s+/).filter(Boolean).flatMap((w) => {
    if (width(w, size, bold) <= max) return [w];
    const parts: string[] = [];
    let part = "";
    for (const ch of w) {
      if (part && width(part + ch, size, bold) > max) {
        parts.push(part);
        part = "";
      }
      part += ch;
    }
    return part ? [...parts, part] : parts;
  });
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (width(next, size, bold) <= max || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const esc = (s: string) => s.replace(/[\\()]/g, (m) => `\\${m}`);

/** Lays the CV out on A4 pages and returns the PDF file. */
export function cvPdf(cv: Cv): Uint8Array {
  const PAGE_W = 595;
  const PAGE_H = 842;
  const M = 50;
  const TEXT_W = PAGE_W - 2 * M;
  const pages: string[] = [];
  let ops = "";
  let y = PAGE_H - M;

  const newPage = () => {
    pages.push(ops);
    ops = "";
    y = PAGE_H - M;
  };
  const room = (h: number) => {
    if (y - h < M) newPage();
  };
  const text = (s: string, x: number, size: number, bold = false, grey = false) => {
    ops += `BT /${bold ? "F2" : "F1"} ${size} Tf ${grey ? "0.33 0.33 0.36" : "0.09 0.09 0.11"} rg ${x.toFixed(1)} ${y.toFixed(1)} Td (${esc(s)}) Tj ET\n`;
  };
  const para = (s: string, size: number, opts: { bold?: boolean; grey?: boolean; indent?: number; gap?: number } = {}) => {
    const indent = opts.indent ?? 0;
    for (const l of wrap(winAnsi(s), size, !!opts.bold, TEXT_W - indent)) {
      room(size * 1.35);
      y -= size * 1.35;
      text(l, M + indent, size, opts.bold, opts.grey);
    }
    y -= opts.gap ?? 0;
  };

  para(cv.name, 20, { bold: true, gap: 2 });
  if (cv.contact.length) para(cv.contact.join("  ·  "), 9.5, { grey: true, gap: 2 });
  if (cv.headline) para(cv.headline, 11.5, { gap: 4 });
  if (cv.summary) {
    y -= 6;
    para(cv.summary, 10, { gap: 2 });
  }

  const section = (title: string) => {
    room(40);
    y -= 14;
    para(title.toUpperCase(), 10.5, { bold: true });
    y -= 4;
    ops += `0.8 0.8 0.82 RG 0.6 w ${M} ${y.toFixed(1)} m ${PAGE_W - M} ${y.toFixed(1)} l S\n`;
    y -= 2;
  };

  for (const s of cv.sections) {
    if (!s.title || !s.entries.length) continue;
    section(s.title);
    for (const e of s.entries) {
      room(30);
      y -= 4;
      // Job title on the left, dates on the right of the same line.
      const dates = winAnsi(e.dates);
      const datesW = dates ? width(dates, 9.5, false) : 0;
      const head = wrap(winAnsi(e.heading), 10.5, true, TEXT_W - datesW - 12);
      head.forEach((l, i) => {
        room(10.5 * 1.35);
        y -= 10.5 * 1.35;
        text(l, M, 10.5, true);
        if (i === 0 && dates) text(dates, PAGE_W - M - datesW, 9.5, false, true);
      });
      if (e.subheading) para(e.subheading, 9.5, { grey: true });
      for (const b of e.bullets) {
        const lines = wrap(winAnsi(b), 10, false, TEXT_W - 14);
        lines.forEach((l, i) => {
          room(13.5);
          y -= 13.5;
          if (i === 0) text("\u0095", M + 2, 10);
          text(l, M + 14, 10);
        });
      }
      y -= 2;
    }
  }
  if (cv.skills.length) {
    section("Skills");
    para(cv.skills.join(", "), 10);
  }
  pages.push(ops);

  // Objects: 1 catalog, 2 page tree, 3–4 fonts, then a page and its content for each page.
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  pages.forEach((content, i) => {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  });
  let pdf = "%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info << /Producer (Hepi) /Title (${esc(winAnsi(`CV - ${cv.name}`))}) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}
