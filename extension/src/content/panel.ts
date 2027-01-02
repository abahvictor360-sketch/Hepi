// The Hepi overlay: a draggable bubble, the floating panel and the on-page focus ring.
import { STATUS_LABEL, followUpGoal, jobKey, looksLikeJobPage, needsFollowUp, type Application } from "../shared/applications";
import type { ControlMode, FilledField, GuideView, NeedsYou, StepItem, TaskView, TextEdit, ToBackground , MicState } from "../shared/types";
import { GUIDE_OFF, IDLE_VIEW } from "../shared/types";
import { renderMarkdown, plainText } from "./markdown";
import { ICONS, MARK } from "./icons";
import { PANEL_CSS } from "./panel.css";
import { HEPI_HOST_ID } from "./snapshot";
import { Spring, project } from "./spring";

const BUBBLE = 52;
const PANEL_W = 392;
const EDGE = 16;
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export class Panel {
  private host: HTMLDivElement;
  private shadow: ShadowRoot;
  private bubble!: HTMLButtonElement;
  private panel!: HTMLDivElement;
  private body!: HTMLDivElement;
  private composer!: HTMLInputElement;
  private sendBtn!: HTMLButtonElement;
  private micBtn!: HTMLButtonElement;
  private micNote!: HTMLElement;
  private micState: MicState = "idle";
  private micTimer: ReturnType<typeof setInterval> | undefined;
  private footer!: HTMLDivElement;
  private modeGroup!: HTMLFieldSetElement;
  private statusChip!: HTMLSpanElement;
  private root!: HTMLDivElement;
  private livePolite!: HTMLDivElement;
  private liveAssertive!: HTMLDivElement;
  private ring!: HTMLDivElement;
  private ringTarget: HTMLElement | null = null;

  private view: TaskView = IDLE_VIEW;
  private guide: GuideView = GUIDE_OFF;
  private guideSeen = 0;
  private guideBtn!: HTMLButtonElement;
  private mode: ControlMode = "confirm";
  private hasApiKey = true;
  private isOpen = false;
  private lastNeedId = "";
  private lastAnnounced = "";
  private firstRender = true;

  private sx: Spring;
  private sy: Spring;
  private raf = 0;
  private lastT = 0;

  /** The job tracker, read from this browser's storage, for the job buttons and follow-up reminder. */
  private applications: Application[] = [];
  private lastRender?: [TaskView, ControlMode, boolean, GuideView];

  constructor(private send: (msg: ToBackground) => void) {
    this.host = document.createElement("div");
    this.host.id = HEPI_HOST_ID;
    // Closed, so the web page's own scripts can't read the panel or press its buttons.
    this.shadow = this.host.attachShadow({ mode: __HEPI_TEST__ ? "open" : "closed" });
    const start = this.loadPosition();
    this.sx = new Spring(start.x, { response: 0.4 });
    this.sy = new Spring(start.y, { response: 0.4 });
    this.build();
    (document.body ?? document.documentElement).appendChild(this.host);
    this.applyPosition();
    addEventListener("resize", () => this.snapToEdge(0, 0, false));
    addEventListener("scroll", () => this.placeRing(), { passive: true, capture: true });
    const loadApps = () =>
      chrome.storage.local.get("applications").then((r) => {
        this.applications = Array.isArray(r.applications) ? r.applications : [];
        if (this.lastRender && this.view.status === "idle") this.render(...this.lastRender);
      }, () => {});
    void loadApps();
    chrome.storage.onChanged.addListener((c, area) => area === "local" && c.applications && void loadApps());
  }

  /** This page is a job posting, and whether it's already on the person's list. */
  private jobHere(): { isJob: boolean; tracked?: Application } {
    const heading = document.querySelector("h1")?.textContent?.trim() ?? "";
    const isJob = looksLikeJobPage(document.title, heading, location.href);
    if (!isJob) return { isJob };
    const key = jobKey(location.href);
    return { isJob, tracked: this.applications.find((a) => a.url && jobKey(a.url) === key) };
  }

  // ---------- Build ----------

  private build() {
    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    const root = document.createElement("div");
    root.className = "root";
    this.root = root;
    this.setAppearance("system", false);
    root.innerHTML = `
      <div class="ring" aria-hidden="true"><span class="chip"></span></div>
      <section class="panel glass" role="complementary" aria-label="Hepi assistant">
        <div class="header">
          <span class="logo" aria-hidden="true">${MARK}</span>
          <span class="title" translate="no">Hepi</span>
          <span class="status-chip" aria-hidden="true"></span>
          <span class="spacer"></span>
          <button class="icon-btn guide-btn" data-act="guide" aria-pressed="false" aria-label="Guide me: watch this page and suggest what to do" title="Guide me">${ICONS.eye}</button>
          <button class="icon-btn" data-act="settings" aria-label="Open Hepi settings" title="Settings">${ICONS.settings}</button>
          <button class="icon-btn" data-act="minimise" aria-label="Minimise Hepi" title="Minimise">${ICONS.minimise}</button>
        </div>
        <div class="body"></div>
        <form class="composer">
          <label class="sr-only" for="hepi-input">Message Hepi</label>
          <input class="input" id="hepi-input" autocomplete="off" spellcheck="true" placeholder="Tell Hepi what to do…" />
          <button class="btn mic" type="button" data-act="mic" aria-pressed="false" aria-label="Talk: type by voice" title="Talk (type by voice)">${ICONS.mic}</button>
          <button class="btn primary send" type="submit" aria-label="Send">${ICONS.send}</button>
        </form>
        <p class="mic-note" role="status" hidden></p>
        <div class="footer">
          <fieldset class="segmented" title="How much Hepi may do on its own">
            <legend>Control mode</legend>
            ${(["watch", "confirm", "auto"] as const)
              .map((m) => `<label title="${modeHint(m)}"><input type="radio" name="hepi-mode" value="${m}" /><span>${m[0].toUpperCase() + m.slice(1)}</span></label>`)
              .join("")}
          </fieldset>
          <span class="meta"></span>
        </div>
        <div class="sr-only" aria-live="polite"></div>
        <div class="sr-only" aria-live="assertive"></div>
      </section>
      <button class="bubble glass" aria-label="Open Hepi assistant" aria-expanded="false">${MARK}<span class="badge"></span></button>
    `;
    this.shadow.append(style, root);

    const $ = <T extends Element>(sel: string) => root.querySelector(sel) as T;
    this.ring = $(".ring");
    this.panel = $(".panel");
    this.body = $(".body");
    this.bubble = $(".bubble");
    this.composer = $("#hepi-input");
    this.sendBtn = $(".composer .send");
    this.micBtn = $(".composer .mic");
    this.micNote = $(".mic-note");
    this.footer = $(".footer");
    this.modeGroup = $("fieldset.segmented");
    this.statusChip = $(".status-chip");
    this.guideBtn = $(".guide-btn");
    const lives = root.querySelectorAll<HTMLDivElement>("[aria-live]");
    this.livePolite = lives[0];
    this.liveAssertive = lives[1];

    // Only real clicks and key presses count: a page script can't approve, start tasks or change the mode.
    this.modeGroup.addEventListener("change", (e) => e.isTrusted && this.send({ type: "setMode", mode: (e.target as HTMLInputElement).value as ControlMode }));
    $<HTMLFormElement>(".composer").addEventListener("submit", (e) => {
      if (!e.isTrusted) return e.preventDefault();
      e.preventDefault();
      const text = this.composer.value.trim();
      if (!text) return;
      this.composer.value = "";
      this.startTask(text);
    });
    root.addEventListener("click", (e) => e.isTrusted && this.onClick(e));
    this.setupDrag();

    // Esc stops a running task. Only while Hepi is working, so normal Esc keeps working on sites.
    addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && (this.view.status === "running" || this.view.status === "waiting")) {
          this.send({ type: "stop" });
        }
      },
      true,
    );
  }

  // ---------- Public ----------

  toggle(force?: boolean) {
    const open = force ?? !this.isOpen;
    this.isOpen = open;
    this.panel.classList.toggle("open", open);
    this.bubble.setAttribute("aria-expanded", String(open));
    this.bubble.setAttribute("aria-label", open ? "Close Hepi assistant" : "Open Hepi assistant");
    if (open) {
      this.guideSeen = this.guide.updatedAt;
      this.bubble.classList.remove("info");
    }
    this.placePanel();
    if (open) setTimeout(() => this.focusBest(), 50);
  }

  render(view: TaskView, mode: ControlMode, hasApiKey: boolean, guide: GuideView = GUIDE_OFF) {
    this.lastRender = [view, mode, hasApiKey, guide];
    const wasNeed = this.view.needsYou?.id;
    this.view = view;
    this.guide = guide;
    this.guideBtn.setAttribute("aria-pressed", String(guide.on));
    this.guideBtn.classList.toggle("on", guide.on);
    // New suggestions while the panel is closed: show a small dot on the bubble.
    const fresh = guide.on && guide.updatedAt > this.guideSeen && guide.suggestions.length > 0;
    if (this.isOpen) this.guideSeen = guide.updatedAt;
    this.bubble.classList.toggle("info", fresh && !this.isOpen);
    this.mode = mode;
    this.hasApiKey = hasApiKey;
    this.modeGroup.querySelectorAll<HTMLInputElement>("input").forEach((r) => (r.checked = r.value === mode));

    const busy = view.status === "running" || view.status === "waiting";
    this.bubble.classList.toggle("working", view.status === "running");
    this.bubble.classList.toggle("attention", !!view.needsYou);

    // Keep the user's typing in an answer box across re-renders.
    const answerBox = this.shadow.querySelector<HTMLInputElement | HTMLTextAreaElement>("#hepi-answer");
    const keepAnswer = answerBox && view.needsYou?.id === wasNeed ? answerBox.value : "";

    this.statusChip.textContent = view.needsYou ? "Needs you" : view.status === "running" ? "Working" : guide.on ? "Watching" : "";
    this.statusChip.className = `status-chip${view.needsYou ? " needs" : view.status === "running" ? " working" : ""}`;

    this.body.innerHTML = [
      `<div class="scroll-edge" aria-hidden="true"></div>`,
      !hasApiKey ? this.setupNotice() : "",
      guide.on && hasApiKey && !busy ? this.guideBlock(guide) : "",
      view.status === "idle" && hasApiKey ? this.idleBlock(guide.on) : "",
      view.status !== "idle" ? this.taskBlock(view) : "",
      view.needsYou ? this.needsBlock(view.needsYou) : "",
      view.steps.length ? this.stepsBlock(view.steps) : "",
      view.chat.length ? this.chatBlock() : "",
      view.error
        ? `<div class="error" role="alert">${esc(view.error)}${/settings/i.test(view.error) ? `<div class="row"><button class="btn" data-act="settings">${ICONS.settings}Open settings</button></div>` : ""}</div>`
        : "",
    ].join("");

    const newAnswer = this.shadow.querySelector<HTMLInputElement | HTMLTextAreaElement>("#hepi-answer");
    if (newAnswer && keepAnswer) newAnswer.value = keepAnswer;

    this.composer.disabled = busy || !hasApiKey;
    this.micBtn.disabled = busy || !hasApiKey || this.micState === "starting" || this.micState === "transcribing";
    // While Hepi works, the send button becomes Stop (Esc works too).
    this.sendBtn.disabled = !hasApiKey;
    this.sendBtn.type = busy ? "button" : "submit";
    this.sendBtn.dataset.act = busy ? "stop" : "";
    this.sendBtn.className = busy ? "btn stop" : "btn primary";
    this.sendBtn.setAttribute("aria-label", busy ? "Stop Hepi (Esc)" : "Send");
    this.sendBtn.title = busy ? "Stop (Esc)" : "Send";
    this.sendBtn.innerHTML = busy ? `${ICONS.stop}<span>Stop</span>` : ICONS.send;
    this.composer.placeholder = busy ? "Hepi is working…" : "Tell Hepi what to do…";

    const cost = view.costUsd + guide.costUsd;
    this.footer.querySelector(".meta")!.innerHTML = `${cost > 0 ? `<span title="Estimated cost so far">≈ $${cost.toFixed(cost < 0.1 ? 3 : 2)}</span>` : ""}
      <button class="btn link" data-act="log">Activity</button>`;

    // Announcements for screen readers.
    if (view.thinking && view.thinking !== this.lastAnnounced) {
      this.livePolite.textContent = view.thinking;
      this.lastAnnounced = view.thinking;
    }
    if (view.needsYou && view.needsYou.id !== this.lastNeedId) {
      this.lastNeedId = view.needsYou.id;
      this.liveAssertive.textContent = `Hepi needs you: ${needText(view.needsYou)}`;
      this.body.scrollTop = 0; // the card is at the top: make sure it's in view
      if (!this.isOpen) this.toggle(true);
      setTimeout(() => this.focusBest(), 50);
    }
    if (!view.needsYou) this.lastNeedId = "";
    // On a new page load during (or right after) a task, reopen so the user keeps seeing progress.
    if (this.firstRender && view.status !== "idle" && !this.isOpen) this.toggle(true);
    this.firstRender = false;
    this.placePanel();
  }

  /** Theme (system, light, dark) and "reduce transparency", from settings. */
  setAppearance(theme: "system" | "light" | "dark", reduceTransparency: boolean) {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      this.root.dataset.theme = theme === "dark" || (theme === "system" && mq.matches) ? "dark" : "light";
    };
    apply();
    mq.onchange = theme === "system" ? apply : null;
    this.root.dataset.rt = reduceTransparency ? "on" : "off";
  }

  highlight(el: HTMLElement | null, label: string) {
    this.ringTarget = el;
    const chip = this.ring.querySelector(".chip")!;
    chip.textContent = label;
    this.ring.classList.toggle("show", !!el && !!label);
    this.placeRing();
  }

  // ---------- Blocks ----------

  private setupNotice() {
    return `<div class="notice"><strong>Welcome to Hepi.</strong> Choose an AI in Settings to start: Claude, a free offline model (one click to install), or another AI service with your key.
      <div class="quick"><button class="btn primary" data-act="settings">${ICONS.settings}Open settings</button></div></div>`;
  }

  private guideBlock(g: GuideView) {
    const status =
      g.status === "thinking" ? "Looking at the page…"
      : g.status === "paused" ? "Paused to save cost"
      : g.status === "error" ? "Couldn't update"
      : g.updatedAt ? `Updated ${new Date(g.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : "Watching…";
    const suggestions = g.suggestions
      .map(
        (s) => `<li class="sugg"><span>${esc(s.text)}</span><span class="row">
          ${s.elementId ? `<button class="btn" data-act="show" data-el="${esc(s.elementId)}">Show me</button>` : ""}
          ${s.goal ? `<button class="btn primary" data-goal="${esc(s.goal)}">Do it</button>` : ""}</span></li>`,
      )
      .join("");
    return `<div class="guide" role="region" aria-label="Guide me">
      <div class="guide-head"><span class="eyebrow">${ICONS.eye}Guide me</span><span class="muted">${esc(status)}</span></div>
      ${g.summary ? `<p class="g-summary">${esc(g.summary)}</p>` : ""}
      ${g.prediction ? `<p class="g-pred"><strong>Likely next:</strong> ${esc(g.prediction)}</p>` : ""}
      ${suggestions ? `<ul class="suggs" aria-label="Suggestions">${suggestions}</ul>` : ""}
      ${g.status === "paused" ? `<div class="row"><button class="btn primary" data-act="guide-resume">Resume</button></div>` : ""}
      ${g.error ? `<p class="error">${esc(g.error)}</p>` : ""}
    </div>`;
  }

  /** On job pages: fit check, cover letter, save. Anywhere: a reminder about applications with no news. */
  private jobsBlock() {
    const job = this.jobHere();
    const due = this.applications.filter((a) => needsFollowUp(a)).length;
    const parts: string[] = [];
    if (job.isJob) {
      const saved = job.tracked
        ? `<button class="btn" disabled aria-disabled="true">${ICONS.check}${job.tracked.status === "saved" ? "Saved to your list" : `On your list: ${esc(STATUS_LABEL[job.tracked.status])}`}</button>`
        : `<button class="btn" data-act="save-job">${ICONS.doc}Save this job</button>`;
      parts.push(`<div class="jobs" role="group" aria-label="This job">
        <div class="eyebrow">${ICONS.form}This job</div>
        <div class="chips">
          <button class="btn" data-goal="Read this job posting and compare it with my profile. Tell me plainly how well I match: the requirements I clearly meet, the ones I don't or that my profile doesn't show, and what to highlight if I apply. Keep it short. Don't fill in or submit anything.">${ICONS.eye}How well do I fit?</button>
          <button class="btn primary" data-goal="Read this job description carefully, then tailor my CV to it using only my real experience. Once I've saved it, attach it to this page's CV upload field if there is one. Don't submit anything.">${ICONS.doc}Tailor my CV to this job</button>
          <button class="btn" data-goal="Write a cover letter for this job using only facts from my profile (ask me for anything important that's missing). Under 300 words, in my own natural voice, specific to this job. Show it in the chat for me to review. Don't type it anywhere or submit anything.">${ICONS.pen}Write a cover letter</button>
          ${saved}
        </div>
      </div>`);
    }
    if (due) {
      parts.unshift(`<div class="followup" role="status">
        <p>${due} job application${due === 1 ? " has" : "s have"} had no news for a week. A short follow-up can help.</p>
        <div class="row"><button class="btn primary" data-goal="${esc(followUpGoal(this.applications))}">Draft follow-ups</button>
        <button class="btn" data-act="see-applications">See my list</button></div>
      </div>`);
    }
    return parts.join("");
  }

  private idleBlock(guideOn = false) {
    return `${this.jobsBlock()}${guideOn ? "" : `<p class="intro">I can read and sum up pages, research a topic, fill in forms, fix your writing and listen to audio. Type or press the mic to talk. I'll ask before anything important.</p>`}
      <div class="chips">
        <button class="btn primary" data-goal="Fill in this form for me using my profile, page by page. Show me everything for review before it is submitted.">${ICONS.form}Fill this form</button>
        <button class="btn" data-goal="Find the text box I was writing in (or the main one on this page) and proofread it. Fix spelling, grammar and punctuation, keeping my meaning and tone, and show me the changes.">${ICONS.pen}Fix my writing</button>
        <button class="btn" data-goal="Find the audio or video on this page, listen to it and show me a transcript. Then ask me whether to type it somewhere.">${ICONS.ear}Transcribe audio</button>
        <button class="btn" data-goal="What is on this page? Give me a short summary of what I can do here.">${ICONS.eye}What's on this page?</button>
        <button class="btn" data-goal="Read this whole page and give me a detailed, well-organised summary: the gist first, then the important points, then what it means for me.">${ICONS.doc}Summarise page</button>
        <button class="btn" data-act="research">${ICONS.search}Research a topic</button>
      </div>`;
  }

  private taskBlock(v: TaskView) {
    const done = v.steps.filter((s) => s.status === "done").length;
    const total = v.steps.length;
    const running = v.status === "running";
    const statusText: Record<string, string> = {
      running: v.thinking || "Working…",
      waiting: "Waiting for you",
      done: "Done",
      stopped: "Stopped",
      error: "Something went wrong",
    };
    return `<div class="task">
      <div class="task-title">${esc(v.goal.length > 90 ? v.goal.slice(0, 89) + "…" : v.goal)}</div>
      <div class="task-sub"><span>${esc(statusText[v.status] ?? "")}</span><span>${v.pageCount > 1 ? `Page ${v.pageCount}` : ""}${total ? ` · ${done}/${total} steps` : ""}</span></div>
      ${running ? `<div class="progress indeterminate" role="progressbar" aria-label="Hepi is working"><i></i></div>` : ""}
      ${v.status === "done" || v.status === "stopped" || v.status === "error" ? `<div class="quick"><button class="btn" data-act="new">New task</button></div>` : ""}
    </div>`;
  }

  private needsBlock(n: NeedsYou) {
    const eyebrow = `<div class="eyebrow">${ICONS.attention}Needs you</div>`;
    switch (n.kind) {
      case "question":
        return `<div class="card" role="group" aria-label="Hepi has a question">${eyebrow}
          <label class="q" for="hepi-answer">${esc(n.question)}</label>
          <textarea class="input" id="hepi-answer" rows="2"></textarea>
          <div class="row"><button class="btn attention" data-act="answer" data-id="${n.id}">Answer</button>
          <button class="btn" data-act="skip" data-id="${n.id}">Skip this</button></div>
          <label class="remember"><input type="checkbox" id="hepi-remember" checked /> Remember this answer for next time</label>
        </div>`;
      case "approval":
        return `<div class="card" role="group" aria-labelledby="hepi-need-title">${eyebrow}
          <div class="q" id="hepi-need-title">${esc(n.title)}</div>
          ${n.detail ? `<div class="detail">${esc(n.detail)}</div>` : ""}
          ${n.review?.length ? this.reviewBlock(n.review) : ""}
          ${n.edits?.length ? this.editsBlock(n.edits) : ""}
          ${n.preview ? `<pre class="preview" tabindex="0" aria-label="Preview">${esc(n.preview)}</pre>` : ""}
          <div class="row"><button class="btn attention" data-act="approve" data-id="${n.id}">${esc(n.approveLabel ?? (n.edits?.length ? "Approve changes" : "Approve"))}</button>
          <button class="btn" data-act="deny" data-id="${n.id}">${esc(n.denyLabel ?? (n.edits?.length ? "Keep my text" : "Don't do it"))}</button></div>
        </div>`;
      case "upload":
        return `<div class="card" role="group" aria-label="File needed">${eyebrow}
          <div class="q">Please attach: ${esc(n.what)}</div>
          <div class="detail">Use the highlighted field on the page, then press Done.</div>
          <div class="row"><button class="btn attention" data-act="continue" data-id="${n.id}">Done</button>
          <button class="btn" data-act="skip" data-id="${n.id}">Skip</button></div>
        </div>`;
      case "handover":
        return `<div class="card" role="group" aria-label="Your turn">${eyebrow}
          <div class="q">Your turn</div>
          <div class="detail">${esc(n.reason)}</div>
          <div class="row"><button class="btn attention" data-act="continue" data-id="${n.id}">Continue</button></div>
        </div>`;
    }
  }

  private editsBlock(edits: TextEdit[]) {
    const items = edits
      .map(
        (e) => `<li><del><span class="sr">Remove: </span>${esc(e.find)}</del><span aria-hidden="true" class="arrow">→</span><ins><span class="sr">Add: </span>${esc(e.replace || "(nothing)")}</ins>${e.reason ? `<span class="why">${esc(e.reason)}</span>` : ""}</li>`,
      )
      .join("");
    return `<ol class="edits" tabindex="0" aria-label="Changes Hepi wants to make">${items}</ol>`;
  }

  private reviewBlock(fields: FilledField[]) {
    const pages = new Map<string, FilledField[]>();
    for (const f of fields) pages.set(f.page, [...(pages.get(f.page) ?? []), f]);
    let html = `<div class="review" tabindex="0" aria-label="Review what Hepi filled in">`;
    for (const [page, list] of pages) {
      html += `<h4>${esc(page)}</h4><dl>`;
      for (const f of list) {
        html += `<dt>${esc(f.label)}</dt><dd>${esc(f.value)}${f.aiWritten ? `<span class="ai">Written by Hepi, check it</span>` : ""}</dd>`;
      }
      html += `</dl>`;
    }
    html += `</div><div class="detail">You can still edit anything on the page before approving.</div>`;
    return html;
  }

  private stepsBlock(steps: StepItem[]) {
    const recent = steps.slice(-12);
    const word: Record<string, string> = { done: "Done", working: "Working", waiting: "Waiting", failed: "Failed", skipped: "Skipped" };
    return `<ol class="steps" aria-label="Steps">${recent
      .map(
        (s) => `<li class="step ${s.status}"${s.status === "working" ? ` aria-current="step"` : ""}><span class="icon" title="${word[s.status]}">${ICONS[s.status]}</span>
        <span><span class="sr-only">${word[s.status]}: </span><span class="label">${esc(s.label)}</span>${s.aiWritten ? `<span class="tag">written by Hepi</span>` : ""}
        ${s.detail ? `<div class="detail">${esc(s.detail.length > 160 ? s.detail.slice(0, 159) + "…" : s.detail)}</div>` : ""}</span></li>`,
      )
      .join("")}</ol>`;
  }

  /** Dictation state from the background: listening, turning speech into text, or done. */
  micUpdate(state: MicState, text?: string, note?: string, maxSeconds = 120) {
    this.micState = state;
    clearInterval(this.micTimer);
    const listening = state === "listening";
    this.micBtn.classList.toggle("on", listening);
    this.micBtn.setAttribute("aria-pressed", String(listening));
    this.micBtn.setAttribute("aria-label", listening ? "Stop talking and add the text" : "Talk: type by voice");
    this.micBtn.innerHTML = listening ? ICONS.stop : ICONS.mic;
    this.micBtn.disabled = state === "starting" || state === "transcribing" || this.composer.disabled;
    const show = (t: string) => {
      this.micNote.hidden = !t;
      this.micNote.textContent = t;
    };
    if (listening) {
      const started = Date.now();
      const tick = () => {
        const s = Math.floor((Date.now() - started) / 1000);
        const left = maxSeconds - s;
        show(`Listening… ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}${left <= 15 ? ` (stops in ${left}s)` : ""}. Press the button again when you're done.`);
      };
      tick();
      this.micTimer = setInterval(tick, 1000);
      this.toggle(true);
    } else if (state === "starting") show("Starting the microphone…");
    else show(note ?? "");
    if (text) {
      const cur = this.composer.value.trim();
      this.composer.value = cur ? `${cur} ${text}` : text;
      this.composer.focus();
      this.composer.setSelectionRange(this.composer.value.length, this.composer.value.length);
    }
  }

  private chatBlock() {
    return `<div class="chat" role="log" aria-label="Conversation">${this.view.chat
      .slice(-6)
      .map((c, i, all) =>
        c.from === "hepi"
          ? `<div class="msg hepi md">${renderMarkdown(c.text)}${
              c.text.length > 400 ? `<button class="btn copy" data-act="copy" data-i="${this.view.chat.length - all.length + i}">Copy</button>` : ""
            }</div>`
          : `<div class="msg ${c.from}">${esc(c.text)}</div>`,
      )
      .join("")}</div>`;
  }

  // ---------- Events ----------

  private startTask(goal: string) {
    this.send({ type: "start", goal });
  }

  private onClick(e: Event) {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-act], [data-goal]");
    if (!t) return;
    const goal = t.dataset.goal;
    if (goal) return this.startTask(goal);
    const id = t.dataset.id ?? "";
    switch (t.dataset.act) {
      case "minimise":
        return this.toggle(false);
      case "mic":
        if (this.micState === "listening") return this.send({ type: "mic", action: "stop" });
        if (this.micState === "idle") return this.send({ type: "mic", action: "start" });
        return;
      case "research":
        this.composer.value = "Research ";
        this.composer.focus();
        this.composer.setSelectionRange(this.composer.value.length, this.composer.value.length);
        return;
      case "copy": {
        const msg = this.view.chat[Number(t.dataset.i)];
        if (msg) void navigator.clipboard.writeText(plainText(msg.text)).then(() => (t.textContent = "Copied"));
        return;
      }
      case "settings":
        return this.send({ type: "openSettings" });
      case "save-job":
        return this.send({ type: "saveJob", url: location.href, title: document.title, heading: document.querySelector("h1")?.textContent?.trim() ?? "" });
      case "see-applications":
        return this.send({ type: "openSettings", section: "applications" });
      case "guide":
        return this.send({ type: "guide", on: !this.guide.on });
      case "guide-resume":
        return this.send({ type: "guide", on: true });
      case "show":
        return this.send({ type: "showSuggestion", elementId: t.dataset.el ?? "" });
      case "log":
        return this.send({ type: "openSettings", section: "log" });
      case "stop":
        return this.send({ type: "stop" });
      case "new":
        return this.send({ type: "stop" }), this.composer.focus();
      case "answer": {
        const box = this.shadow.querySelector<HTMLTextAreaElement>("#hepi-answer");
        const remember = this.shadow.querySelector<HTMLInputElement>("#hepi-remember")?.checked ?? false;
        const answer = box?.value.trim() ?? "";
        if (!answer) return box?.focus();
        return this.send({ type: "reply", needId: id, answer, remember });
      }
      case "skip":
        return this.send({ type: "reply", needId: id, answer: "", remember: false });
      case "approve":
        return this.send({ type: "approve", needId: id, approved: true });
      case "deny":
        return this.send({ type: "approve", needId: id, approved: false });
      case "continue":
        return this.send({ type: "continue", needId: id });
    }
  }

  private focusBest() {
    const target =
      this.shadow.querySelector<HTMLElement>("#hepi-answer") ??
      this.shadow.querySelector<HTMLElement>(".card .btn.attention") ??
      (!this.composer.disabled ? this.composer : null);
    target?.focus();
  }

  // ---------- Bubble dragging with springs ----------

  private setupDrag() {
    const b = this.bubble;
    let dragging = false;
    let moved = false;
    let grabX = 0;
    let grabY = 0;
    let history: { x: number; y: number; t: number }[] = [];

    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      b.setPointerCapture(e.pointerId);
      b.classList.add("pressed"); // feedback on press, not on release
      dragging = true;
      moved = false;
      // Grab from the current on-screen value (interrupts any running spring).
      this.sx.jump(this.sx.value);
      this.sy.jump(this.sy.value);
      grabX = e.clientX - this.sx.value;
      grabY = e.clientY - this.sy.value;
      history = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }];
    });
    b.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const x = e.clientX - grabX;
      const y = e.clientY - grabY;
      if (!moved && Math.hypot(x - this.sx.value, y - this.sy.value) < 4) return;
      moved = true;
      this.sx.jump(x);
      this.sy.jump(y);
      this.applyPosition();
      history.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
      if (history.length > 6) history.shift();
    });
    const end = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      b.classList.remove("pressed");
      if (!moved) {
        this.toggle();
        return;
      }
      const first = history[0];
      const last = history[history.length - 1];
      const dt = Math.max(1, last.t - first.t);
      const vx = ((last.x - first.x) / dt) * 1000;
      const vy = ((last.y - first.y) / dt) * 1000;
      this.snapToEdge(vx, vy, true);
      e.preventDefault();
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    b.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this.toggle();
      }
    });
  }

  private snapToEdge(vx: number, vy: number, animate: boolean) {
    const w = innerWidth;
    const h = innerHeight;
    const px = project(this.sx.value, vx);
    const py = project(this.sy.value, vy);
    const left = px + BUBBLE / 2 < w / 2;
    const tx = left ? EDGE : w - BUBBLE - EDGE;
    const ty = Math.min(Math.max(py, EDGE), h - BUBBLE - EDGE);
    if (!animate || reduceMotion()) {
      this.sx.jump(tx);
      this.sy.jump(ty);
      this.applyPosition();
    } else {
      this.sx.setTarget(tx, vx);
      this.sy.setTarget(ty, vy);
      this.animate();
    }
    this.savePosition(tx, ty);
  }

  private animate() {
    cancelAnimationFrame(this.raf);
    this.lastT = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.064, (now - this.lastT) / 1000);
      this.lastT = now;
      const a = this.sx.step(dt);
      const b = this.sy.step(dt);
      this.applyPosition();
      if (a || b) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private applyPosition() {
    this.bubble.style.transform = `translate(${this.sx.value}px, ${this.sy.value}px)`;
    this.placePanel();
  }

  private placePanel() {
    if (!this.panel) return;
    const w = Math.min(PANEL_W, innerWidth - 24);
    const onLeft = this.sx.value + BUBBLE / 2 < innerWidth / 2;
    const x = onLeft ? EDGE : innerWidth - w - EDGE;
    const panelH = this.panel.offsetHeight || 400;
    // Sit above the bubble if there's room, otherwise below it.
    let y = this.sy.value - panelH - 12;
    if (y < EDGE) y = Math.min(this.sy.value + BUBBLE + 12, innerHeight - panelH - EDGE);
    y = Math.max(EDGE, y);
    this.panel.style.left = `${x}px`;
    this.panel.style.top = `${y}px`;
  }

  private placeRing() {
    const el = this.ringTarget;
    if (!el || !el.isConnected) {
      this.ring.classList.remove("show");
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 4;
    Object.assign(this.ring.style, {
      left: `${r.left - pad}px`,
      top: `${r.top - pad}px`,
      width: `${r.width + pad * 2}px`,
      height: `${r.height + pad * 2}px`,
    });
    this.ring.classList.toggle("below", r.top < 40);
  }

  private loadPosition(): { x: number; y: number } {
    try {
      const saved = JSON.parse(sessionStorage.getItem("hepi-bubble") ?? "null");
      if (saved && typeof saved.side === "string") {
        return {
          x: saved.side === "left" ? EDGE : innerWidth - BUBBLE - EDGE,
          y: Math.min(Math.max(saved.y, EDGE), innerHeight - BUBBLE - EDGE),
        };
      }
    } catch {
      /* ignore */
    }
    return { x: innerWidth - BUBBLE - EDGE, y: innerHeight - BUBBLE - EDGE * 2 };
  }

  private savePosition(x: number, y: number) {
    try {
      sessionStorage.setItem("hepi-bubble", JSON.stringify({ side: x < innerWidth / 2 ? "left" : "right", y }));
    } catch {
      /* some sites block storage */
    }
  }
}

function modeHint(mode: ControlMode) {
  return mode === "watch" ? "Watch: Hepi only reads" : mode === "confirm" ? "Confirm: asks before clicks" : "Auto: asks before important actions";
}

function needText(n: NeedsYou) {
  switch (n.kind) {
    case "question":
      return n.question;
    case "approval":
      return n.title;
    case "upload":
      return `please attach ${n.what}`;
    case "handover":
      return n.reason;
  }
}
