// Hepi Desktop panel. Renders the state the main process sends; sends back what the user does.
import { STATUSES, STATUS_LABEL, counts, summary as appSummary, needsFollowUp, type AppStatus, type Application } from "../shared/applications";
import { ICONS, MARK } from "../../../extension/src/content/icons";
import type { HepiApi } from "../preload";
import type { AppState, ControlMode, GuideView, Need, Profile, TaskView } from "../shared/types";

declare global {
  interface Window {
    hepi: HepiApi;
  }
}

const hepi = window.hepi;
const app = document.getElementById("app")!;

let state: AppState | null = null;
let open = false;
let tab: "assistant" | "settings" = "assistant";
const drafts: Record<string, string> = {}; // text the user is typing, kept across re-renders
let lastNeedId = "";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const MODES: { id: ControlMode; name: string; hint: string }[] = [
  { id: "watch", name: "Watch", hint: "Only looks and explains" },
  { id: "confirm", name: "Confirm", hint: "Asks before every click and keypress" },
  { id: "auto", name: "Auto", hint: "Works on its own; asks before important steps" },
];

// ---------- Rendering ----------

function render() {
  if (!state) return;
  const focusId = (document.activeElement as HTMLElement | null)?.id ?? "";
  if (!open) app.innerHTML = bubble(state);
  else app.innerHTML = panel(state);
  for (const [id, value] of Object.entries(drafts)) {
    const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
    if (el && el.value !== value) el.value = value;
  }
  if (focusId) document.getElementById(focusId)?.focus();
  drawPreview();
}

function bubble(s: AppState) {
  const need = Boolean(s.view.need);
  const busy = s.view.status === "running" || s.guide.status === "thinking";
  const label = need ? "Open Hepi: Hepi needs you" : busy ? "Open Hepi: working" : "Open Hepi";
  return `<button class="bubble ${need ? "attention" : ""} ${busy ? "busy" : ""}" id="bubble" aria-label="${label}" title="Hepi (Alt+Shift+H)">${MARK}<span class="badge"></span></button>`;
}

function panel(s: AppState) {
  const v = s.view;
  const busy = v.status === "running" || v.status === "waiting";
  return `<div class="panel" role="dialog" aria-label="Hepi assistant">
    <div class="head" id="head">
      <div class="logo">${MARK}<span>Hepi</span></div>
      <label class="visually-hidden" for="mode">Control mode</label>
      <select class="mode" id="mode" title="${esc(MODES.find((m) => m.id === s.settings.mode)?.hint ?? "")}">
        ${MODES.map((m) => `<option value="${m.id}" ${m.id === s.settings.mode ? "selected" : ""}>${m.name}</option>`).join("")}
      </select>
      <button class="icon-btn ${s.guide.on ? "on" : ""}" data-act="guide" aria-pressed="${s.guide.on}" aria-label="Guide me: watch my screen and suggest what to do" title="Guide me">${ICONS.eye}</button>
      <button class="icon-btn ${tab === "settings" ? "on" : ""}" data-act="settings" aria-pressed="${tab === "settings"}" aria-label="Settings" title="Settings">${ICONS.settings}</button>
      <button class="icon-btn" data-act="close" aria-label="Minimise Hepi" title="Minimise (Alt+Shift+H)">${ICONS.minimise}</button>
    </div>
    ${tab === "settings" ? `<div class="body settings" id="settingsBody"></div>` : `<div class="body" aria-live="polite">${assistant(s)}</div>`}
    ${tab === "settings" ? "" : `<div class="foot">${foot(v, busy, s)}</div>`}
  </div>`;
}

