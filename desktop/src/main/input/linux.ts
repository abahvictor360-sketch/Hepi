// Linux (X11) input through xdotool. Wayland desktops need XWayland apps or aren't supported yet.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Button, InputDriver, ScrollDir } from "./types";

const run = promisify(execFile);
const BUTTON = { left: "1", middle: "2", right: "3" } as const;
const WHEEL = { up: "4", down: "5", left: "6", right: "7" } as const;
const MOD_KEY: Record<string, string> = { shift: "shift", ctrl: "ctrl", alt: "alt", super: "super" };

/** The primary screen in X pixels (left, top, width, height): screenshots show only that screen. */
export type Primary = () => { x: number; y: number; width: number; height: number } | null;

export class LinuxInput implements InputDriver {
  private size: [number, number] | null = null;

  /** primary: read fresh each time, so plugging in or moving a monitor doesn't send clicks to the wrong place. */
  constructor(private primary: Primary = () => null) {}

  /** The area that fractions of the screenshot map onto. */
  private async area(): Promise<{ x: number; y: number; width: number; height: number }> {
    const p = this.primary();
    if (p && p.width > 1 && p.height > 1) return p;
    const [width, height] = await this.geometry();
    return { x: 0, y: 0, width, height };
  }

  private async x(...args: string[]): Promise<string> {
    const { stdout } = await run("xdotool", args, { timeout: 15_000 });
    return stdout;
  }

  private async geometry(): Promise<[number, number]> {
    if (!this.size) {
      const [w, h] = (await this.x("getdisplaygeometry")).trim().split(/\s+/).map(Number);
      this.size = [w, h];
    }
    return this.size;
  }

  async check() {
    if (process.env.WAYLAND_DISPLAY && !process.env.DISPLAY) return "Hepi needs an X11 session (or XWayland) to control this Linux desktop.";
    try {
      await this.geometry();
      return null;
    } catch {
      return "Hepi needs the xdotool helper to use the mouse and keyboard. Install it (for example: sudo apt install xdotool), then restart Hepi.";
    }
  }

  async move(fx: number, fy: number) {
    const a = await this.area();
    // No --sync: it waits for movement, so it hangs when the pointer is already there.
    await this.x("mousemove", String(a.x + Math.round(fx * (a.width - 1))), String(a.y + Math.round(fy * (a.height - 1))));
    await new Promise((r) => setTimeout(r, 30));
  }

  private async withMods(mods: string[], fn: () => Promise<void>) {
    const keys = mods.map((m) => MOD_KEY[m]).filter(Boolean);
    if (keys.length) await this.x("keydown", ...keys);
    try {
      await fn();
    } finally {
      if (keys.length) await this.x("keyup", ...keys.reverse());
    }
  }

  async click(button: Button, count: number, mods: string[]) {
    await this.withMods(mods, () => this.x("click", "--repeat", String(count), "--delay", "80", BUTTON[button]).then(() => {}));
  }

  async down() {
    await this.x("mousedown", "1");
  }

  async up() {
    await this.x("mouseup", "1");
  }

  async scroll(dir: ScrollDir, amount: number, mods: string[]) {
    await this.withMods(mods, () => this.x("click", "--repeat", String(Math.max(1, Math.min(amount, 50))), "--delay", "30", WHEEL[dir]).then(() => {}));
  }

  async type(text: string) {
    // Type line by line so newlines become Return presses.
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) await this.x("type", "--delay", "12", "--", lines[i]);
      if (i < lines.length - 1) await this.x("key", "Return");
    }
  }

  async key(combo: string, repeat: number) {
    await this.x("key", "--repeat", String(Math.max(1, Math.min(repeat, 100))), "--delay", "40", "--", xKey(combo));
  }

  async keyDown(combo: string) {
    await this.x("keydown", "--", xKey(combo));
  }

  async keyUp(combo: string) {
    await this.x("keyup", "--", xKey(combo));
  }

  async cursor(): Promise<[number, number]> {
    const out = await this.x("getmouselocation", "--shell");
    const x = Number(/X=(\d+)/.exec(out)?.[1] ?? 0);
    const y = Number(/Y=(\d+)/.exec(out)?.[1] ?? 0);
    const a = await this.area();
    return [(x - a.x) / (a.width - 1), (y - a.y) / (a.height - 1)];
  }

  close() {}
}

/** Claude uses xdotool key names already; only fix a few common spellings. */
export function xKey(combo: string): string {
  return combo
    .split("+")
    .map((k) => {
      const l = k.toLowerCase();
      if (l === "cmd" || l === "win" || l === "meta" || l === "command") return "super";
      if (l === "control") return "ctrl";
      if (l === "enter") return "Return";
      if (l === "esc") return "Escape";
      if (l === "del") return "Delete";
      if (l === "pgup") return "Prior";
      if (l === "pgdn") return "Next";
      return k;
    })
    .join("+");
}
