// Safety rules for desktop control, enforced in code before any action runs.
// The AI can't see these rules bend: a blocked action returns an error to it instead.
import type { ControlMode } from "../shared/types";

export type Verdict = { decision: "allow" } | { decision: "confirm"; reason: string } | { decision: "block"; reason: string };

/** Members of the computer toolset that only look, never change anything. */
export const LOOK_ONLY = new Set(["screenshot", "zoom", "cursor_position", "wait"]);

const CLICKS = new Set(["left_click", "right_click", "middle_click", "double_click", "triple_click", "left_click_drag", "left_mouse_down", "left_mouse_up"]);

/** Keys that close, lock, delete or quit: always asked about, even in Auto. */
const RISKY_KEYS = [
  /^(alt\+f4|ctrl\+w|ctrl\+q|ctrl\+shift\+w|super\+l|cmd\+q|cmd\+w|super\+q)$/,
  /^(shift\+)?(delete|del)$/,
  /(^|\+)(ctrl|cmd|super)\+(alt|option)\+(delete|del|esc|escape)$/,
  /^ctrl\+shift\+(esc|escape)$/,
];

export function normaliseKey(combo: string): string {
  return combo
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/control/g, "ctrl")
    .replace(/command|meta|win(dows)?/g, "super");
}

export function isRiskyKey(combo: string): boolean {
  const k = normaliseKey(combo);
  return RISKY_KEYS.some((r) => r.test(k));
}

/** 13–19 digits (spaces or dashes allowed) that pass the Luhn check: looks like a card number. */
export function looksLikeCardNumber(text: string): boolean {
  for (const m of text.matchAll(/(?:\d[ -]?){12,18}\d/g)) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

export interface CheckContext {
  mode: ControlMode;
  /** The user pressed "Approve all" earlier in this task. */
  approvedAll: boolean;
  /** Where the action lands, as fractions of the screen, if it has a position. */
  point?: [number, number];
  /** Hepi's own window, as fractions of the screen. Actions there are refused. */
  ownWindow?: { x0: number; y0: number; x1: number; y1: number };
  /** Where a drag ends, as fractions of the screen. */
  end?: [number, number];
}

export function checkComputerAction(member: string, input: Record<string, unknown>, ctx: CheckContext): Verdict {
  if (LOOK_ONLY.has(member)) return { decision: "allow" };
  if (ctx.mode === "watch") return { decision: "block", reason: "Hepi is in Watch mode, so it can only look at the screen, not use the mouse or keyboard." };

  const w = ctx.ownWindow;
  const inside = (p?: [number, number]) => Boolean(w && p && p[0] >= w.x0 && p[0] <= w.x1 && p[1] >= w.y0 && p[1] <= w.y1);
  if (inside(ctx.point) || inside(ctx.end)) {
    return { decision: "block", reason: "That spot is the Hepi panel itself. Act on the app behind it, or scroll or move the window first." };
  }
  // Moving the pointer changes nothing by itself (hover menus aside), so it needs no approval.
  if (member === "mouse_move") return { decision: "allow" };

  if (member === "type") {
    const text = String(input.text ?? "");
    if (looksLikeCardNumber(text)) return { decision: "block", reason: "Hepi never types card numbers. Ask the user to type payment details themselves." };
    if (ctx.mode === "confirm" && !ctx.approvedAll) return { decision: "confirm", reason: "type" };
    return { decision: "allow" };
  }

  if (member === "key" || member === "hold_key") {
    const combo = String(input.text ?? "");
    if (isRiskyKey(combo)) return { decision: "confirm", reason: "risky-key" };
    if (ctx.mode === "confirm" && !ctx.approvedAll) return { decision: "confirm", reason: "key" };
    return { decision: "allow" };
  }

  if (member === "scroll") return { decision: "allow" };

  if (CLICKS.has(member)) {
    if (ctx.mode === "confirm" && !ctx.approvedAll) return { decision: "confirm", reason: "click" };
    return { decision: "allow" };
  }

  return { decision: "block", reason: `Hepi doesn't support "${member}".` };
}

/** Plain-language description of an action, for the approval card and the step list. */
export function describeAction(member: string, input: Record<string, unknown>): string {
  const mods = typeof input.text === "string" && input.text && member !== "type" && member !== "key" && member !== "hold_key" ? ` holding ${input.text}` : "";
  switch (member) {
    case "left_click":
      return `Click here${mods}`;
    case "right_click":
      return `Right-click here${mods}`;
    case "middle_click":
      return `Middle-click here${mods}`;
    case "double_click":
      return `Double-click here${mods}`;
    case "triple_click":
      return `Triple-click here${mods}`;
    case "left_click_drag":
      return "Drag from one spot to another";
    case "left_mouse_down":
      return "Press and hold the mouse button";
    case "left_mouse_up":
      return "Release the mouse button";
    case "type": {
      const t = String(input.text ?? "");
      // The whole text, with line breaks shown, so nothing hides past the end of the card.
      return `Type “${t.length > 600 ? t.slice(0, 597) + "…" : t}”`.replace(/\r?\n/g, " ⏎ ");
    }
    case "key":
      return `Press ${String(input.text ?? "")}${Number(input.repeat) > 1 ? ` ×${input.repeat}` : ""}`;
    case "hold_key":
      return `Hold ${String(input.text ?? "")} for ${input.duration}s`;
    case "scroll":
      return `Scroll ${input.scroll_direction}`;
    case "mouse_move":
      return "Move the mouse";
    case "screenshot":
      return "Look at the screen";
    case "zoom":
      return "Look closer";
    case "wait":
      return `Wait ${input.duration}s`;
    default:
      return member;
  }
}
