import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { frameIsUseful, joinId, mergeSnapshots, splitId } from "../../src/background/tabs";
import { parseGuide } from "../../src/background/guide";
import { acceptsFile, performAction } from "../../src/content/actions";
import { takeSnapshot } from "../../src/content/snapshot";
import { docxText, formatOf, newDocId } from "../../src/shared/docs";
import { snapshotToText } from "../../src/shared/format";
import { checkAction } from "../../src/shared/safety";
import type { PageSnapshot, SnapshotElement } from "../../src/shared/types";

function el(id: string, kind: SnapshotElement["kind"], label: string): SnapshotElement {
  return { id, kind, label, value: "", required: false, disabled: false, sensitive: false } as SnapshotElement;
}

function snap(url: string, elements: SnapshotElement[], viewport = { width: 800, height: 600 }): PageSnapshot {
  return { url, title: url, headings: [], elements, errors: [], blockers: [], text: `text of ${url}`, viewport } as unknown as PageSnapshot;
}

describe("frame ids", () => {
  it("round-trips ids", () => {
    expect(joinId(0, "e3")).toBe("e3");
    expect(joinId(7, "e3")).toBe("f7:e3");
    expect(splitId("f7:e3")).toEqual({ frameId: 7, local: "e3" });
    expect(splitId("e3")).toEqual({ frameId: 0, local: "e3" });
  });

  it("skips captcha, ad and tiny frames", () => {
    const form = [el("e1", "text", "Name")];
    expect(frameIsUseful(snap("https://jobs.example.com/apply", form))).toBe(true);
    expect(frameIsUseful(snap("https://www.google.com/recaptcha/api2/anchor", form))).toBe(false);
    expect(frameIsUseful(snap("https://jobs.example.com/apply", form, { width: 80, height: 40 }))).toBe(false);
    expect(frameIsUseful(snap("https://x.example.com/", [el("e1", "link", "a")]))).toBe(false);
  });

  it("merges embedded forms with prefixed ids and lists them in the text", () => {
    const top = snap("https://company.example.com/careers", [el("e1", "link", "Home")]);
    const frame = snap("https://ats.example.net/form", [el("e1", "text", "Full name"), el("e2", "button", "Next")]);
    const merged = mergeSnapshots(top, [{ frameId: 3, snap: frame }]);
    expect(merged.elements.map((e) => e.id)).toEqual(["e1", "f3:e1", "f3:e2"]);
    expect(merged.elements[1].frameUrl).toBe("https://ats.example.net/form");
    expect(merged.frames).toEqual([{ id: "f3", url: "https://ats.example.net/form", title: "https://ats.example.net/form" }]);
    const text = snapshotToText(merged);
    expect(text).toContain("inside embedded frame f3");
    expect(text).toContain('[f3:e1] text "Full name"');
  });
});

describe("documents", () => {
  it("detects formats", () => {
    expect(formatOf("cv.pdf", "")).toBe("pdf");
    expect(formatOf("CV.DOCX", "")).toBe("docx");
    expect(formatOf("cv.txt", "text/plain")).toBe("text");
    expect(formatOf("photo.png", "image/png")).toBe("unsupported");
    expect(newDocId()).toMatch(/^doc_[0-9a-f]{12}$/);
  });

  it("reads text from a Word document", () => {
    const xml = `<?xml version="1.0"?><w:document><w:body>
      <w:p><w:r><w:t>Ada Obi</w:t></w:r></w:p>
      <w:p><w:r><w:t>Engineer &amp; designer</w:t><w:tab/><w:t>Lagos</w:t></w:r></w:p>
    </w:body></w:document>`;
    const bytes = zipSync({ "word/document.xml": strToU8(xml), "[Content_Types].xml": strToU8("<Types/>") });
    expect(docxText(bytes)).toBe("Ada Obi\n\n      Engineer & designer\tLagos");
    expect(() => docxText(zipSync({ "a.txt": strToU8("x") }))).toThrow(/Word/);
  });

  it("checks a file against an accept list", () => {
    expect(acceptsFile("", "cv.pdf", "application/pdf")).toBe(true);
    expect(acceptsFile(".pdf,.docx", "cv.pdf", "application/pdf")).toBe(true);
    expect(acceptsFile("application/pdf", "cv.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(false);
    expect(acceptsFile("image/*", "me.png", "image/png")).toBe(true);
  });

  it("allows attaching to a file input, but only an accepted file type", async () => {
    document.body.innerHTML = `<label for="cv">Upload your CV</label><input id="cv" type="file" accept=".pdf,.txt">`;
    const s = takeSnapshot();
    const field = s.elements.find((e) => e.kind === "file")!;
    // In Confirm mode the person sees each upload (a page can read a file as soon as it's attached).
    expect(checkAction({ type: "attach", id: field.id, name: "cv.txt", mime: "text/plain", data: "" }, field, "confirm", "jobs.example.com").decision).toBe("confirm");
    expect(checkAction({ type: "attach", id: field.id, name: "cv.txt", mime: "text/plain", data: "" }, field, "auto", "jobs.example.com").decision).toBe("allow");
    // The real attach (DataTransfer) needs a browser; the e2e test covers it.
    const bad = await performAction({ type: "attach", id: field.id, name: "cv.docx", mime: "application/msword", data: btoa("x") });
    expect(bad.ok).toBe(false);
  });

  it("won't attach to a field that isn't a file upload", () => {
    document.body.innerHTML = `<label for="n">Name</label><input id="n">`;
    const s = takeSnapshot();
    const r = checkAction({ type: "attach", id: s.elements[0].id, name: "cv.txt", mime: "text/plain", data: "" }, s.elements[0], "auto", "jobs.example.com");
    expect(r.decision).toBe("block");
  });
});

describe("guide", () => {
  const s = snap("https://shop.example.com", [el("e1", "button", "Checkout")]);
  it("keeps only real element ids and at most three suggestions", () => {
    const raw = JSON.stringify({
      summary: "A cart page.",
      prediction: "You'll go to checkout next.",
      suggestions: [
        { text: "Check the total", element_id: "", goal: "" },
        { text: "Go to checkout", element_id: "e1", goal: "Go to checkout" },
        { text: "Made up", element_id: "e99", goal: "" },
        { text: "Fourth", element_id: "", goal: "" },
      ],
    });
    const g = parseGuide(raw, s);
    expect(g.summary).toBe("A cart page.");
    expect(g.suggestions).toHaveLength(3);
    expect(g.suggestions[1].elementId).toBe("e1");
    expect(g.suggestions[1].goal).toBe("Go to checkout");
    expect(g.suggestions[2].elementId).toBeUndefined();
    expect(g.suggestions[0].goal).toBeUndefined();
  });
  it("falls back to plain text", () => {
    expect(parseGuide("not json", s).summary).toBe("not json");
  });
});