function assistant(s: AppState) {
  const v = s.view;
  const parts: string[] = [];
  if (!s.settings.hasApiKey) {
    parts.push(`<div class="notice warn"><p>Add your Claude API key to get started.</p><div class="row"><button class="btn primary" data-act="settings">Open settings</button></div></div>`);
  }
  if (s.controlNote) parts.push(`<div class="notice warn" role="note">${esc(s.controlNote)}</div>`);
  if (s.browserOffer && v.status === "idle" && !v.need) {
    parts.push(`<div class="notice offer" role="note" aria-labelledby="offerTitle">
      <p><strong id="offerTitle">Add Hepi to ${esc(s.browserOffer)}?</strong><br>Inside the browser, Hepi reads and sums up pages, researches, fills in forms and fixes your writing. It's included with this app, so there's nothing to download.</p>
      <div class="row"><button class="btn primary" data-act="browserSetup">Set it up</button><button class="btn" data-act="browserDismiss">Not now</button></div>
    </div>`);
  }
  if (v.need) parts.push(needCard(v.need));
  if (s.guide.on && v.status !== "running" && !v.need) parts.push(guideBlock(s.guide));
  if (v.status === "idle") {
    if (!s.guide.on) {
      parts.push(`<div class="notice">Hi! Tell me what to do on your computer, or press the eye and I'll watch your screen and suggest what to do. You stay in control: press Alt+Shift+X to stop me at any time.</div>`);
    }
    if (s.settings.hasApiKey) {
      parts.push(`<div class="row">
        <button class="btn" data-goal="What's on my screen? Explain it briefly.">What's on my screen?</button>
        ${s.guide.on ? "" : `<button class="btn" data-act="guide">Guide me</button>`}
      </div>`);
    }
  } else {
    parts.push(taskBlock(v));
  }
  return parts.join("");
}

function needCard(n: Need) {
  if (n.kind === "question") {
    return `<div class="card" role="alertdialog" aria-labelledby="needTitle">
      <span class="eyebrow">Needs you</span>
      <h2 id="needTitle">${esc(n.question)}</h2>
      <label class="visually-hidden" for="answer">Your answer</label>
      <textarea id="answer" rows="3"></textarea>
      <label class="radio"><input type="checkbox" id="remember" checked> Remember this answer</label>
      <div class="row"><button class="btn primary" data-act="answer">Answer</button><button class="btn" data-act="skip">Skip</button></div>
    </div>`;
  }
  return `<div class="card" role="alertdialog" aria-labelledby="needTitle" aria-describedby="needDetail">
    <span class="eyebrow">Approve?</span>
    <h2 id="needTitle">${esc(n.title)}</h2>
    <p id="needDetail">${esc(n.detail)}</p>
    ${n.shot ? `<canvas class="preview" id="preview" width="372" height="210" role="img" aria-label="${n.point ? "Close-up of where Hepi will act, marked with a ring" : "Your screen right now"}"></canvas>` : ""}
    <div class="row">
      <button class="btn primary" data-act="approve">Approve</button>
      ${n.canApproveAll ? `<button class="btn" data-act="approveAll" title="Don't ask again for clicks and typing in this task">Approve all</button>` : ""}
      <button class="btn" data-act="deny">No</button>
    </div>
  </div>`;
}

