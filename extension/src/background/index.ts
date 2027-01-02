// Background service worker: one Task and one Guide per tab, wired to that tab's frames.
import { companyFromUrl, needsFollowUp, newApplication, roleFromTitle, upsert as upsertApplication } from "../shared/applications";
import { getApplications, getSettings, saveSettings, setApplications } from "../shared/storage";
import { GUIDE_OFF, IDLE_VIEW, type ControlMode, type TaskView, type ToBackground } from "../shared/types";
import { Task } from "./agent";
import { DICTATION_MAX_SECONDS, micStart, micStop } from "./speech";
import { Guide } from "./guide";
import { lockedMessage, refreshPlan } from "./plan";

// Hepi Pro: read the plan file if one is due (does nothing unless the developer set one up).
void refreshPlan();
import { allowLocalServers, isReady } from "./providers";
import { attach, detach, joinId, page, post, resolveResponse } from "./tabs";

const tasks = new Map<number, Task>();
const guides = new Map<number, Guide>();
const connectedTabs = new Set<number>();
let mode: ControlMode = "confirm";
let hasApiKey = false;

async function refreshSettings() {
  const s = await getSettings();
  mode = s.mode;
  hasApiKey = isReady(s); // a Claude key, a local model, or another service set up
  // Only addresses on this computer are affected (see allowLocalServers); the settings page needs it to install models.
  await allowLocalServers([s.localUrl, s.speechUrl]).catch(() => {});
}
const ready = refreshSettings();

chrome.storage.onChanged.addListener((changes) => {
  if (changes.settings) void refreshSettings().then(() => connectedTabs.forEach(pushView));
});

function pushView(tabId: number) {
  const view: TaskView = tasks.get(tabId)?.view ?? IDLE_VIEW;
  const guide = guides.get(tabId)?.view ?? GUIDE_OFF;
  post(tabId, { type: "view", view: structuredClone(view), mode, hasApiKey, guide: structuredClone(guide) });
}

function guideFor(tabId: number) {
  let g = guides.get(tabId);
  if (!g) {
    g = new Guide(tabId, () => pushView(tabId), () => Boolean(tasks.get(tabId)?.active));
    guides.set(tabId, g);
  }
  return g;
}

function startTask(tabId: number, goal: string) {
  tasks.get(tabId)?.stop();
  const t = new Task(
    tabId,
    goal,
    (tk) => {
      pushView(tabId);
      if (!tk.active) guides.get(tabId)?.pageChanged(); // look again once the task is over
    },
    () => mode,
  );
  tasks.set(tabId, t);
  pushView(tabId);
  void t.run();
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "hepi") return;
  const tabId = port.sender?.tab?.id;
  const frameId = port.sender?.frameId ?? 0;
  if (tabId === undefined) return;

  attach(tabId, frameId, port, port.sender?.url ?? "");
  if (frameId === 0) connectedTabs.add(tabId);

  port.onMessage.addListener(async (msg: ToBackground) => {
    await ready;
    if (msg.type === "response") return resolveResponse(tabId, frameId, msg.requestId, msg.payload);
    if (msg.type === "pageChanged") return guides.get(tabId)?.pageChanged();
    if (msg.type === "keepalive") return;
    if (msg.type === "contextTask") {
      // From a right-click in any frame: element ids in the goal belong to that frame.
      const goal = msg.goal.replace(/\[(e\d+)\]/g, (_, id) => `[${joinId(frameId, id)}]`);
      startTask(tabId, goal);
      post(tabId, { type: "togglePanel", open: true });
      return;
    }
    if (frameId !== 0) return; // only the top frame's panel sends commands

    const task = tasks.get(tabId);
    guides.get(tabId)?.touch();
    switch (msg.type) {
      case "hello":
        pushView(tabId);
        guides.get(tabId)?.pageChanged(); // a new page loaded in this tab
        break;
      case "start":
        startTask(tabId, msg.goal);
        break;
      case "stop":
        if (task?.active) task.stop();
        else tasks.delete(tabId); // "New task" on a finished one clears it
        pushView(tabId);
        break;
      case "reply":
        task?.reply(msg.needId, msg.answer, msg.remember ?? false);
        break;
      case "approve":
        task?.approve(msg.needId, msg.approved);
        break;
      case "continue":
        task?.continueAfter(msg.needId);
        break;
      case "setMode":
        mode = msg.mode;
        await saveSettings({ mode: msg.mode });
        break;
      case "guide":
        guideFor(tabId).setOn(msg.on);
        break;
      case "showSuggestion":
        void page.act(tabId, { type: "highlight", id: msg.elementId, label: "Here" }).catch(() => {});
        setTimeout(() => void page.act(tabId, { type: "clearHighlight" }).catch(() => {}), 4000);
        break;
      case "mic":
        void dictation(tabId, msg.action);
        break;
      case "saveJob": {
        // Role from the page's main heading (job pages put the title there), else the tab title.
        const role = roleFromTitle(msg.heading.length > 2 && msg.heading.length < 120 ? msg.heading : msg.title);
        const job = newApplication({ company: companyFromUrl(msg.url), role, url: msg.url, source: "you", status: "saved" });
        await setApplications(upsertApplication(await getApplications(), job));
        break;
      }
      case "openSettings":
        if (msg.section) void chrome.tabs.create({ url: chrome.runtime.getURL(`options.html#${msg.section}`) });
        else void chrome.runtime.openOptionsPage();
        break;
    }
  });

  port.onDisconnect.addListener(() => {
    detach(tabId, frameId, port);
    if (frameId === 0) connectedTabs.delete(tabId);
  });
});

