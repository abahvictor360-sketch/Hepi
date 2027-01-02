// Runs one computer-toolset action (left_click, type, key, screenshot, zoom, …) on the real screen.
// Electron-free so it can be tested with a fake driver and fake screenshots.
import type { InputDriver } from "./input/types";
import { parseMods } from "./input/types";
import { readCoordinate, toFraction } from "./scale";

export interface ShotLike {
  data: string;
  width: number;
  height: number;
}

export interface ComputerDeps<S extends ShotLike = ShotLike> {
  input: InputDriver;
  capture(): Promise<S>;
  zoom(region: [number, number, number, number], shot: S): Promise<S>;
  /** The latest full screenshot: coordinates are in its pixel space. */
  lastShot(): S;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  /** Called before typing or keys: gives the keyboard back to the app if Hepi's own window has it. */
  beforeKeys?(): Promise<void>;
}

export type ActionOutput = { text: string } | { image: ShotLike; text?: string };

export class ActionError extends Error {}

const SETTLE_MS = 350; // let the screen react before the next look

/** Where an action lands (for safety checks and the approval preview), as fractions of the screen. */
export function actionPoint(member: string, input: Record<string, unknown>, shot: ShotLike): [number, number] | undefined {
  const c = readCoordinate(input.coordinate, shot.width, shot.height);
  if (c) return toFraction(c[0], c[1], shot.width, shot.height);
  if (member === "left_click_drag") {
    const s = readCoordinate(input.start_coordinate, shot.width, shot.height);
    if (s) return toFraction(s[0], s[1], shot.width, shot.height);
  }
  return undefined;
}

export async function runComputerAction<S extends ShotLike>(
  member: string,
  input: Record<string, unknown>,
  deps: ComputerDeps<S>,
  signal?: AbortSignal,
): Promise<ActionOutput> {
  const shot = deps.lastShot();
  const coord = (key = "coordinate", required = false): [number, number] | null => {
    if (input[key] === undefined || input[key] === null) {
      if (required) throw new ActionError(`${member} needs ${key} as [x, y].`);
      return null;
    }
    const c = readCoordinate(input[key], shot.width, shot.height);
    if (!c) throw new ActionError(`${key} ${JSON.stringify(input[key])} is outside the ${shot.width}x${shot.height} screenshot.`);
    return c;
  };
  const moveTo = async (c: [number, number] | null) => {
    if (c) await deps.input.move(...toFraction(c[0], c[1], shot.width, shot.height));
  };
  const mods = parseMods(input.text);
  const seconds = (max: number) => Math.min(Math.max(Number(input.duration) || 0, 0), max);

  switch (member) {
    case "screenshot":
      return { image: await deps.capture() };

    case "zoom": {
      const r = input.region;
      if (!Array.isArray(r) || r.length !== 4 || r.some((v) => !Number.isFinite(Number(v)))) throw new ActionError("zoom needs region as [x0, y0, x1, y1].");
      return { image: await deps.zoom(r.map(Number) as [number, number, number, number], shot) };
    }

    case "cursor_position": {
      const [fx, fy] = await deps.input.cursor();
      return { text: `X=${Math.round(fx * (shot.width - 1))}, Y=${Math.round(fy * (shot.height - 1))}` };
    }

    case "mouse_move":
      await moveTo(coord("coordinate", true));
      return { text: "OK" };

    case "left_click":
    case "right_click":
    case "middle_click":
    case "double_click":
    case "triple_click": {
      await moveTo(coord());
      const button = member === "right_click" ? "right" : member === "middle_click" ? "middle" : "left";
      const count = member === "double_click" ? 2 : member === "triple_click" ? 3 : 1;
      await deps.input.click(button, count, mods);
      await deps.sleep(SETTLE_MS, signal);
      return { text: "OK" };
    }

    case "left_click_drag": {
      const from = coord("start_coordinate", true)!;
      const to = coord("coordinate", true)!;
      await moveTo(from);
      await deps.input.down();
      try {
        // Move in a few steps so apps see a real drag.
        for (let i = 1; i <= 8; i++) {
          await moveTo([from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8]);
          await deps.sleep(25, signal);
        }
      } finally {
        await deps.input.up();
      }
      await deps.sleep(SETTLE_MS, signal);
      return { text: "OK" };
    }

    case "left_mouse_down":
      await deps.input.down();
      return { text: "OK" };

    case "left_mouse_up":
      await deps.input.up();
      await deps.sleep(SETTLE_MS, signal);
      return { text: "OK" };

    case "scroll": {
      const dir = String(input.scroll_direction);
      if (!["up", "down", "left", "right"].includes(dir)) throw new ActionError('scroll_direction must be "up", "down", "left" or "right".');
      await moveTo(coord());
      await deps.input.scroll(dir as "up", Number(input.scroll_amount) || 3, mods);
      await deps.sleep(SETTLE_MS, signal);
      return { text: "OK" };
    }

    case "type": {
      const text = String(input.text ?? "");
      if (!text) throw new ActionError("type needs text.");
      await deps.beforeKeys?.();
      // In pieces, so Stop takes effect part-way through a long text.
      for (let i = 0; i < text.length; i += 40) {
        if (signal?.aborted) throw new ActionError("Stopped.");
        await deps.input.type(text.slice(i, i + 40));
      }
      await deps.sleep(150, signal);
      return { text: "OK" };
    }

    case "key": {
      const combo = String(input.text ?? "").trim();
      if (!combo) throw new ActionError("key needs text, such as \"Return\" or \"ctrl+s\".");
      await deps.beforeKeys?.();
      await deps.input.key(combo, Math.min(Math.max(Number(input.repeat) || 1, 1), 50));
      await deps.sleep(SETTLE_MS, signal);
      return { text: "OK" };
    }

    case "hold_key": {
      const combo = String(input.text ?? "").trim();
      if (!combo) throw new ActionError("hold_key needs text.");
      await deps.beforeKeys?.();
      await deps.input.keyDown(combo);
      try {
        await deps.sleep(seconds(10) * 1000, signal); // capped: a stuck key is worse than a short hold
      } finally {
        await deps.input.keyUp(combo);
      }
      return { text: "OK" };
    }

    case "wait":
      await deps.sleep(seconds(30) * 1000, signal);
      return { text: "OK" };

    default:
      throw new ActionError(`Hepi doesn't support "${member}".`);
  }
}
