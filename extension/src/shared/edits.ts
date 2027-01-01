// Corrections to existing text: each edit replaces one exact passage. Pure functions, used by the page and tests.
import type { TextEdit } from "./types";

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A pattern for `find` that tolerates different spacing and line breaks. */
export function findPattern(find: string, looseGaps = false): RegExp {
  const parts = find.trim().split(/\s+/).map(escapeRe);
  return new RegExp(parts.join(looseGaps ? "\\s*" : "\\s+"), "g");
}

export interface Located {
  start: number;
  end: number;
}

/** Where is `find` in `text`? It must appear exactly once, or Hepi can't be sure which one to change. */
export function locate(text: string, find: string, looseGaps = false): Located | { error: string } {
  if (!find.trim()) return { error: "An edit has no text to find." };
  let hits = [...text.matchAll(findPattern(find, false))];
  if (!hits.length && looseGaps) hits = [...text.matchAll(findPattern(find, true))];
  if (!hits.length) return { error: `Couldn't find "${short(find)}" in the text. Copy the words exactly as they are (use read_text).` };
  if (hits.length > 1) return { error: `"${short(find)}" appears ${hits.length} times. Include a few more words around it so it is unique.` };
  const m = hits[0];
  return { start: m.index!, end: m.index! + m[0].length };
}

/** Apply edits to plain text, in order. Stops at the first problem and says which edit failed. */
export function applyEdits(text: string, edits: TextEdit[]): { text: string } | { error: string } {
  let out = text;
  for (const [i, e] of edits.entries()) {
    const at = locate(out, e.find);
    if ("error" in at) return { error: edits.length > 1 ? `Edit ${i + 1}: ${at.error}` : at.error };
    out = out.slice(0, at.start) + e.replace + out.slice(at.end);
  }
  return { text: out };
}

function short(s: string) {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 60 ? t.slice(0, 59) + "…" : t;
}

/** Clean up edits from the AI: drop no-ops and empty finds. */
export function cleanEdits(raw: unknown): TextEdit[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((e) => ({
      find: String((e as TextEdit)?.find ?? ""),
      replace: String((e as TextEdit)?.replace ?? ""),
      reason: (e as TextEdit)?.reason ? String((e as TextEdit).reason).slice(0, 140) : undefined,
    }))
    .filter((e) => e.find.trim() && e.find !== e.replace)
    .slice(0, 50);
}
