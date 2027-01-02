// The desktop agent loop: look (screenshot) → Claude decides → safety check in code → act → look again.
import Anthropic from "@anthropic-ai/sdk";
import type { ControlMode, Need, Profile, SavedAnswer, Step, StepStatus, TaskView } from "../shared/types";
import { COMPUTER_TOOLSET, CUSTOM_TOOLS, SYSTEM_PROMPT, platformNote, betasFor, costOf, friendlyError, profileText, supportsFallbacks } from "./ai";
import { ActionError, type ComputerDeps, type ShotLike, actionPoint, runComputerAction } from "./computer";
import { checkComputerAction, describeAction } from "./safety";
import { readCoordinate, toFraction } from "./scale";
import type { Settings } from "./store";

const MAX_TURNS = 60;
const NOT_EXECUTED = "Not executed: an earlier computer action in this turn failed.";

type Block = Anthropic.Beta.BetaContentBlock;
type ToolUse = Anthropic.Beta.BetaToolUseBlock;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

export interface TaskDeps<S extends ShotLike> {
  settings(): Settings;
  profile(): Profile;
  savedAnswers(): SavedAnswer[];
  saveAnswer(q: string, a: string): void;
  /** Adds a sent job application to the tracker; returns what was added, for the step list. */
  recordApplication?(a: { company: string; role: string; url: string }): string | null;
  log(kind: string, text: string): void;
  client(s: Settings): Anthropic;
  computer: ComputerDeps<S>;
  /** Hepi's own window, as fractions of the screen, so actions never land on it. */
  ownWindow(): { x0: number; y0: number; x1: number; y1: number } | undefined;
  mode(): ControlMode;
  /** Shown on the approval card. */
  shotUrl(s: S): string;
  onChange(view: TaskView): void;
}

export class Stopped extends Error {}

export class DesktopTask<S extends ShotLike> {
  view: TaskView;
  private abort = new AbortController();
  private messages: Anthropic.Beta.BetaMessageParam[] = [];
  private waiter: { id: string; resolve: (r: Reply) => void } | null = null;
  private stepId = 0;
  private approvedAll = false;
  /** Spending past this asks first; each "keep going" allows one more task budget. */
  private budgetAsk = 0;
  /** How often each exact action was tried, to notice a task going round in circles. */
  private tries = new Map<string, number>();
  private shot!: S;

  constructor(goal: string, private deps: TaskDeps<S>) {
    this.view = { status: "running", goal, steps: [], chat: [{ from: "user", text: goal }], costUsd: 0 };
  }

  get running() {
    return this.view.status === "running" || this.view.status === "waiting";
  }

  stop() {
    if (!this.running) return;
    this.abort.abort();
    this.waiter?.resolve({ stopped: true });
    this.update({ status: "stopped", need: undefined, thinking: undefined });
    this.deps.log("task", "Stopped by the user");
  }