/** Draw a close-up around the point Hepi will act on, with a ring marking the spot. */
function drawPreview() {
  const c = document.getElementById("preview") as HTMLCanvasElement | null;
  const n = state?.view.need;
  if (!c || !n || n.kind !== "approval" || !n.shot) return;
  const img = new Image();
  img.onload = () => {
    const ctx = c.getContext("2d")!;
    const W = c.width;
    const H = c.height;
    ctx.clearRect(0, 0, W, H);
    if (!n.point) {
      const s = Math.min(W / img.width, H / img.height);
      ctx.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
      return;
    }
    // A region about a third of the screen wide, centred on the point.
    const rw = Math.min(img.width, Math.round(img.width / 3));
    const rh = Math.round((rw * H) / W);
    const px = n.point[0] * img.width;
    const py = n.point[1] * img.height;
    const sx = Math.min(Math.max(0, px - rw / 2), img.width - rw);
    const sy = Math.min(Math.max(0, py - rh / 2), img.height - rh);
    ctx.drawImage(img, sx, sy, rw, rh, 0, 0, W, H);
    const mx = ((px - sx) / rw) * W;
    const my = ((py - sy) / rh) * H;
    for (const [r, colour, width] of [[16, "#FFFFFF", 6], [16, "#C2410C", 3]] as const) {
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  };
  img.src = n.shot;
}

function guideBlock(g: GuideView) {
  const status =
    g.status === "thinking" ? "Looking at your screen…"
    : g.status === "paused" ? "Paused to save cost"
    : g.status === "error" ? "Couldn't update"
    : g.updatedAt ? `Updated ${new Date(g.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
    : "Watching…";
  return `<section class="guide" aria-label="Guide me">
    <div class="guide-head"><strong>${ICONS.eye}Guide me</strong><span class="muted">${esc(status)}</span></div>
    ${g.summary ? `<p>${esc(g.summary)}</p>` : ""}
    ${g.prediction ? `<p><strong>Likely next:</strong> ${esc(g.prediction)}</p>` : ""}
    ${g.suggestions.length ? `<ul class="suggs" aria-label="Suggestions">${g.suggestions
      .map((s) => `<li class="sugg"><span>${esc(s.text)}</span>${s.goal ? `<div class="row"><button class="btn primary" data-goal="${esc(s.goal)}">Do it</button></div>` : ""}</li>`)
      .join("")}</ul>` : ""}
    ${g.status === "paused" ? `<div class="row"><button class="btn primary" data-act="guideResume">Resume</button></div>` : ""}
    ${g.error ? `<p class="error">${esc(g.error)}</p>` : ""}
  </section>`;
}

function taskBlock(v: TaskView) {
  const status =
    v.status === "running" ? v.thinking ?? "Working…"
    : v.status === "waiting" ? "Waiting for you"
    : v.status === "done" ? "Done"
    : v.status === "stopped" ? "Stopped"
    : "Something went wrong";
  const icon = (st: string) => ICONS[st as keyof typeof ICONS] ?? ICONS.waiting;
  return `<div>
      <div class="task-goal">${esc(v.goal)}</div>
      <div class="status">${esc(status)}</div>
    </div>
    ${v.error ? `<p class="error" role="alert">${esc(v.error)}</p>` : ""}
    ${v.steps.length ? `<ol class="steps" aria-label="Steps">${v.steps
      .slice(-12)
      .map((st) => `<li class="${st.status}">${icon(st.status)}<div><div class="t">${esc(st.title)}</div>${st.detail ? `<div class="d">${esc(st.detail)}</div>` : ""}</div></li>`)
      .join("")}</ol>` : ""}
    <div class="chat">${v.chat.slice(-8).map((m) => `<div class="msg ${m.from}">${esc(m.text)}</div>`).join("")}</div>
    ${["done", "stopped", "error"].includes(v.status) ? `<div class="row"><button class="btn" data-act="newTask">New task</button></div>` : ""}`;
}

function foot(v: TaskView, busy: boolean, s: AppState) {
  const cost = v.costUsd + s.guide.costUsd;
  return `${busy
      ? `<button class="btn danger" data-act="stop">${ICONS.stop} Stop (Alt+Shift+X)</button>`
      : `<form class="composer" id="composer"><label class="visually-hidden" for="goal">Tell Hepi what to do</label><input type="text" id="goal" placeholder="Tell Hepi what to do…" autocomplete="off" ${s.settings.hasApiKey ? "" : "disabled"}><button class="btn primary send" aria-label="Send" ${s.settings.hasApiKey ? "" : "disabled"}>${ICONS.send}</button></form>`}
    <div class="row spread muted"><span>${esc(MODES.find((m) => m.id === s.settings.mode)?.hint ?? "")}</span><span>${cost > 0 ? `≈ $${cost.toFixed(cost < 0.1 ? 3 : 2)}` : ""}</span></div>`;
}

// ---------- Settings ----------

/** Job applications: what Hepi sent and what you added, with status, notes and follow-ups. */
function applicationsSection(all: Application[]): string {
  const summary = appSummary(all);
  const c = counts(all);
  const rows = all
    .map((a) => {
      const title = [a.role, a.company].filter(Boolean).join(" at ") || a.url || "Application";
      const link = /^https?:\/\//.test(a.url) ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(title)}</a>` : esc(title);
      return `<li class="app-item">
        <div class="row spread"><strong>${link}</strong><span class="muted">${new Date(a.appliedAt).toLocaleDateString()}${a.source === "hepi" ? " · by Hepi" : ""}${needsFollowUp(a) ? ` · <span class="badge">Follow up</span>` : ""}</span></div>
        <div class="row"><select data-app-status="${esc(a.id)}" aria-label="Status of ${esc(title)}">${STATUSES.map((s) => `<option value="${s}" ${s === a.status ? "selected" : ""}>${STATUS_LABEL[s]}</option>`).join("")}</select>
        <button class="btn" data-set="removeApp:${esc(a.id)}" aria-label="Remove ${esc(title)}">Remove</button></div>
        <textarea data-app-notes="${esc(a.id)}" aria-label="Notes for ${esc(title)}" placeholder="Notes: interview date, contact, salary…">${esc(a.notes)}</textarea>
      </li>`;
    })
    .join("");
  return `
    <h2 id="appsH">Job applications</h2>
    <p class="muted" role="status">${esc(summary)}</p>
    ${rows ? `<ul class="apps">${rows}</ul>` : ""}
    <div class="field"><label for="appCompany">Company</label><input id="appCompany" autocomplete="off"></div>
    <div class="field"><label for="appRole">Job title</label><input id="appRole" autocomplete="off"></div>
    <div class="field"><label for="appUrl">Link to the job (optional)</label><input id="appUrl" type="url" placeholder="https://"></div>
    ${c.followUp ? `<div class="notice"><p>${c.followUp} application${c.followUp === 1 ? " has" : "s have"} had no news for a week. A short follow-up can help.</p><div class="row"><button class="btn primary" data-set="draftFollowUps">Draft follow-ups</button></div></div>` : ""}
    <div class="row"><button class="btn primary" data-set="addApp">Add application</button>${all.length ? `<button class="btn" data-set="exportApps">Save as spreadsheet (CSV)</button>` : ""}</div>
    <p class="muted" id="appsStatus" role="status"></p>`;
}