// ---------- Dictation (the microphone button in the chat box) ----------

let micTab: number | null = null;

async function dictation(tabId: number, action: "start" | "stop" | "cancel") {
  if (action === "start") {
    if (micTab !== null && micTab !== tabId) await dictation(micTab, "cancel");
    const locked = await lockedMessage("voice");
    if (locked) return post(tabId, { type: "mic", state: "idle", note: locked });
    micTab = tabId;
    post(tabId, { type: "mic", state: "starting" });
    const r = await micStart().catch((e: Error) => ({ ok: false as const, error: e.message }));
    if (!r.ok) {
      micTab = null;
      const note = "needsPermission" in r && r.needsPermission ? "Allow the microphone in the tab that just opened, then press the mic again." : r.error;
      post(tabId, { type: "mic", state: "idle", note });
      return;
    }
    post(tabId, { type: "mic", state: "listening", maxSeconds: DICTATION_MAX_SECONDS });
    return;
  }
  if (micTab !== tabId) return;
  micTab = null;
  const cancel = action === "cancel";
  if (!cancel) post(tabId, { type: "mic", state: "transcribing", note: "Turning your words into text…" });
  const s = await getSettings();
  const r = await micStop(s, cancel, (note) => post(tabId, { type: "mic", state: "transcribing", note })).catch((e: Error) => ({ ok: false as const, error: e.message }));
  if (cancel) return post(tabId, { type: "mic", state: "idle" });
  if (!r.ok) return post(tabId, { type: "mic", state: "idle", note: r.error });
  post(tabId, { type: "mic", state: "idle", text: r.text, note: r.text ? "" : "I didn't catch anything. Try again a little closer to the mic." });
}

chrome.runtime.onMessage.addListener((msg: { type?: string }) => {
  if (msg?.type === "micLimit" && micTab !== null) void dictation(micTab, "stop");
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (micTab === tabId) void dictation(tabId, "cancel");
  tasks.get(tabId)?.stop();
  tasks.delete(tabId);
  guides.get(tabId)?.setOn(false);
  guides.delete(tabId);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-panel") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) post(tab.id, { type: "togglePanel" });
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) post(tab.id, { type: "togglePanel" });
});

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "hepi-transcribe", title: "Transcribe with Hepi", contexts: ["audio", "video"] });
    chrome.contextMenus.create({ id: "hepi-proofread", title: "Fix my writing with Hepi", contexts: ["editable"] });
    chrome.contextMenus.create({ id: "hepi-natural", title: "Make it sound natural with Hepi", contexts: ["editable"] });
    chrome.contextMenus.create({ id: "hepi-summarise", title: "Summarise this page with Hepi", contexts: ["page"] });
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab?.id === undefined) return;
  if (info.menuItemId === "hepi-summarise") {
    void startTask(tab.id, "Read this whole page and give me a detailed, well-organised summary: the gist first, then the important points, then what it means for me.");
    return;
  }
  const action = info.menuItemId === "hepi-transcribe" ? "transcribe" : info.menuItemId === "hepi-proofread" ? "proofread" : info.menuItemId === "hepi-natural" ? "natural" : null;
  if (action) post(tab.id, { type: "contextMenu", action }, info.frameId ?? 0);
});

chrome.runtime.onInstalled.addListener(async (details) => {
  createMenus();
  if (details.reason === "install") await chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(createMenus);

// ---------- Follow-up reminder: a number on Hepi's toolbar icon ----------

async function updateFollowUpBadge() {
  const due = (await getApplications()).filter((a) => needsFollowUp(a)).length;
  await chrome.action.setBadgeBackgroundColor({ color: "#0F766E" });
  await chrome.action.setBadgeText({ text: due ? String(Math.min(due, 99)) : "" });
  await chrome.action.setTitle({ title: due ? `Hepi: ${due} job application${due === 1 ? "" : "s"} to follow up on (Alt+Shift+H)` : "Hepi (Alt+Shift+H)" });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.applications) void updateFollowUpBadge().catch(() => {});
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "follow-ups") void updateFollowUpBadge().catch(() => {});
});
void chrome.alarms.create("follow-ups", { periodInMinutes: 360 });
void updateFollowUpBadge().catch(() => {});
