// The agent loop: observe the page, let Claude decide, check safety, act, verify, repeat.
import Anthropic from "@anthropic-ai/sdk";
import { snapshotToText } from "../shared/format";
import { checkAction } from "../shared/safety";
import { appendLog, getDocuments, getProfile, getSavedAnswers, getSettings, getSiteNotes, saveAnswer, setSiteNotes } from "../shared/storage";
import { checkNote, notesText, withNote } from "../shared/notes";
import type { ControlMode, FilledField, NeedsYou, PageAction, PageSnapshot, StepItem, TaskView } from "../shared/types";
import { SYSTEM_PROMPT, TOOLS, costOf, makeClient, profileText, supportsFallbacks } from "./ai";
import { PageGone, page, splitId, waitForTab } from "./tabs";

const MAX_TURNS = 40;

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type MessageParam = Anthropic.Beta.BetaMessageParam;
type ToolUse = Anthropic.Beta.BetaToolUseBlock;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

interface Waiter {
  id: string;
  resolve: (v: { answer?: string; approved?: boolean; remember?: boolean }) => void;
}

export class Task {
  view: TaskView;
  private abort = new AbortController();
  private messages: MessageParam[] = [];
  private filled: FilledField[] = [];
  private snapshot: PageSnapshot | null = null;
  private waiter: Waiter | null = null;
  private stepSeq = 0;
  private handedOverUrls = new Set<string>();
  private host = "";
  private navFrame: number | null = null; // an embedded frame that is loading a new page

  constructor(
    readonly tabId: number,
    goal: string,
    private onChange: (t: Task) => void,
    private getMode: () => ControlMode,
  ) {
    this.view = {
      status: "running",
      goal,
      pageCount: 0,
      steps: [],
      needsYou: null,
      chat: [{ from: "user", text: goal }],
      thinking: "Looking at the page…",
      costUsd: 0,
    };
  }

  get active() {
    return this.view.status === "running" || this.view.status === "waiting";
  }

  // ---------- Controls from the panel ----------

  stop() {
    if (!this.active) return;
    this.abort.abort();
    this.waiter?.resolve({ approved: false, answer: "" });
    this.waiter = null;
    this.update({ status: "stopped", needsYou: null, thinking: "" });
    void page.act(this.tabId, { type: "clearHighlight" }).catch(() => {});
    void this.log("task", "Stopped by user");
  }

  reply(needId: string, answer: string, remember: boolean) {
    if (this.waiter?.id === needId) this.waiter.resolve({ answer, remember });
  }

  approve(needId: string, approved: boolean) {
    if (this.waiter?.id === needId) this.waiter.resolve({ approved });
  }

  continueAfter(needId: string) {
    if (this.waiter?.id === needId) this.waiter.resolve({ approved: true });
  }

  // ---------- Main loop ----------

  async run() {
    const settings = await getSettings();
    try {
      if (!settings.apiKey) throw new Error("Add your Claude API key in Hepi settings first.");
      const client = makeClient(settings);
      const [profile, answers, documents, notes] = await Promise.all([getProfile(), getSavedAnswers(), getDocuments(), getSiteNotes()]);

      await this.log("task", `Started: ${this.view.goal}`);
      let snap = await this.observe();

      this.messages.push({
        role: "user",
        content: [
          {
            type: "text",
            text:
              `${profileText(profile, answers, documents)}\n` +
              notesText(notes, snap.url) +
              `Control mode: ${this.getMode()}.\n` +
              `<page>\n${snapshotToText(snap)}\n</page>\n\n` +
              `My request: ${this.view.goal}`,
          },
        ],
      });

      for (let turn = 0; turn < MAX_TURNS; turn++) {
        this.update({ thinking: turn === 0 ? "Reading the page…" : "Deciding the next step…", status: "running" });
        const response = await client.beta.messages.create(
          {
            model: settings.model,
            max_tokens: 16000,
            system: SYSTEM_PROMPT,
            tools: TOOLS,
            messages: this.messages,
            cache_control: { type: "ephemeral" },
            output_config: { effort: "medium" },
            ...(supportsFallbacks(settings.model)
              ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
              : {}),
          },
          { signal: this.abort.signal },
        );
        this.update({ costUsd: this.view.costUsd + costOf(settings.model, response.usage) });
        // Keep the assistant turn exactly as returned (thinking blocks included).
        this.messages.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });

        if (response.stop_reason === "refusal") {
          throw new Error("Claude declined to help with this request.");
        }

        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text.trim())
          .filter(Boolean)
          .join("\n\n");
        if (text) this.say(text);

        const uses = response.content.filter((b): b is ToolUse => b.type === "tool_use");
        if (uses.length === 0) {
          if (response.stop_reason === "max_tokens") throw new Error("The reply was too long. Try a simpler request.");
          return this.finish(text ? "" : "Done.");
        }

