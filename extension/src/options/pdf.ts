// Reads a PDF's text inside the browser, for people using a local model (no file leaves the computer).
import * as pdfjs from "pdfjs-dist";

export async function pdfTextLocally(bytes: Uint8Array): Promise<string> {
  pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdf.worker.min.mjs");
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, 50); i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let line = "";
    const lines: string[] = [];
    for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
      line += item.str ?? "";
      if (item.hasEOL) {
        lines.push(line.trim());
        line = "";
      }
    }
    if (line.trim()) lines.push(line.trim());
    pages.push(lines.filter(Boolean).join("\n"));
  }
  await doc.cleanup?.();
  const text = pages.join("\n\n").trim();
  if (!text) throw new Error("This PDF has no readable text (it may be a scanned image). Paste the text instead.");
  return text;
}