/** Hepi Pro, only in builds that can have a paywall. */
function planSection(pro: Awaited<ReturnType<typeof hepi.plan>>): string {
  const st = pro.state;
  const status = !st.paywall
    ? "Everything in Hepi is included for everyone right now."
    : st.pro
      ? `You have Hepi Pro${st.license?.label ? ` (${st.license.label})` : ""}. Everything is included.`
      : `You're on the free plan${st.freeTasksPerDay ? `: ${pro.usedToday} of ${st.freeTasksPerDay} tasks used today` : ""}.${st.message ? ` ${st.message}` : ""}${st.licenseProblem ? ` ${st.licenseProblem}` : ""}`;
  return `
    <h2>Hepi Pro</h2>
    <p role="status">${esc(status)}</p>
    <div class="field"><label for="licenseKey">Licence key</label><textarea id="licenseKey" rows="3" spellcheck="false" placeholder="HEPI1.…"></textarea></div>
    <div class="row"><button class="btn primary" data-set="activateLicense">Use this key</button>${st.license ? `<button class="btn" data-set="removeLicense">Remove key</button>` : ""}${st.paywall && !st.pro && st.buyUrl ? `<a class="btn" href="${esc(st.buyUrl)}" target="_blank" rel="noopener noreferrer">Get Hepi Pro</a>` : ""}</div>
    <p class="muted" id="licenseStatus" role="status"></p>`;
}

