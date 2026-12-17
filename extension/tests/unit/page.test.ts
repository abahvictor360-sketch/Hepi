import { beforeEach, describe, expect, it } from "vitest";
import { chooseOption, performAction } from "../../src/content/actions";
import { takeSnapshot } from "../../src/content/snapshot";
import { snapshotToText } from "../../src/shared/format";

function byLabel(label: string) {
  const s = takeSnapshot();
  const el = s.elements.find((e) => e.label === label);
  if (!el) throw new Error(`no element "${label}" in ${s.elements.map((e) => e.label).join(", ")}`);
  return el;
}

beforeEach(() => {
  document.body.innerHTML = `
    <main>
      <h1>Job application</h1>
      <form>
        <label for="n">Full name</label><input id="n" name="name" required>
        <label>Email <input type="email" name="email"></label>
        <div><span>Phone number</span><input type="tel" name="phone"></div>
        <label for="pw">Password</label><input id="pw" type="password" value="secret">
        <label for="cc">Card number</label><input id="cc" name="cardnumber" value="4111">
        <label for="exp">Years of experience</label>
        <select id="exp"><option value="">Choose…</option><option value="0-1">Less than 1 year</option><option value="2-5">2 to 5 years</option></select>
        <fieldset><legend>Can you relocate?</legend>
          <label><input type="radio" name="reloc" value="yes"> Yes</label>
          <label><input type="radio" name="reloc" value="no"> No</label>
        </fieldset>
        <label for="why">Why do you want this job?</label><textarea id="why" maxlength="20"></textarea>
        <label><input type="checkbox" name="terms"> I agree to the terms</label>
        <input type="hidden" name="token" value="abc">
        <input type="file" aria-label="Upload CV">
        <div role="alert">Please enter your name</div>
        <button type="submit">Next</button>
      </form>
    </main>`;
});

describe("snapshot", () => {
  it("finds labelled fields and skips hidden inputs", () => {
    const s = takeSnapshot();
    const labels = s.elements.map((e) => e.label);
    expect(labels).toContain("Full name");
    expect(labels).toContain("Email");
    expect(labels).toContain("Phone number");
    expect(labels).toContain("Upload CV");
    expect(s.elements.some((e) => e.name === "token")).toBe(false);
    expect(s.headings).toContain("Job application");
    expect(s.errors).toContain("Please enter your name");
  });

  it("marks password and card fields as sensitive and hides their values", () => {
    const pw = byLabel("Password");
    const cc = byLabel("Card number");
    expect(pw.sensitive).toBe(true);
    expect(cc.sensitive).toBe(true);
    expect(pw.value).toBe("[hidden]");
    expect(cc.value).toBe("[hidden]");
    const text = snapshotToText(takeSnapshot());
    expect(text).not.toContain("secret");
    expect(text).not.toContain("4111");
    expect(takeSnapshot().blockers).toEqual(expect.arrayContaining(["login", "payment"]));
  });

  it("describes selects, radio groups and limits", () => {
    expect(byLabel("Years of experience").options).toEqual(["Choose…", "Less than 1 year", "2 to 5 years"]);
    const yes = byLabel("Yes");
    expect(yes.kind).toBe("radio");
    expect(yes.group).toBe("Can you relocate?");
    expect(byLabel("Why do you want this job?").maxLength).toBe(20);
    expect(byLabel("Next").submitLike).toBe(true);
  });

  it("keeps the same ids between snapshots", () => {
    expect(byLabel("Full name").id).toBe(byLabel("Full name").id);
  });
});

describe("actions", () => {
  it("fills text and fires input/change events", async () => {
    const el = byLabel("Full name");
    const input = document.getElementById("n") as HTMLInputElement;
    const events: string[] = [];
    input.addEventListener("input", () => events.push("input"));
    input.addEventListener("change", () => events.push("change"));
    const r = await performAction({ type: "fill", id: el.id, text: "Ada Obi" });
    expect(r.ok).toBe(true);
    expect(input.value).toBe("Ada Obi");
    expect(events).toEqual(["input", "change"]);
  });

  it("respects maxlength", async () => {
    const r = await performAction({ type: "fill", id: byLabel("Why do you want this job?").id, text: "Because I love building things that help people" });
    expect(r.ok).toBe(true);
    expect(r.message).toContain("cut");
    expect((document.getElementById("why") as HTMLTextAreaElement).value).toHaveLength(20);
  });

  it("selects options by fuzzy text", async () => {
    const r = await performAction({ type: "select", id: byLabel("Years of experience").id, option: "2 to 5" });
    expect(r.ok).toBe(true);
    expect((document.getElementById("exp") as HTMLSelectElement).value).toBe("2-5");
    const bad = await performAction({ type: "select", id: byLabel("Years of experience").id, option: "ten years" });
    expect(bad.ok).toBe(false);
  });

  it("checks radios and checkboxes", async () => {
    expect((await performAction({ type: "check", id: byLabel("No").id, checked: true })).ok).toBe(true);
    expect((document.querySelector('input[value="no"]') as HTMLInputElement).checked).toBe(true);
    expect((await performAction({ type: "check", id: byLabel("I agree to the terms").id, checked: true })).ok).toBe(true);
  });

  it("clicks buttons", async () => {
    let clicked = false;
    (document.getElementById("n") as HTMLInputElement).value = "Ada"; // required field
    document.querySelector("form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      clicked = true;
    });
    const r = await performAction({ type: "click", id: byLabel("Next").id });
    expect(r.ok).toBe(true);
    expect(clicked).toBe(true);
  });

  it("reports missing elements", async () => {
    expect((await performAction({ type: "click", id: "e99999" })).ok).toBe(false);
  });
});

describe("chooseOption", () => {
  const opts = [
    { text: "Nigeria", value: "NG" },
    { text: "Niger", value: "NE" },
    { text: "United Kingdom", value: "GB" },
  ];
  it("prefers exact matches over partial ones", () => {
    expect(chooseOption(opts, "Niger")).toBe(1);
    expect(chooseOption(opts, "nigeria")).toBe(0);
    expect(chooseOption(opts, "GB")).toBe(2);
    expect(chooseOption(opts, "United")).toBe(2);
    expect(chooseOption(opts, "France")).toBe(-1);
  });
});
