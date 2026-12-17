import { describe, expect, it } from "vitest";
import { formatForInput, performAction, toIsoDate, toIsoTime } from "../../src/content/actions";
import { takeSnapshot } from "../../src/content/snapshot";
import { snapshotToText } from "../../src/shared/format";
import { MAX_NOTES_PER_HOST, checkNote, notesText, siteKey, withNote } from "../../src/shared/notes";

describe("dates and times", () => {
  it("reads common written dates", () => {
    expect(toIsoDate("1995-03-07")).toBe("1995-03-07");
    expect(toIsoDate("7 March 1995")).toBe("1995-03-07");
    expect(toIsoDate("March 7th, 1995")).toBe("1995-03-07");
    expect(toIsoDate("25/12/2001")).toBe("2001-12-25");
    expect(toIsoDate("12/25/2001")).toBe("2001-12-25");
  });
  it("refuses unclear or impossible dates", () => {
    expect(toIsoDate("03/04/1995")).toBeNull(); // 3 April or March 4?
    expect(toIsoDate("31 February 2020")).toBeNull();
    expect(toIsoDate("soon")).toBeNull();
  });
  it("reads times", () => {
    expect(toIsoTime("2:30 pm")).toBe("14:30");
    expect(toIsoTime("9am")).toBe("09:00");
    expect(toIsoTime("12 am")).toBe("00:00");
    expect(toIsoTime("14:05")).toBe("14:05");
    expect(toIsoTime("25:00")).toBeNull();
  });
  it("formats for each input type", () => {
    expect(formatForInput("month", "March 2024")).toEqual({ value: "2024-03" });
    expect(formatForInput("datetime-local", "2024-03-07 2pm")).toEqual({ value: "2024-03-07T14:00" });
    expect("error" in formatForInput("date", "03/04/1995")).toBe(true);
  });
  it("fills a native date field and marks it in the snapshot", async () => {
    document.body.innerHTML = `<label for="d">Date of birth</label><input id="d" type="date">`;
    const s = takeSnapshot();
    expect(snapshotToText(s)).toContain("(date)");
    const r = await performAction({ type: "fill", id: s.elements[0].id, text: "7 March 1995" });
    expect(r.ok).toBe(true);
    expect((document.getElementById("d") as HTMLInputElement).value).toBe("1995-03-07");
  });
});

describe("custom dropdowns", () => {
  const COUNTRIES = ["Ghana", "Kenya", "Nigeria", "United Kingdom", "United States"];

  it("types into a searchable dropdown and clicks the matching choice", async () => {
    document.body.innerHTML = `
      <label for="c">Country</label>
      <input id="c" role="combobox" aria-controls="lb" aria-autocomplete="list">
      <ul id="lb" role="listbox"></ul>`;
    const input = document.getElementById("c") as HTMLInputElement;
    const lb = document.getElementById("lb")!;
    let chosen = "";
    input.addEventListener("input", () => {
      // Like React-Select: show matches a moment after typing.
      setTimeout(() => {
        lb.innerHTML = COUNTRIES.filter((c) => c.toLowerCase().includes(input.value.toLowerCase()))
          .map((c) => `<li role="option">${c}</li>`)
          .join("");
        lb.querySelectorAll("li").forEach((li) =>
          li.addEventListener("mousedown", () => {
            chosen = li.textContent!;
            input.value = chosen;
            lb.innerHTML = "";
          }),
        );
      }, 50);
    });
    const s = takeSnapshot();
    const field = s.elements.find((e) => e.label === "Country")!;
    expect(field.hint).toMatch(/searchable dropdown/);
    const r = await performAction({ type: "select", id: field.id, option: "Nigeria" });
    expect(r).toMatchObject({ ok: true });
    expect(chosen).toBe("Nigeria");
    expect(input.value).toBe("Nigeria");
  });

  it("opens a button-style dropdown and picks an option", async () => {
    document.body.innerHTML = `
      <span id="lbl">Years of experience</span>
      <div id="btn" role="combobox" aria-labelledby="lbl" aria-controls="opts" tabindex="0">Select…</div>
      <div id="opts" role="listbox"></div>`;
    const btn = document.getElementById("btn")!;
    const opts = document.getElementById("opts")!;
    btn.addEventListener("click", () => {
      opts.innerHTML = ["Less than 1 year", "1 to 3 years", "More than 3 years"].map((t) => `<div role="option">${t}</div>`).join("");
      opts.querySelectorAll("div").forEach((o) => o.addEventListener("click", () => (btn.textContent = o.textContent)));
    });
    const s = takeSnapshot();
    const field = s.elements.find((e) => e.label === "Years of experience")!;
    const r = await performAction({ type: "select", id: field.id, option: "1 to 3 years" });
    expect(r.ok).toBe(true);
    expect(btn.textContent).toBe("1 to 3 years");
  });

  it("lists the choices when none match", async () => {
    document.body.innerHTML = `
      <label for="c">Country</label><input id="c" role="combobox" aria-controls="lb">
      <ul id="lb" role="listbox"><li role="option">Ghana</li><li role="option">Kenya</li></ul>`;
    const s = takeSnapshot();
    const r = await performAction({ type: "select", id: s.elements.find((e) => e.label === "Country")!.id, option: "Peru" });
    expect(r.ok).toBe(false);
    expect(r.message).toContain("Ghana, Kenya");
  });
});

describe("site notes", () => {
  const profile = { fullName: "Ada Obi", email: "ada@example.com", phone: "+234 801 234 5678" };
  it("accepts tips about the site", () => {
    expect(checkNote("  Country is a searchable dropdown:   type the name. ", profile)).toEqual({
      text: "Country is a searchable dropdown: type the name.",
    });
  });
  it("rejects personal details", () => {
    expect("error" in checkNote("Use ada@example.com to log in", profile)).toBe(true);
    expect("error" in checkNote("Ada Obi already applied here", profile)).toBe(true);
    expect("error" in checkNote("Phone is 0801 234 5678", profile)).toBe(true);
    expect("error" in checkNote("x".repeat(201), profile)).toBe(true);
  });
  it("dedups, caps per site and prints for the right site", () => {
    expect(siteKey("https://www.Jobs.example.com/apply")).toBe("jobs.example.com");
    let notes = withNote([], "jobs.example.com", "Tip A");
    notes = withNote(notes, "www.jobs.example.com", "tip a");
    expect(notes).toHaveLength(1);
    for (let i = 0; i < 12; i++) notes = withNote(notes, "jobs.example.com", `Tip ${i}`);
    notes = withNote(notes, "other.example.com", "Other tip");
    expect(notes.filter((n) => n.host === "jobs.example.com")).toHaveLength(MAX_NOTES_PER_HOST);
    const text = notesText(notes, "https://jobs.example.com/x");
    expect(text).toContain('<site_notes site="jobs.example.com">');
    expect(text).toContain("- Tip 11");
    expect(text).not.toContain("Other tip");
    expect(notesText(notes, "https://nothing.example.com")).toBe("");
  });
});