async function renderSettings() {
  const box = document.getElementById("settingsBody");
  if (!box) return;
  const data = await hepi.settings();
  const pro = await hepi.plan();
  const apps = await hepi.applications();
  const p: Profile = data.profile;
  const st = data.settings;
  const f = (id: keyof Profile, label: string, type = "text") =>
    `<div class="field"><label for="p_${id}">${label}</label><input type="${type}" id="p_${id}" value="${esc(String(p[id] ?? ""))}"></div>`;
  box.innerHTML = `
    <h2>Claude API key</h2>
    <div class="field"><label for="apiKey">API key ${st.hasApiKey ? "(saved)" : ""}</label><input type="password" id="apiKey" placeholder="${st.hasApiKey ? "Saved. Paste a new key to replace it." : "sk-ant-…"}" autocomplete="off"></div>
    <div class="field"><label for="model">Model</label><select id="model">${data.models.map((m: { id: string; name: string }) => `<option value="${m.id}" ${m.id === st.model ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></div>
    <div class="row"><button class="btn primary" data-set="saveKey">Save</button><button class="btn" data-set="testKey">Test connection</button></div>
    <p class="muted" id="keyStatus" role="status">${st.hasApiKey && !st.keyStoredSecurely ? "This computer has no keychain, so the key is stored unencrypted in Hepi's settings file." : ""}</p>

    <h2 id="browserH" tabindex="-1">Hepi for your browser</h2>
    <p class="muted">The browser extension comes with this app. Add it to your browser to get Hepi inside web pages.</p>
    <ul class="browsers" id="browserList" aria-labelledby="browserH"><li class="muted">Looking for browsers…</li></ul>
    <div id="browserHelp"></div>
    <p class="muted" id="browserStatus" role="status"></p>

    <h2>Control</h2>
    <fieldset><legend>When Hepi uses your mouse and keyboard</legend>
      ${MODES.map((m) => `<label class="radio"><input type="radio" name="mode" value="${m.id}" ${m.id === st.mode ? "checked" : ""}> <span><strong>${m.name}</strong>: ${m.hint}</span></label>`).join("")}
    </fieldset>
    <div class="field"><label for="guideInterval">Guide me looks again at most every</label>
      <select id="guideInterval">${[15, 30, 60, 120].map((n) => `<option value="${n}" ${n === st.guideIntervalSec ? "selected" : ""}>${n < 60 ? `${n} seconds` : `${n / 60} minute${n > 60 ? "s" : ""}`}</option>`).join("")}</select></div>
    <div class="field"><label for="taskBudget">Ask me before one task costs more than (US$, 0 for no limit)</label>
      <input id="taskBudget" type="number" min="0" max="100" step="0.5" value="${st.taskBudgetUsd}"></div>
    <div class="row"><button class="btn primary" data-set="saveControl">Save</button></div>
    <p class="muted" id="controlStatus" role="status"></p>

    ${applicationsSection(apps)}
    <h2>My profile</h2>
    <p class="muted">Hepi fills things in from this. It never makes up facts.</p>
    <div class="row"><button class="btn" data-set="import">Import from Hepi for your browser…</button></div>
    ${f("fullName", "Full name")}${f("email", "Email", "email")}${f("phone", "Phone", "tel")}${f("city", "City")}${f("country", "Country")}
    <div class="field"><label for="p_cvText">Your CV</label><textarea id="p_cvText" rows="6">${esc(p.cvText)}</textarea></div>
    <div class="row"><button class="btn primary" data-set="saveProfile">Save profile</button></div>
    <p class="muted" id="profileStatus" role="status"></p>

    ${pro.possible ? planSection(pro) : ""}
    <h2>Activity</h2>
    <ol class="log" tabindex="0" aria-label="Recent activity">${data.log.map((e: { at: number; kind: string; text: string }) => `<li>${new Date(e.at).toLocaleTimeString()} · ${esc(e.kind)} · ${esc(e.text)}</li>`).join("")}</ol>
    <div class="row"><button class="btn" data-set="deleteAll">Delete all Hepi data</button></div>

    <h2>About Hepi</h2>
    <p>Hepi is a personal AI assistant that sits on top of your screen, explains what it sees and does tasks for you, while you stay in control.</p>
    <p>Made by <strong>letvicdoit</strong>: <a href="https://letvicdoit.com" target="_blank" rel="noopener noreferrer">letvicdoit.com</a></p>`;
  void renderBrowsers();
}

async function renderBrowsers() {
  const list = document.getElementById("browserList");
  if (!list) return;
  const found = await hepi.browsers();
  if (!found.length) {
    list.innerHTML = `<li class="muted">No Chrome, Edge or Brave found on this computer. Install one of them to use Hepi in web pages.</li>`;
    return;
  }
  list.innerHTML = found
    .map(
      (b) => `<li><span class="b-name">${esc(b.name)}</span>${
        b.added
          ? `<span class="ok">✓ Added</span>`
          : `<button class="btn primary" data-set="browser:${esc(b.id)}">Add to ${esc(b.name.replace(/^Google |^Microsoft /, ""))}</button>`
      }</li>`,
    )
    .join("");
}

async function settingsAction(act: string) {
  const say = (id: string, text: string, ok = true) => {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = text;
      el.className = ok ? "ok" : "err";
    }
  };
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? "";
  if (act.startsWith("removeApp:")) {
    if (!confirm("Remove this application from your list?")) return;
    await hepi.removeApplication(act.slice(10));
    return renderSettings();
  }
  if (act.startsWith("browser:")) {
    say("browserStatus", "Setting up…");
    const r = await hepi.setUpBrowser(act.slice(8));
    say("browserStatus", r.message, r.ok);
    const help = document.getElementById("browserHelp");
    if (help)
      help.innerHTML = r.folder
        ? `<ol class="steps-help">
            <li>In the extensions page that just opened, turn on <strong>Developer mode</strong> (top right).</li>
            <li>Press <strong>Load unpacked</strong>.</li>
            <li>Choose this folder: <code>${esc(r.folder)}</code></li>
            <li>Come back here and press <strong>Check again</strong>.</li>
          </ol>
          <div class="row"><button class="btn primary" data-set="browserAuto:${esc(act.slice(8))}">Let Hepi do the clicks</button><button class="btn" data-set="showFolder">Show the folder</button><button class="btn" data-set="checkBrowsers">Check again</button></div>
          <p class="hint">Hepi can do these steps for you while you watch. It uses your mouse and keyboard, and the folder address is already copied.</p>`
        : "";
    return;
  }
  if (act.startsWith("browserAuto:")) {
    await hepi.autoBrowserSetup(act.slice(12));
    tab = "assistant";
    render();
    return;
  }
  switch (act) {
    case "checkBrowsers":
      await renderBrowsers();
      return say("browserStatus", "Checked.");
    case "saveKey": {
      const patch: Record<string, unknown> = { model: val("model") };
      if (val("apiKey").trim()) patch.apiKey = val("apiKey").trim();
      await hepi.saveSettings(patch);
      return say("keyStatus", "Saved.");
    }
    case "testKey": {
      if (val("apiKey").trim()) await hepi.saveSettings({ apiKey: val("apiKey").trim(), model: val("model") });
      say("keyStatus", "Testing…");
      const r = await hepi.testKey();
      return say("keyStatus", r.message, r.ok);
    }
    case "activateLicense": {
      const problem = await hepi.activateLicense((document.getElementById("licenseKey") as HTMLTextAreaElement).value);
      await renderSettings();
      return say("licenseStatus", problem ?? "Licence key saved.", !problem);
    }
    case "removeLicense": {
      await hepi.removeLicense();
      await renderSettings();
      return say("licenseStatus", "Licence key removed.");
    }
    case "saveControl": {
      const mode = (document.querySelector('input[name="mode"]:checked') as HTMLInputElement | null)?.value;
      await hepi.saveSettings({ mode, guideIntervalSec: Number(val("guideInterval")), taskBudgetUsd: Number(val("taskBudget")) });
      return say("controlStatus", "Saved.");
    }
    case "saveProfile": {
      const keys: (keyof Profile)[] = ["fullName", "email", "phone", "city", "country", "cvText"];
      await hepi.saveProfile(Object.fromEntries(keys.map((k) => [k, val(`p_${k}`)])));
      return say("profileStatus", "Profile saved.");
    }
    case "import": {
      const r = await hepi.importExport();
      if (!r.message) return;
      await renderSettings();
      return say("profileStatus", r.message, r.ok);
    }
    case "showFolder": {
      const folder = await hepi.showExtensionFolder();
      return say("browserStatus", `Folder shown, and its location copied: ${folder}`);
    }
    case "addApp": {
      const problem = await hepi.addApplication({ company: val("appCompany"), role: val("appRole"), url: val("appUrl") });
      if (problem) return say("appsStatus", problem, false);
      await renderSettings();
      return say("appsStatus", "Added.");
    }
    case "draftFollowUps":
      tab = "assistant";
      render();
      return hepi.draftFollowUps();
    case "exportApps": {
      const where = await hepi.exportApplications();
      return where ? say("appsStatus", `Saved to ${where}.`) : undefined;
    }
    case "deleteAll":
      if (!confirm("Delete your API key, profile, saved answers and activity from Hepi Desktop? This can't be undone.")) return;
      await hepi.deleteAll();
      return renderSettings();
  }
}

// ---------- Events ----------

function startGoal(goal: string) {
  if (!goal.trim()) return;
  delete drafts.goal;
  tab = "assistant";
  hepi.send({ type: "start", goal });
}

app.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "goal" || t.id === "answer") drafts[t.id] = t.value;
});

app.addEventListener("submit", (e) => {
  e.preventDefault();
  startGoal((document.getElementById("goal") as HTMLInputElement).value);
});

app.addEventListener("change", (e) => {
  const t = e.target as HTMLSelectElement;
  if (t.id === "mode") hepi.send({ type: "setMode", mode: t.value as ControlMode });
  // Saved at once; the list redraws next time settings open, so nothing half-typed is lost.
  if (t.dataset.appStatus) void hepi.updateApplication(t.dataset.appStatus, { status: t.value as AppStatus });
  if (t.dataset.appNotes) void hepi.updateApplication(t.dataset.appNotes, { notes: (t as unknown as HTMLTextAreaElement).value });
});

app.addEventListener("click", (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>("[data-act],[data-goal],[data-set]");
  if (!t || dragged) return;
  // A Guide me suggestion: put its exact goal in the box, so the person sees what Hepi will do and presses Go.
  if (t.dataset.goal && t.closest(".sugg")) {
    tab = "assistant";
    drafts.goal = t.dataset.goal;
    render();
    const box = document.getElementById("goal") as HTMLInputElement | null;
    box?.focus();
    return;
  }
  if (t.dataset.goal) return startGoal(t.dataset.goal);
  if (t.dataset.set) return void settingsAction(t.dataset.set);
  const need = state?.view.need;
  switch (t.dataset.act) {
    case "guide":
      return hepi.send({ type: "guide", on: !state?.guide.on });
    case "guideResume":
      return hepi.send({ type: "guide", on: true });
    case "settings":
      tab = tab === "settings" ? "assistant" : "settings";
      render();
      if (tab === "settings") void renderSettings();
      return;
    case "close":
      return hepi.send({ type: "expand", open: false });
    case "browserSetup":
      tab = "settings";
      render();
      void renderSettings().then(() => document.getElementById("browserH")?.focus());
      return;
    case "browserDismiss":
      return void hepi.dismissBrowserOffer();
    case "stop":
      return hepi.send({ type: "stop" });
    case "newTask":
      return hepi.send({ type: "reset" });
    case "answer":
      if (need) {
        hepi.send({ type: "reply", id: need.id, answer: drafts.answer ?? "", remember: (document.getElementById("remember") as HTMLInputElement)?.checked });
        delete drafts.answer;
      }
      return;
    case "skip":
      if (need) hepi.send({ type: "reply", id: need.id, answer: "" });
      return;
    case "approve":
      if (need) hepi.send({ type: "reply", id: need.id, approved: true });
      return;
    case "approveAll":
      if (need) hepi.send({ type: "reply", id: need.id, approved: true, approveAll: true });
      return;
    case "deny":
      if (need) hepi.send({ type: "reply", id: need.id, approved: false });
      return;
  }
});

// Drag the bubble or the panel header to move Hepi. A press without movement is a click.
let drag: { x: number; y: number } | null = null;
let dragged = false;
app.addEventListener("pointerdown", (e) => {
  const handle = (e.target as HTMLElement).closest("#bubble, #head");
  if (!handle || (e.target as HTMLElement).closest("select, button:not(#bubble)")) return;
  drag = { x: e.screenX, y: e.screenY };
  dragged = false;
  (handle as HTMLElement).setPointerCapture(e.pointerId);
});
app.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.screenX - drag.x;
  const dy = e.screenY - drag.y;
  if (!dragged && Math.hypot(dx, dy) < 4) return;
  dragged = true;
  drag = { x: e.screenX, y: e.screenY };
  hepi.send({ type: "moveBy", dx, dy });
});
app.addEventListener("pointerup", (e) => {
  const wasBubble = (e.target as HTMLElement).closest("#bubble");
  const moved = dragged;
  drag = null;
  setTimeout(() => (dragged = false), 0);
  if (wasBubble && !moved) hepi.send({ type: "expand", open: true });
});
app.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && open) {
    if (state?.view.status === "running" || state?.view.status === "waiting") hepi.send({ type: "stop" });
    else hepi.send({ type: "expand", open: false });
  }
  if (e.key === "Enter" && (e.target as HTMLElement).id === "bubble") hepi.send({ type: "expand", open: true });
});

hepi.onState((s) => {
  state = s;
  const needId = s.view.need?.id ?? "";
  if (needId && needId !== lastNeedId) tab = "assistant";
  lastNeedId = needId;
  if (tab !== "settings") render();
});
hepi.onShow(async (section) => {
  tab = "settings";
  render();
  await renderSettings();
  document.getElementById(section === "applications" ? "appsH" : section)?.scrollIntoView({ block: "start" });
});
hepi.onOpen((o) => {
  open = o;
  render();
  if (o && tab === "settings") void renderSettings();
  if (o) (document.getElementById("goal") ?? document.getElementById("answer"))?.focus();
});
void hepi.state().then((s) => {
  state = s;
  render();
});
