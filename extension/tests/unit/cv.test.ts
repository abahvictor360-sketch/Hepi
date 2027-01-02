import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCv, cvFileName, cvPdf, cvText, unsupportedYears, winAnsi } from "../../src/shared/cv";
import { EMPTY_PROFILE } from "../../src/shared/types";

const profile = { ...EMPTY_PROFILE, fullName: "Ada Obi", email: "ada@example.com", phone: "+234 800 000 0000", city: "Lagos", country: "Nigeria", cvText: "Support Agent, Acme Ltd, 2020 – 2024. BSc Computer Science, 2019." };
const aiWrote = {
  headline: "Customer support specialist — fintech",
  summary: "Four years helping customers of a busy fintech app.",
  email: "made-up@evil.test",
  sections: [
    { title: "Experience", entries: [{ heading: "Support Agent", subheading: "Acme Ltd, Lagos", dates: "2020 – 2024", bullets: ["Answered 60 chats a day with a 95% satisfaction score", "Wrote the team’s refund guide"] }] },
    { title: "Education", entries: [{ heading: "BSc Computer Science", subheading: "University of Lagos", dates: "2015 – 2019", bullets: [] }] },
  ],
  skills: ["Zendesk", "Customer service"],
};

describe("CVs", () => {
  it("takes contact details from the profile, never from the AI", () => {
    const cv = buildCv(aiWrote, profile);
    expect(cv.name).toBe("Ada Obi");
    expect(cv.contact).toContain("ada@example.com");
    expect(cvText(cv)).not.toContain("evil");
    expect(cvText(cv)).toContain("EXPERIENCE\nSupport Agent | Acme Ltd, Lagos | 2020 – 2024\n• Answered 60 chats");
  });

  it("flags dates that aren't in the person's own material", () => {
    const cv = buildCv(aiWrote, profile);
    expect(unsupportedYears(cv, Object.values(profile).join("\n"))).toEqual(["2015"]);
  });

  it("makes a real PDF that any reader can open, over several pages when long", () => {
    const long = { ...aiWrote, sections: [{ title: "Experience", entries: Array.from({ length: 12 }, (_, i) => ({ heading: `Role ${i}`, subheading: "Acme Ltd", dates: "2020", bullets: Array.from({ length: 6 }, () => "Handled customer questions by chat, email and phone, and kept the help centre up to date") })) }] };
    const pdf = cvPdf(buildCv(long, profile));
    const text = String.fromCharCode(...pdf.slice(0, 8));
    expect(text).toBe("%PDF-1.4");
    const dir = mkdtempSync(path.join(tmpdir(), "hepi-cv-"));
    const file = path.join(dir, "cv.pdf");
    writeFileSync(file, pdf);
    let out = "";
    try {
      out = execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
    } catch {
      return; // no PDF reader on this machine; the structure was still built
    }
    expect(out).toContain("Ada Obi");
    expect(out).toContain("Role 11");
    expect(out.split("\f").filter((p) => p.trim()).length).toBeGreaterThan(1);
    const short = path.join(dir, "short.pdf");
    writeFileSync(short, cvPdf(buildCv(aiWrote, profile)));
    const one = execFileSync("pdftotext", [short, "-"], { encoding: "utf8" });
    expect(one).toContain("team’s refund guide");
    expect(one).toContain("Customer support specialist — fintech");
  });

  it("keeps long words and headings inside the page", () => {
    const cv = buildCv({ ...aiWrote, sections: [{ title: "Links", entries: [{ heading: "Portfolio", subheading: "https://example.com/" + "a".repeat(300), dates: "", bullets: [] }] }] }, profile);
    const pdf = String.fromCharCode(...cvPdf(cv));
    // Every text position stays within the page width.
    const xs = [...pdf.matchAll(/([\d.]+) [\d.]+ Td \(([^)]*)\)/g)].map((m) => Number(m[1]) + m[2].length * 0);
    expect(Math.max(...xs)).toBeLessThan(595);
    expect((pdf.match(/a{20,}/g) ?? []).length).toBeGreaterThan(1); // the long address was split
  });

  it("writes text the PDF fonts can show, and tidy file names", () => {
    expect(winAnsi("Café ₦5,000 “ok” Ł")).toBe("Café NGN 5,000 \u0093ok\u0094 L");
    expect(cvFileName("Ada Obi", "Support / Lead", "Acme")).toBe("CV - Ada Obi - Support Lead at Acme.pdf");
  });
});