  reply(r: { id: string } & Reply) {
    if (this.waiter && this.waiter.id === r.id) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve(r);
    }
  }

  async run() {
    const settings = this.deps.settings();
    try {
      if (!settings.apiKey) throw new Error("Add your Claude API key in Hepi settings first.");
      const client = this.deps.client(settings);
      this.deps.log("task", `Started: ${this.view.goal}`);
      this.update({ thinking: "Looking at your screen…" });
      this.shot = await this.deps.computer.capture();

      this.messages.push({
        role: "user",
        content: [
          {
            type: "text",
            text:
              profileText(this.deps.profile(), this.deps.savedAnswers()) +
              `Control mode: ${this.deps.mode()}.\nScreen: ${this.shot.width}x${this.shot.height} screenshot below.\n\nMy request: ${this.view.goal}`,
          },
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: this.shot.data } },
        ],
      });

      for (let turn = 0; turn < MAX_TURNS; turn++) {
        this.update({ status: "running", thinking: turn === 0 ? "Reading your screen…" : "Deciding the next step…" });
        const res = await client.beta.messages.create(
          {
            model: settings.model,
            max_tokens: 16000,
            system: `${SYSTEM_PROMPT}\n${platformNote()}`,
            tools: [COMPUTER_TOOLSET, ...CUSTOM_TOOLS],
            messages: this.messages,
            thinking: { type: "adaptive", display: "updates" },
            output_config: { effort: "medium" },
            cache_control: { type: "ephemeral" },
            betas: betasFor(settings.model),
            ...(supportsFallbacks(settings.model) ? { fallbacks: "default" as const } : {}),
          },
          { signal: this.abort.signal },
        );
        this.view.costUsd += costOf(settings.model, res.usage);
        if (!(await this.checkBudget(settings))) return this.done("I stopped here because this task reached your spending limit. Tell me to carry on if you'd like.");
        if (res.stop_reason === "refusal") throw new Error("Claude declined to help with this task.");
        // Keep the reply exactly as received: earlier turns must not change.
        this.messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
        this.showProgress(res.content);

        const uses = res.content.filter((b): b is ToolUse => b.type === "tool_use");
        if (uses.length === 0) {
          const text = textOf(res.content);
          return this.done(text || "Done.");
        }

        const results: ToolResult[] = [];
        let failed = false;
        let acted = false;
        let finish: string | null = null;
        for (const use of uses) {
          if (failed || finish !== null) {
            results.push(result(use, NOT_EXECUTED, true));
            continue;
          }
          const out = await this.runTool(use);
          results.push(out.result);
          if (out.failed) failed = true;
          if (out.acted) acted = true;
          if (out.finish !== undefined) finish = out.finish;
        }
        if (finish !== null) return this.done(finish);

        // A batch that changed something and didn't end with a look gets a fresh screenshot.
        const last = uses[uses.length - 1];
        if (acted && !failed && last.name !== "screenshot" && last.name !== "zoom") {
          this.shot = await this.deps.computer.capture();
          const r = results[results.length - 1];
          const text = typeof r.content === "string" ? r.content : "OK";
          r.content = [{ type: "text", text }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: this.shot.data } }];
        }
        this.messages.push({ role: "user", content: results });
      }
      return this.done("I stopped after many steps to be safe. Tell me if you want me to keep going.");
    } catch (e) {
      if (this.abort.signal.aborted || e instanceof Stopped) return;
      const msg = friendlyError(e);
      this.deps.log("error", msg);
      this.update({ status: "error", error: msg, need: undefined, thinking: undefined });
    }
  }

  /** Past the task budget, asks whether to keep going. Stops the task if the person says no. */
  private async checkBudget(settings: Settings): Promise<boolean> {
    const budget = settings.taskBudgetUsd > 0 ? settings.taskBudgetUsd : 0;
    if (!budget) return true;
    if (!this.budgetAsk) this.budgetAsk = budget;
    if (this.view.costUsd < this.budgetAsk) return true;
    const r = await this.need({
      kind: "approval",
      title: `This task has cost about $${this.view.costUsd.toFixed(2)} so far`,
      detail: `Your limit for one task is $${budget.toFixed(2)} (change it in Settings). Keep going for up to another $${budget.toFixed(2)}?`,
      canApproveAll: false,
    });
    if (!r.approved) return false;
    this.budgetAsk = this.view.costUsd + budget;
    return true;
  }

  /** True when this exact action has been tried so often that the task is going round in circles. */
  private stuck(use: ToolUse): boolean {
    if (["screenshot", "zoom", "cursor_position", "wait"].includes(use.name)) return false;
    const key = `${use.name} ${JSON.stringify(use.input ?? {})}`;
    const n = (this.tries.get(key) ?? 0) + 1;
    this.tries.set(key, n);
    return n > 8;
  }

  private async runTool(use: ToolUse): Promise<{ result: ToolResult; failed?: boolean; acted?: boolean; finish?: string }> {
    const input = (use.input ?? {}) as Record<string, unknown>;
    if (this.stuck(use)) {
      return { result: result(use, "Stopped: this exact step was tried many times without success.", true), finish: "I'm stuck: I kept trying the same step and it isn't working. Could you check the screen, or tell me another way to do this?" };
    }

    if (use.toolset_name === "computer") {
      const member = use.name;
      const what = describeAction(member, input);
      let point = actionPoint(member, input, this.shot);
      // A click or scroll with no position lands where the pointer is now: check that spot too.
      if (!point && /click|scroll|mouse_down|mouse_up/.test(member)) point = await this.deps.computer.input.cursor().catch(() => undefined);
      // A drag has two ends; actionPoint gives where it lands, so check where it starts too.
      const endC = member === "left_click_drag" ? readCoordinate(input.start_coordinate, this.shot.width, this.shot.height) : null;
      const end = endC ? toFraction(endC[0], endC[1], this.shot.width, this.shot.height) : undefined;
      const verdict = checkComputerAction(member, input, { mode: this.deps.mode(), approvedAll: this.approvedAll, point, end, ownWindow: this.deps.ownWindow() });
      const lookOnly = member === "screenshot" || member === "zoom" || member === "cursor_position" || member === "wait";

      if (verdict.decision === "block") {
        if (!lookOnly) this.setStep(this.addStep(what), "skipped", verdict.reason);
        this.deps.log("safety", `Blocked: ${what}: ${verdict.reason}`);
        return { result: result(use, verdict.reason, true), failed: true };
      }
      if (verdict.decision === "confirm") {
        const risky = verdict.reason === "risky-key";
        const r = await this.need({
          kind: "approval",
          title: what,
          detail: risky ? "This key can close, lock or delete things." : point ? "Hepi will act on the spot marked below." : "Hepi will do this in the app that's in front.",
          shot: this.deps.shotUrl(this.shot),
          point,
          canApproveAll: !risky,
        });
        if (!r.approved) {
          this.setStep(this.addStep(what), "skipped", "You said no");
          this.deps.log("user", `Declined: ${what}`);
          return { result: result(use, "The user declined this action. Don't try it another way; ask what they'd like, or finish.", true), failed: true };
        }
        if (r.approveAll) this.approvedAll = true;
      }

      const step = lookOnly ? null : this.addStep(what);
      if (!lookOnly) this.update({ thinking: what });
      try {
        const out = await runComputerAction(member, input, this.deps.computer, this.abort.signal);
        if ("image" in out) {
          if (member === "screenshot") this.shot = out.image as S;
          return { result: result(use, [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: out.image.data } }]) };
        }
        if (step !== null) this.setStep(step, "done");
        if (!lookOnly) this.deps.log("action", what);
        return { result: result(use, out.text), acted: !lookOnly };
      } catch (e) {
        if (this.abort.signal.aborted) throw new Stopped();
        const msg = e instanceof ActionError ? e.message : `That didn't work: ${(e as Error).message}`;
        if (step !== null) this.setStep(step, "failed", msg);
        this.deps.log("error", `${what}: ${msg}`);
        return { result: result(use, msg, true), failed: true };
      }
    }

    switch (use.name) {
      case "ask_user": {
        const question = String(input.question ?? "");
        const step = this.addStep("Question for you", question);
        const r = await this.need({ kind: "question", question });
        const text = (r.answer ?? "").trim();
        if (!text) {
          this.setStep(step, "skipped", "Skipped");
          return { result: result(use, "The user skipped this question.") };
        }
        this.setStep(step, "done", text);
        this.view.chat.push({ from: "user", text });
        if (r.remember) this.deps.saveAnswer(question, text);
        return { result: result(use, text) };
      }
      case "ask_approval": {
        const action = String(input.action ?? "");
        const r = await this.need({ kind: "approval", title: action, detail: String(input.why ?? ""), shot: this.deps.shotUrl(this.shot), canApproveAll: false });
        const step = this.addStep(action);
        this.setStep(step, r.approved ? "done" : "skipped", r.approved ? "You approved" : "You said no");
        this.deps.log("user", `${r.approved ? "Approved" : "Declined"}: ${action}`);
        return { result: result(use, r.approved ? "Approved. Go ahead." : "Declined. Don't do it; finish with a summary or ask what they'd like instead.") };
      }
      case "record_application": {
        const added = this.deps.recordApplication?.({ company: String(input.company ?? ""), role: String(input.role ?? ""), url: String(input.url ?? "") });
        if (!added) return { result: result(use, "Give the company and the job title.", true) };
        this.setStep(this.addStep("Added to your applications", added), "done");
        this.deps.log("task", `Tracked application: ${added}`);
        return { result: result(use, "Added to the user's application tracker.") };
      }
      case "finish":
        return { result: result(use, "Finished."), finish: String(input.summary ?? "Done.") };
      default:
        return { result: result(use, `Unknown tool ${use.name}.`, true), failed: true };
    }
  }

  // ---------- helpers ----------

  private need(n: DistOmit<Need, "id">): Promise<Reply> {
    const id = crypto.randomUUID();
    const need = { ...n, id } as Need;
    this.update({ status: "waiting", need, thinking: "Waiting for you" });
    return new Promise<Reply>((resolve) => {
      this.waiter = { id, resolve };
    }).then((r) => {
      if (r.stopped || this.abort.signal.aborted) throw new Stopped();
      this.update({ status: "running", need: undefined });
      return r;
    });
  }

  private showProgress(content: Block[]) {
    for (const b of content) {
      const note = b.type === "thinking" ? b.thinking.trim() : "";
      if (note) this.view.chat.push({ from: "hepi", text: note });
    }
    const text = content.some((b) => b.type === "tool_use") ? textOf(content) : "";
    if (text) this.view.chat.push({ from: "hepi", text });
    this.update({});
  }

  private done(summary: string) {
    this.view.chat.push({ from: "hepi", text: summary });
    this.deps.log("task", `Finished: ${summary}`);
    this.update({ status: "done", summary, need: undefined, thinking: undefined });
  }

  private addStep(title: string, detail?: string): number {
    const id = ++this.stepId;
    this.view.steps.push({ id, title, detail, status: "working" } as Step);
    this.update({});
    return id;
  }

  private setStep(id: number, status: StepStatus, detail?: string) {
    const s = this.view.steps.find((x) => x.id === id);
    if (s) {
      s.status = status;
      if (detail !== undefined) s.detail = detail;
    }
    this.update({});
  }

  private update(patch: Partial<TaskView>) {
    if (this.view.status === "stopped" && patch.status !== "stopped") return; // ignore late updates after Stop
    this.view = { ...this.view, ...patch };
    this.deps.onChange(this.view);
  }
}

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

interface Reply {
  answer?: string;
  approved?: boolean;
  approveAll?: boolean;
  remember?: boolean;
  stopped?: boolean;
}

function textOf(content: Block[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

function result(use: ToolUse, content: ToolResult["content"], isError = false): ToolResult {
  return {
    type: "tool_result",
    tool_use_id: use.id,
    ...(use.toolset_name ? { toolset_name: use.toolset_name } : {}),
    content,
    ...(isError ? { is_error: true } : {}),
  };
}
