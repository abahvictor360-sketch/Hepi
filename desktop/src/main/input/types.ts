// The mouse and keyboard, behind one small interface per operating system.
// Positions are fractions of the primary screen (0..1), so screenshot scaling and
// display scaling (125%, Retina…) are handled in one place: the driver.

export type Button = "left" | "right" | "middle";
export type ScrollDir = "up" | "down" | "left" | "right";

export interface InputDriver {
  /** null when ready; otherwise a plain-language reason it can't work (e.g. a missing helper). */
  check(): Promise<string | null>;
  move(fx: number, fy: number): Promise<void>;
  click(button: Button, count: number, mods: string[]): Promise<void>;
  down(): Promise<void>;
  up(): Promise<void>;
  scroll(dir: ScrollDir, amount: number, mods: string[]): Promise<void>;
  type(text: string): Promise<void>;
  /** An xdotool-style combo such as "ctrl+s", "Return" or "alt+Tab". */
  key(combo: string, repeat: number): Promise<void>;
  keyDown(combo: string): Promise<void>;
  keyUp(combo: string): Promise<void>;
  /** Current pointer position as fractions of the screen. */
  cursor(): Promise<[number, number]>;
  close(): void;
}

/** Split "ctrl+shift" style modifier text into names; empty for none. */
export function parseMods(text: unknown): string[] {
  if (typeof text !== "string" || !text.trim()) return [];
  return text
    .toLowerCase()
    .split("+")
    .map((m) => m.trim())
    .map((m) => (m === "control" ? "ctrl" : m === "cmd" || m === "meta" || m === "win" ? "super" : m))
    .filter((m) => ["shift", "ctrl", "alt", "super"].includes(m));
}
