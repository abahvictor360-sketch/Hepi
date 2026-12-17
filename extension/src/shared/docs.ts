// Turning uploaded files into text Hepi can read. PDFs go to Claude (see options.ts);
// Word and plain-text files are read here, in the browser.
import { unzipSync, strFromU8 } from "fflate";

export const MAX_DOC_BYTES = 10 * 1024 * 1024;

export type DocFormat = "pdf" | "docx" | "text" | "unsupported";

export function formatOf(name: string, mime: string): DocFormat {
  const n = name.toLowerCase();
  if (mime === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || n.endsWith(".docx")) return "docx";
  if (mime.startsWith("text/") || /\.(txt|md|text)$/.test(n)) return "text";
  return "unsupported";
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Pull the plain text out of a .docx file: paragraphs become lines, tabs and breaks are kept. */
export function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
  const xml = files["word/document.xml"];
  if (!xml) throw new Error("This doesn't look like a Word document.");
  return strFromU8(xml)
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:(br|cr)\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e])
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function newDocId(): string {
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return "doc_" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function sizeLabel(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
