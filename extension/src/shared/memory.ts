// Task memory: when a task succeeds, Hepi keeps the steps it took (which field, which button, what
// went in) for that site and request. Asked again, it repeats them without the AI, so a repeat costs
// nothing and works offline. Each step goes through the same safety checks and approvals as before,
// and the AI takes over as soon as a step doesn't match the page.
//
// Recipes stay in this browser. Values that come from the profile are kept as a reference
// ("profile.email"), so they follow profile changes; long AI-written text is never replayed (the AI
// writes it fresh for each page); sensitive fields are never recorded.
import type { PageSnapshot, Profile, SnapshotElement } from "./types";

export const RECORDABLE = ["fill_field", "select_option", "set_checked", "click", "press_key", "go_to_url", "go_back", "attach_document"] as const;
export type RecordableTool = (typeof RECORDABLE)[number];

/** How to find an element again on a later visit: what it is and what it's called, never its position. */
export interface Target {
  kind: SnapshotElement["kind"];
  label: string;
  name?: string;
  placeholder?: string;
  group?: string;
  href?: string;
}

export interface RecipeStep {
  tool: RecordableTool;
  target?: Target;
  /** The tool's input without element_id. */
  input: Record<string, unknown>;
  /** The text comes from this profile field, read fresh on replay. */
  profileKey?: string;
  /** Long AI-written text: replay stops here and the AI writes it for the page in front. */
  aiText?: boolean;
  /** Human words for the step list. */
  title: string;
}

export interface Recipe {
  id: string;
  host: string;
  goal: string;
  goalKey: string;
  steps: RecipeStep[];
  summary: string;
  createdAt: number;
  lastUsed: number;
  uses: number;
  /** What the first run cost, so the person can see what repeats save. */
  costUsd: number;
}

export const MAX_RECIPES = 100;
const LONG_TEXT = 400;

const STOP = new Set("a an the this that these those my me i please for to of on in at and or with from it its is are be can you your hepi here page site form".split(" "));

/** The request's meaning in a comparable form: lower case, no punctuation or filler words, sorted. */
export function goalKey(goal: string): string {
  const words = goal
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w));
  return [...new Set(words)].sort().join(" ");
}

function similarity(a: string, b: string): number {
  const x = new Set(a.split(" ").filter(Boolean));
  const y = new Set(b.split(" ").filter(Boolean));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/** The saved recipe for this site and request, if there is a close enough one. */
export function findRecipe(recipes: Recipe[], host: string, goal: string): Recipe | null {
  const key = goalKey(goal);
  if (!key) return null;
  let best: Recipe | null = null;
  let bestScore = 0;
  for (const r of recipes) {
    if (r.host !== host) continue;
    const s = r.goalKey === key ? 1 : similarity(r.goalKey, key);
    if (s > bestScore) {
      best = r;
      bestScore = s;
    }
  }
  return bestScore >= 0.85 ? best : null;
}

const norm = (s = "") => s.toLowerCase().replace(/\s+/g, " ").replace(/[*:]+$/, "").trim();

function hrefKey(h?: string): string {
  if (!h) return "";
  try {
    const u = new URL(h);
    return u.host + u.pathname.replace(/\/$/, "");
  } catch {
    return h;
  }
}

export function targetOf(el: SnapshotElement): Target {
  const t: Target = { kind: el.kind, label: el.label.slice(0, 200) };
  if (el.name) t.name = el.name;
  if (el.placeholder) t.placeholder = el.placeholder;
  if (el.group) t.group = el.group;
  if (el.href) t.href = hrefKey(el.href);
  return t;
}

/**
 * The element on this page that is the same thing as the target, or null if there isn't exactly one
 * clear match (then the AI decides instead of guessing).
 */
export function matchElement(snap: PageSnapshot, t: Target): SnapshotElement | null {
  let best: SnapshotElement | null = null;
  let bestScore = 0;
  let tie = false;
  for (const el of snap.elements) {
    if (el.kind !== t.kind || el.disabled || el.sensitive) continue;
    let s = 0;
    if (t.label && norm(el.label) === norm(t.label)) s += 4;
    if (t.name && el.name === t.name) s += 3;
    if (t.placeholder && el.placeholder === t.placeholder) s += 1;
    if (t.group && el.group === t.group) s += 1;
    if (t.href && hrefKey(el.href) === t.href) s += 3;
    if (s > bestScore) {
      best = el;
      bestScore = s;
      tie = false;
    } else if (s === bestScore && s > 0) {
      tie = true;
    }
  }
  // A label or a form name must match; a placeholder alone isn't enough.
  if (!best || bestScore < 3 || tie) return null;
  return best;
}

const PROFILE_KEYS: (keyof Profile)[] = ["fullName", "email", "phone", "address", "city", "country", "nationality", "dateOfBirth"];

/** Turns a step that worked into a recipe step, or null if it shouldn't be remembered. */
export function recordStep(tool: string, input: Record<string, unknown>, el: SnapshotElement | undefined, profile: Profile, title: string): RecipeStep | null {
  if (!(RECORDABLE as readonly string[]).includes(tool)) return null;
  const rest: Record<string, unknown> = { ...input };
  delete rest.element_id;
  const step: RecipeStep = { tool: tool as RecordableTool, input: rest, title: title.slice(0, 120) };
  if ("element_id" in input) {
    if (!el || el.sensitive) return null;
    step.target = targetOf(el);
  }
  if (tool === "fill_field") {
    const text = String(input.text ?? "");
    const key = PROFILE_KEYS.find((k) => {
      const v = (profile as unknown as Record<string, unknown>)[k];
      return typeof v === "string" && v.trim() && v.trim() === text.trim();
    });
    if (key) {
      step.profileKey = key;
      step.input.text = "";
    } else if (text.length > LONG_TEXT || input.ai_written) {
      step.aiText = true;
      step.input.text = "";
    }
  }
  return step;
}

/** The input to replay a step with on this page: fresh element id and fresh profile values. */
export function replayInput(step: RecipeStep, el: SnapshotElement | null, profile: Profile): Record<string, unknown> {
  const input: Record<string, unknown> = { ...step.input };
  if (el) input.element_id = el.id;
  if (step.profileKey) input.text = String((profile as unknown as Record<string, unknown>)[step.profileKey] ?? "");
  return input;
}

/** Adds or replaces the recipe for the same site and request, newest first, within the limit. */
export function saveRecipe(list: Recipe[], r: Recipe): Recipe[] {
  return [r, ...list.filter((x) => !(x.host === r.host && x.goalKey === r.goalKey))].slice(0, MAX_RECIPES);
}

/** Only worth remembering if it did something and isn't one-off reading or research. */
export function worthKeeping(steps: RecipeStep[]): boolean {
  return steps.some((s) => s.tool !== "go_back");
}