        const results: ToolResult[] = [];
        let pageChanged = false;
        let acted = false;
        let finished: string | null = null;

        for (const use of uses) {
          if (this.abort.signal.aborted) return;
          if (finished !== null) {
            results.push(err(use, "Not run: the task was already finished."));
            continue;
          }
          if (pageChanged && use.name !== "finish" && use.name !== "ask_user") {
            results.push(err(use, "Not run: the page changed after an earlier action. Look at the new page first."));
            continue;
          }
          const r = await this.runTool(use, snap);
          results.push(r.result);
          if (r.acted) acted = true;
          if (r.pageChanged) pageChanged = true;
          if (r.finish !== undefined) finished = r.finish;
        }

        if (finished !== null) return this.finish(finished);

        const content: Anthropic.Beta.BetaContentBlockParam[] = [...results];
        if (acted || pageChanged) {
          snap = await this.observe(pageChanged);
          content.push({ type: "text", text: `<page>\n${snapshotToText(snap)}\n</page>` });
        }
        this.messages.push({ role: "user", content });
      }
      this.say("I stopped after many steps to be safe. You can ask me to continue.");
      this.finish("");
    } catch (e) {
      if (this.abort.signal.aborted || e instanceof Anthropic.APIUserAbortError) return;
      const message = friendlyError(e);
      await this.log("error", message);
      this.update({ status: "error", error: message, needsYou: null, thinking: "" });
      void page.act(this.tabId, { type: "clearHighlight" }).catch(() => {});
    }
  }

  // ---------- Observe ----------

  private async observe(afterNavigation = false): Promise<PageSnapshot> {
    this.update({ thinking: "Looking at the page…" });
    // Let the page settle (single-page apps update after a click).
    await sleep(afterNavigation ? 600 : 300, this.abort.signal);
    let snap: PageSnapshot;
    if (this.navFrame !== null) {
      // A form inside an embedded frame moved to its next page: wait for that frame to come back.
      const frameId = this.navFrame;
      this.navFrame = null;
      await waitForTab(this.tabId, 15_000, this.abort.signal, frameId).catch((e) => {
        if (this.abort.signal.aborted) throw e;
      });
      await sleep(300, this.abort.signal);
    }
    try {
      await waitForTab(this.tabId, 20_000, this.abort.signal);
      snap = await page.snapshot(this.tabId);
    } catch (e) {
      if (!(e instanceof PageGone)) throw e;
      await waitForTab(this.tabId, 20_000, this.abort.signal);
      await sleep(400, this.abort.signal);
      snap = await page.snapshot(this.tabId);
    }
    const pageKey = (x: PageSnapshot | null) => (x ? [x.url, ...(x.frames ?? []).map((f) => f.url)].join(" ") : "");
    const urlChanged = pageKey(this.snapshot) !== pageKey(snap);
    if (urlChanged || this.view.pageCount === 0) this.update({ pageCount: this.view.pageCount + 1 });
    this.snapshot = snap;
    try {
      this.host = new URL(snap.url).host;
    } catch {
      this.host = "";
    }
    await this.log("observe", `Page: ${snap.title || snap.url} (${snap.elements.length} elements)`);

    // A CAPTCHA is the user's job. Hand over once per page, in code, before the AI acts.
    const key = snap.url.split("#")[0];
    if (snap.blockers.includes("captcha") && !this.handedOverUrls.has(key)) {
      this.handedOverUrls.add(key);
      await this.need({ kind: "handover", reason: "This page has a CAPTCHA (\"I'm not a robot\" check). Please complete it, then press Continue." });
      return this.observe(false);
    }
    return snap;
  }

  // ---------- Tools ----------

  private async runTool(
    use: ToolUse,
    snap: PageSnapshot,
  ): Promise<{ result: ToolResult; acted?: boolean; pageChanged?: boolean; finish?: string }> {
    const input = use.input as Record<string, unknown>;
    const elId = typeof input.element_id === "string" ? input.element_id : "";
    const el = snap.elements.find((e) => e.id === elId);
    const label = el?.label || elId;

    switch (use.name) {
      case "fill_field":
      case "select_option":
      case "set_checked":
      case "click":
      case "scroll": {
        const action: PageAction =
          use.name === "fill_field"
            ? { type: "fill", id: elId, text: String(input.text ?? "") }
            : use.name === "select_option"
              ? { type: "select", id: elId, option: String(input.option ?? "") }
              : use.name === "set_checked"
                ? { type: "check", id: elId, checked: Boolean(input.checked) }
                : use.name === "click"
                  ? { type: "click", id: elId }
                  : { type: "scroll", direction: input.direction === "up" ? "up" : "down" };

        const stepLabel =
          action.type === "fill" ? label
          : action.type === "select" ? label
          : action.type === "check" ? label
          : action.type === "click" ? `Click "${label}"`
          : `Scroll ${action.direction}`;
        const detail =
          action.type === "fill" ? action.text : action.type === "select" ? action.option : action.type === "check" ? (action.checked ? "Ticked" : "Unticked") : "";
        const step = this.addStep(stepLabel, detail, action.type === "fill" && Boolean(input.ai_written));

        const verdict = checkAction(action, el, this.getMode(), this.host);
        if (verdict.decision === "block") {
          this.setStep(step, "skipped", verdict.reason);
          await this.log("safety", `Blocked: ${verdict.reason}`);
          return { result: err(use, verdict.reason) };
        }
        if (verdict.decision === "confirm") {
          if (el) void page.act(this.tabId, { type: "highlight", id: el.id, label: verdict.reason }).catch(() => {});
          this.setStep(step, "waiting", "Waiting for your approval");
          const answer = await this.need({
            kind: "approval",
            title: `${verdict.reason}?`,
            detail: verdict.important
              ? "This is an important action. Check everything Hepi filled in before you approve."
              : "Hepi is in Confirm mode, so it asks before clicking.",
            review: verdict.important && this.filled.length ? [...this.filled] : undefined,
          });
          if (!answer.approved) {
            this.setStep(step, "skipped", "You declined");
            await this.log("user", `Declined: ${verdict.reason}`);
            return { result: err(use, "The user declined this action. Do not try it again. If the task can't continue, call finish.") };
          }
          await this.log("user", `Approved: ${verdict.reason}`);
        }

        this.setStep(step, "working");
        this.update({ thinking: stepLabel });
        let res;
        try {
          res = await page.act(this.tabId, action);
        } catch (e) {
          if (e instanceof PageGone && action.type === "click") {
            const { frameId } = splitId(elId);
            if (frameId !== 0) this.navFrame = frameId;
            // The click loaded a new page: that's success.
            this.setStep(step, "done", "Opened the next page");
            await this.log("action", `Clicked "${label}" and the page changed`);
            return { result: ok(use, `Clicked "${label}". A new page loaded.`), acted: true, pageChanged: true };
          }
          throw e;
        }
        this.setStep(step, res.ok ? "done" : "failed", res.ok ? detail : res.message);
        await this.log("action", res.message);
        if (res.ok && (action.type === "fill" || action.type === "select")) {
          this.recordFill(label, action.type === "fill" ? action.text : action.option, action.type === "fill" && Boolean(input.ai_written));
        }
        return {
          result: res.ok ? ok(use, res.message) : err(use, res.message),
          acted: true,
          pageChanged: Boolean(res.navigated),
        };
      }

      case "ask_user": {
        const question = String(input.question ?? "");
        const step = this.addStep("Question for you", question);
        const answer = await this.need({ kind: "question", question });
        const text = (answer.answer ?? "").trim();
        if (!text) {
          this.setStep(step, "skipped", "Skipped");
          return { result: ok(use, "The user skipped this question. Leave the field empty if it is optional; otherwise finish and explain what is missing.") };
        }
        this.setStep(step, "done", text);
        this.view.chat.push({ from: "user", text });
        if (answer.remember) await saveAnswer(question, text);
        await this.log("user", `Answered: ${question}`);
        return { result: ok(use, text) };
      }

      case "attach_document": {
        const docId = String(input.document_id ?? "");
        const doc = (await getDocuments()).find((d) => d.id === docId);
        const step = this.addStep(`Attach ${doc?.name ?? "document"}`, label);
        if (!doc) {
          this.setStep(step, "failed", "Document not found");
          return { result: err(use, `No saved document with id ${docId}. Use request_upload instead.`) };
        }
        const action: PageAction = { type: "attach", id: elId, name: doc.name, mime: doc.mime, data: doc.data };
        const verdict = checkAction(action, el, this.getMode(), this.host);
        if (verdict.decision !== "allow") {
          this.setStep(step, "skipped", verdict.decision === "block" ? verdict.reason : "Needs approval");
          return { result: err(use, verdict.decision === "block" ? verdict.reason : "Not allowed.") };
        }
        this.update({ thinking: `Attaching ${doc.name}` });
        const res = await page.act(this.tabId, action);
        this.setStep(step, res.ok ? "done" : "failed", res.ok ? doc.name : res.message);
        await this.log("action", res.message);
        if (res.ok) this.recordFill(label, `📎 ${doc.name}`, false);
        return { result: res.ok ? ok(use, res.message) : err(use, res.message), acted: true };
      }

      case "remember_site_note": {
        const checked = checkNote(String(input.note ?? ""), await getProfile());
        if ("error" in checked) return { result: err(use, checked.error) };
        await setSiteNotes(withNote(await getSiteNotes(), this.host, checked.text));
        await this.log("ai", `Saved a site note: ${checked.text}`);
        return { result: ok(use, "Saved.") };
      }

      case "request_upload": {
        const what = String(input.what ?? "a file");
        const step = this.addStep(`Attach ${what}`, label);
        if (el) void page.act(this.tabId, { type: "highlight", id: el.id, label: `Attach ${what} here` }).catch(() => {});
        const answer = await this.need({ kind: "upload", what });
        void page.act(this.tabId, { type: "clearHighlight" }).catch(() => {});
        if (!answer.approved) {
          this.setStep(step, "skipped", "Skipped");
          return { result: ok(use, "The user skipped the upload.") };
        }
        this.setStep(step, "done", "Attached");
        return { result: ok(use, "The user says the file is attached. Check the new snapshot."), acted: true };
      }

      case "hand_over": {
        const reason = String(input.reason ?? "Please take over, then press Continue.");
        const step = this.addStep("Your turn", reason);
        await this.need({ kind: "handover", reason });
        this.setStep(step, "done", "You finished");
        await this.log("user", `Hand-over done: ${reason}`);
        return { result: ok(use, "The user finished and pressed Continue. Look at the new page."), acted: true, pageChanged: true };
      }

      case "finish":
        return { result: ok(use, "Finished."), finish: String(input.summary ?? "") };

      default:
        return { result: err(use, `Unknown tool ${use.name}`) };
    }
  }

  // ---------- Helpers ----------

  private need(n: DistOmit<NeedsYou, "id">): Promise<{ answer?: string; approved?: boolean; remember?: boolean }> {
    const id = crypto.randomUUID();
    const needsYou = { ...n, id } as NeedsYou;
    this.update({ status: "waiting", needsYou, thinking: "Waiting for you" });
    return new Promise((resolve) => {
      this.waiter = {
        id,
        resolve: (v) => {
          this.waiter = null;
          if (this.active) this.update({ status: "running", needsYou: null });
          resolve(v);
        },
      };
    });
  }

  private finish(summary: string) {
    if (summary) this.say(summary);
    this.update({ status: "done", needsYou: null, thinking: "" });
    void page.act(this.tabId, { type: "clearHighlight" }).catch(() => {});
    void this.log("task", `Finished${summary ? `: ${summary}` : ""}`);
  }

  private say(text: string) {
    this.view.chat.push({ from: "hepi", text });
    this.update({});
    void this.log("ai", text);
  }

  private addStep(label: string, detail: string, aiWritten = false): StepItem {
    const s: StepItem = { id: `s${++this.stepSeq}`, label, detail, status: "working", aiWritten };
    this.view.steps.push(s);
    this.update({});
    return s;
  }

  private setStep(step: StepItem, status: StepItem["status"], detail?: string) {
    step.status = status;
    if (detail !== undefined) step.detail = detail;
    this.update({});
  }

  private recordFill(label: string, value: string, aiWritten: boolean) {
    const pageName = this.snapshot?.headings[0] || this.snapshot?.title || "This page";
    const existing = this.filled.find((f) => f.page === pageName && f.label === label);
    if (existing) Object.assign(existing, { value, aiWritten });
    else this.filled.push({ page: pageName, label, value, aiWritten });
  }

  private update(patch: Partial<TaskView>) {
    Object.assign(this.view, patch);
    this.onChange(this);
  }

  private log(kind: Parameters<typeof appendLog>[0]["kind"], text: string) {
    return appendLog({ kind, text: text.slice(0, 500), site: this.host });
  }
}

function ok(use: ToolUse, content: string): ToolResult {
  return { type: "tool_result", tool_use_id: use.id, content };
}
function err(use: ToolUse, content: string): ToolResult {
  return { type: "tool_result", tool_use_id: use.id, content, is_error: true };
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Stopped", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("Stopped", "AbortError"));
    }, { once: true });
  });
}

export function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Your Claude API key was rejected. Check it in Hepi settings.";
  if (e instanceof Anthropic.PermissionDeniedError) return "Your API key doesn't have access to this model. Try another model in settings.";
  if (e instanceof Anthropic.NotFoundError) return "The selected model wasn't found. Pick another model in settings.";
  if (e instanceof Anthropic.RateLimitError) return "Too many requests right now. Wait a minute and try again.";
  if (e instanceof Anthropic.BadRequestError) return `Claude couldn't process the request: ${e.message}`;
  if (e instanceof Anthropic.InternalServerError) return "Claude is having trouble right now. Try again shortly.";
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach Claude. Check your internet connection.";
  if (e instanceof Anthropic.APIError) return `Claude error: ${e.message}`;
  if (e instanceof PageGone) return "The page closed or changed unexpectedly.";
  return e instanceof Error ? e.message : String(e);
}
