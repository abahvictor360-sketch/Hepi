import { describe, expect, it } from "vitest";
import { findRecipe, goalKey, matchElement, recordStep, replayInput, saveRecipe, type Recipe } from "../../src/shared/memory";
import type { PageSnapshot, Profile, SnapshotElement } from "../../src/shared/types";

const profile = { fullName: "Ada Obi", email: "ada@example.com", phone: "", address: "", city: "", country: "Nigeria", nationality: "", dateOfBirth: "", links: "", cvText: "", tone: "formal", answerLength: "short", extraNotes: "" } as Profile;
const el = (id: string, kind: SnapshotElement["kind"], label: string, extra: Partial<SnapshotElement> = {}): SnapshotElement => ({ id, kind, label, ...extra });
const snap = (elements: SnapshotElement[]): PageSnapshot => ({ url: "https://jobs.example.com/apply", title: "Apply", text: "", headings: [], elements, errors: [], blockers: [] }) as unknown as PageSnapshot;
const recipe = (goal: string, host = "jobs.example.com"): Recipe => ({ id: goal, host, goal, goalKey: goalKey(goal), steps: [], summary: "", createdAt: 0, lastUsed: 0, uses: 0, costUsd: 0 });

describe("task memory", () => {
  it("finds the same request on the same site, worded a little differently", () => {
    const list = [recipe("Fill in this job application form")];
    expect(findRecipe(list, "jobs.example.com", "fill in the job application form please")).not.toBeNull();
    expect(findRecipe(list, "other.example.com", "Fill in this job application form")).toBeNull();
    expect(findRecipe(list, "jobs.example.com", "Cancel my subscription")).toBeNull();
  });

  it("keeps profile details as references and never replays long AI text", () => {
    const email = el("e1", "text", "Email");
    const s1 = recordStep("fill_field", { element_id: "e1", text: "ada@example.com" }, email, profile, "Email")!;
    expect(s1.profileKey).toBe("email");
    expect(s1.input.text).toBe("");
    const newer = { ...profile, email: "ada@new.example" };
    expect(replayInput(s1, el("e7", "text", "Email"), newer)).toMatchObject({ element_id: "e7", text: "ada@new.example" });

    const why = recordStep("fill_field", { element_id: "e2", text: "x".repeat(500) }, el("e2", "textarea", "Why us?"), profile, "Why")!;
    expect(why.aiText).toBe(true);
    expect(why.input.text).toBe("");
    expect(recordStep("fill_field", { element_id: "e3", text: "hunter2" }, el("e3", "text", "Password", { sensitive: true }), profile, "p")).toBeNull();
    expect(recordStep("read_text", {}, undefined, profile, "r")).toBeNull();
  });

  it("finds an element again by what it is called, and refuses to guess between two", () => {
    const t = { kind: "button" as const, label: "Next" };
    expect(matchElement(snap([el("e4", "button", "Back"), el("e9", "button", "Next")]), t)?.id).toBe("e9");
    expect(matchElement(snap([el("e4", "button", "Next"), el("e9", "button", "Next")]), t)).toBeNull();
    expect(matchElement(snap([el("e4", "link", "Next")]), t)).toBeNull();
  });

  it("replaces the old recipe for the same request", () => {
    const a = recipe("apply for the job");
    const b = { ...recipe("apply for this job"), id: "new" };
    const list = saveRecipe(saveRecipe([], a), b);
    expect(list.map((r) => r.id)).toEqual(["new"]);
  });
});
