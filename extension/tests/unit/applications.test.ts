import { describe, expect, it } from "vitest";
import { companyFromUrl, counts, jobKey, looksLikeJobApplication, needsFollowUp, newApplication, toCsv, update, upsert } from "../../src/shared/applications";

const DAY = 86_400_000;

describe("job application tracker", () => {
  it("treats the same job at a dressed-up address as one application", () => {
    expect(jobKey("https://www.acme.com/jobs/123/apply?utm_source=x#top")).toBe(jobKey("https://acme.com/jobs/123"));
    expect(jobKey("https://boards.greenhouse.io/acme/jobs/1")).not.toBe(jobKey("https://boards.greenhouse.io/acme/jobs/2"));
    expect(jobKey("https://x.com/view?jk=abc&ref=1")).toBe(jobKey("https://x.com/view?jk=abc"));
    const a = newApplication({ company: "Acme", role: "", url: "https://acme.com/jobs/123/apply", source: "hepi" });
    const b = newApplication({ company: "", role: "Junior Developer", url: "https://acme.com/jobs/123", source: "hepi" });
    const list = upsert(upsert([], a), b);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ company: "Acme", role: "Junior Developer" });
  });

  it("keeps what the person typed and never takes a non-web link", () => {
    const mine = newApplication({ company: "Acme", role: "Developer", url: "javascript:alert(1)" });
    expect(mine.url).toBe("");
    const edited = update([mine], mine.id, { status: "interview", notes: "Call on Monday", company: "Acme Ltd" });
    expect(edited[0]).toMatchObject({ status: "interview", notes: "Call on Monday", company: "Acme Ltd" });
    expect(update(edited, mine.id, { status: "hired" as never })[0].status).toBe("interview");
  });

  it("suggests following up after a week with no news", () => {
    const now = Date.now();
    const old = newApplication({ company: "A", now: now - 8 * DAY });
    const recent = newApplication({ company: "B", now: now - 2 * DAY });
    expect(needsFollowUp(old, now)).toBe(true);
    expect(needsFollowUp(recent, now)).toBe(false);
    expect(needsFollowUp({ ...old, status: "rejected" }, now)).toBe(false);
    expect(counts([old, recent]).followUp).toBe(1);
  });

  it("exports a spreadsheet that can't run formulas", () => {
    const csv = toCsv([newApplication({ company: '=HYPERLINK("http://evil")', role: "Dev, senior", notes: "line1\nline2" })]);
    expect(csv.split("\r\n")[0]).toBe("Company,Role,Status,Applied,Last update,Link,Notes,Added by");
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain('"Dev, senior"');
  });

  it("recognises application pages and guesses the company from the address", () => {
    expect(looksLikeJobApplication("Apply for Junior Developer")).toBe(true);
    expect(looksLikeJobApplication("Checkout: pay now")).toBe(false);
    expect(companyFromUrl("https://careers.acme.com/apply")).toBe("Acme");
    expect(companyFromUrl("https://jobs.lever.co/x")).toBe("");
  });
});
