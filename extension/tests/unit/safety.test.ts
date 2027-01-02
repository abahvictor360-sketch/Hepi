import { describe, expect, it } from "vitest";
import { checkAction, isImportantClick, isStepNavigation } from "../../src/shared/safety";
import type { SnapshotElement } from "../../src/shared/types";

const btn = (label: string, extra: Partial<SnapshotElement> = {}): SnapshotElement => ({ id: "e1", kind: "button", label, ...extra });

describe("step navigation", () => {
  it.each(["Next", "Continue", "Back", "Save and continue", "Next step", "Previous"])("treats %s as step navigation", (l) => {
    expect(isStepNavigation(l)).toBe(true);
  });
  it.each(["Submit application", "Apply now", "Pay £20", "Delete account", "Send"])("does not treat %s as navigation", (l) => {
    expect(isStepNavigation(l)).toBe(false);
  });
});

describe("important clicks", () => {
  it("flags submit-like and money words", () => {
    expect(isImportantClick(btn("Submit application"))).toBe(true);
    expect(isImportantClick(btn("Place order"))).toBe(true);
    expect(isImportantClick(btn("Next", { submitLike: true }))).toBe(false);
    expect(isImportantClick(btn("Go", { submitLike: true }))).toBe(true);
  });
});

describe("checkAction", () => {
  const host = "jobs.example.com";

  it("blocks everything but reading in watch mode", () => {
    expect(checkAction({ type: "fill", id: "e1", text: "x" }, { id: "e1", kind: "text", label: "Name" }, "watch", host).decision).toBe("block");
  });

  it("allows filling normal fields", () => {
    expect(checkAction({ type: "fill", id: "e1", text: "Ada" }, { id: "e1", kind: "text", label: "Name" }, "auto", host).decision).toBe("allow");
  });

  it("never fills sensitive fields, in any mode", () => {
    const el: SnapshotElement = { id: "e1", kind: "text", label: "Password", sensitive: true };
    expect(checkAction({ type: "fill", id: "e1", text: "x" }, el, "auto", host).decision).toBe("block");
  });

  it("asks before final submit even in auto mode", () => {
    const v = checkAction({ type: "click", id: "e1" }, btn("Submit application"), "auto", host);
    expect(v.decision).toBe("confirm");
    expect(v.decision === "confirm" && v.important).toBe(true);
  });

  it("lets Next through in confirm mode", () => {
    expect(checkAction({ type: "click", id: "e1" }, btn("Next"), "confirm", host).decision).toBe("allow");
  });

  it("asks before other button clicks in confirm mode but not in auto", () => {
    expect(checkAction({ type: "click", id: "e1" }, btn("Show details"), "confirm", host).decision).toBe("confirm");
    expect(checkAction({ type: "click", id: "e1" }, btn("Show details"), "auto", host).decision).toBe("allow");
  });

  it("asks before agreeing to terms", () => {
    const el: SnapshotElement = { id: "e1", kind: "checkbox", label: "I agree to the terms and conditions" };
    expect(checkAction({ type: "check", id: "e1", checked: true }, el, "auto", host).decision).toBe("confirm");
  });

  it("asks before leaving the site", () => {
    const el: SnapshotElement = { id: "e1", kind: "link", label: "Partner", href: "https://other.example.org/x" };
    expect(checkAction({ type: "click", id: "e1" }, el, "auto", host).decision).toBe("confirm");
  });

  it("blocks unknown elements and file pickers", () => {
    expect(checkAction({ type: "click", id: "e9" }, undefined, "auto", host).decision).toBe("block");
    expect(checkAction({ type: "click", id: "e1" }, { id: "e1", kind: "file", label: "CV" }, "auto", host).decision).toBe("block");
  });
});

describe("audit fixes: keys, step buttons, icon buttons, payment fields", () => {
  it("asks before Enter sends a form, a message or ticks a terms box", async () => {
    const { checkAction } = await import("../../src/shared/safety");
    const field = { id: "e1", kind: "text", label: "Your name", enterSubmits: true } as const;
    expect(checkAction({ type: "key", id: "e1", key: "Enter" }, field, "auto", "a.example")).toMatchObject({ decision: "confirm", important: true });
    const chat = { id: "e2", kind: "textarea", label: "Message" } as const;
    expect(checkAction({ type: "key", id: "e2", key: "Enter" }, chat, "auto", "a.example")).toMatchObject({ decision: "confirm", important: true });
    const terms = { id: "e3", kind: "checkbox", label: "I agree to the terms", checked: false } as const;
    expect(checkAction({ type: "key", id: "e3", key: "Space" }, terms, "auto", "a.example")).toMatchObject({ decision: "confirm", important: true });
  });

  it("doesn't wave through destructive buttons that start like step buttons", async () => {
    const { isImportantClick } = await import("../../src/shared/safety");
    for (const label of ["Close account", "Cancel subscription", "Start free trial", ""]) {
      expect(isImportantClick({ id: "b", kind: "button", label })).toBe(true);
    }
    for (const label of ["Next", "Continue →", "Back", "Cancel"]) expect(isImportantClick({ id: "b", kind: "button", label })).toBe(false);
  });

  it("labels icon buttons by their title and spots card fields labelled elsewhere", async () => {
    const { takeSnapshot } = await import("../../src/content/snapshot");
    document.body.innerHTML = `<div><span>Invoice #12</span><button title="Delete"><svg></svg></button></div>
      <div id="cl">Card number</div><input aria-labelledby="cl" name="num">
      <label for="exp">Expiry month</label><select id="exp" name="m"><option>01</option></select>`;
    const s = takeSnapshot();
    expect(s.elements.find((e) => e.kind === "button")?.label).toBe("Delete");
    expect(s.elements.find((e) => e.name === "num")?.sensitive).toBe(true);
  });

  it("never fills text CAPTCHAs", async () => {
    const { checkAction } = await import("../../src/shared/safety");
    const q = { id: "e9", kind: "text", label: "What is 3 + 4?", name: "captcha_answer" } as const;
    expect(checkAction({ type: "fill", id: "e9", text: "7" }, q, "auto", "a.example").decision).toBe("block");
  });
});
