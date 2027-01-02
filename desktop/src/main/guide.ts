// "Guide me" for the whole screen: when the screen changes, look and suggest what to do next.
import type Anthropic from "@anthropic-ai/sdk";
import type { GuideView } from "../shared/types";
import { GUIDE_OFF } from "../shared/types";
import { GUIDE_PROMPT, GUIDE_SCHEMA, costOf, friendlyError, supportsFallbacks } from "./ai";
import type { ShotLike } from "./computer";
import type { Settings } from "./store";

const TICK_MS = 3000;
const MIN_CHANGE = 0.02; // share of the screen that must change before Hepi looks again
const MAX_UNATTENDED = 20;

export interface GuideDeps {
  settings(): Settings;
  client(s: Settings): Anthropic;
  capture(): Promise<ShotLike>;
  fingerprint(): Promise<Uint8Array>;
  difference(a: Uint8Array | null, b: Uint8Array): number;
  log(kind: string, text: string): void;
  onChange(v: GuideView): void;
  /** True while a task is running: Guide waits so the two don't talk over each other. */
  busy(): boolean;
  /** Hepi Pro: a message when Guide me is kept for Pro, else null. */
  locked?(): Promise<string | null>;
}

export class ScreenGuide {
  view: GuideView = GUIDE_OFF;
  private timer: ReturnType<typeof setInterval> | null = null;
  private last: Uint8Array | null = null;
  private lastRun = 0;
  private unattended = 0;
  private running = false;
  private abort: AbortController | null = null;

  constructor(private deps: GuideDeps) {}

  setOn(on: boolean) {
    if (on === this.view.on && on) return this.touch();
    if (!on) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.abort?.abort();
      this.view = GUIDE_OFF;
      this.last = null;
      return this.emit();
    }
    this.view = { ...GUIDE_OFF, on: true, status: "thinking" };
    this.unattended = 0;
    this.emit();
    this.timer = setInterval(() => void this.tick(false), TICK_MS);
    void this.tick(true);
  }

  /** The user did something in Hepi: they're here, so keep guiding. */
  touch() {
    this.unattended = 0;
    if (this.view.on && this.view.status === "paused") {
      this.view = { ...this.view, status: "idle" };
      this.emit();
      void this.tick(true);
    }
  }

  async tick(force: boolean) {
    if (!this.view.on || this.running || this.view.status === "paused") return;
    if (!force && this.deps.busy()) return;
    const interval = Math.max(10, this.deps.settings().guideIntervalSec) * 1000;
    if (!force && Date.now() - this.lastRun < interval) return;
    try {
      const print = await this.deps.fingerprint();
      if (!force && this.deps.difference(this.last, print) < MIN_CHANGE) return;
      this.last = print;
    } catch {
      /* fall through and try a real look; it reports the error */
    }
    if (!force && this.unattended >= MAX_UNATTENDED) {
      this.view = { ...this.view, status: "paused" };
      return this.emit();
    }
    await this.look();
  }

  private async look() {
    this.running = true;
    this.lastRun = Date.now();
    this.view = { ...this.view, status: "thinking", error: undefined };
    this.emit();
    const settings = this.deps.settings();
    try {
      if (!settings.apiKey) throw new Error("Add your Claude API key in Hepi settings first.");
      const locked = await this.deps.locked?.();
      if (locked) throw new Error(locked);
      const shot = await this.deps.capture();
      this.abort = new AbortController();
      const res = await this.deps.client(settings).beta.messages.create(
        {
          model: settings.model,
          max_tokens: 4000,
          system: GUIDE_PROMPT,
          messages: [
            {
              role: "user",
              content: [
                { type: "image", source: { type: "base64", media_type: "image/jpeg", data: shot.data } },
                { type: "text", text: "This is my screen right now. What is it, what's likely next, and what should I do?" },
              ],
            },
          ],
          output_config: { effort: "low", format: { type: "json_schema", schema: GUIDE_SCHEMA as unknown as Record<string, unknown> } },
          ...(supportsFallbacks(settings.model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        },
        { signal: this.abort.signal },
      );
      if (!this.view.on) return;
      const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      const parsed = parseGuide(text);
      this.unattended++;
      this.view = { ...this.view, ...parsed, status: "idle", updatedAt: Date.now(), costUsd: this.view.costUsd + costOf(settings.model, res.usage) };
      this.deps.log("guide", parsed.summary);
    } catch (e) {
      if (!this.view.on) return;
      this.view = { ...this.view, status: "error", error: friendlyError(e) };
    } finally {
      this.running = false;
      this.emit();
    }
  }

  private emit() {
    this.deps.onChange(this.view);
  }
}

export function parseGuide(raw: string): Pick<GuideView, "summary" | "prediction" | "suggestions"> {
  let data: { summary?: unknown; prediction?: unknown; suggestions?: unknown };
  try {
    data = JSON.parse(raw);
  } catch {
    return { summary: raw.slice(0, 400), prediction: "", suggestions: [] };
  }
  const list = Array.isArray(data.suggestions) ? data.suggestions : [];
  return {
    summary: String(data.summary ?? ""),
    prediction: String(data.prediction ?? ""),
    suggestions: list.slice(0, 3).map((s: Record<string, unknown>, i: number) => ({
      id: `g${Date.now()}_${i}`,
      text: String(s.text ?? ""),
      goal: typeof s.goal === "string" && s.goal.trim() ? s.goal.trim() : undefined,
    })),
  };
}
