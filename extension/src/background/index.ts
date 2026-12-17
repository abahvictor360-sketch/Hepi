// Background service worker: one Task per tab, wired to that tab's content script.
import { getSettings, saveSettings } from "../shared/storage";
import { IDLE_VIEW, type ControlMode, type TaskView, type ToBackground } from "../shared/types";
import { Task } from "./agent";
import { attach, detach, post, resolveResponse } from "./tabs";

const tasks = new Map<number, Task>();
let mode: ControlMode = "confirm";
let hasApiKey = false;

async function refreshSettings() {
  const s = await getSettings();
  mode = s.mode;
  hasApiKey = Boolean(s.apiKey);
}
const ready = refreshSettings();

chrome.storage.onChanged.addListener((changes) => {
  if (changes.settings) {
    void refreshSettings().then(() => {
      for (const tabId of connectedTabs) pushView(tabId);
    });
  }
});

const connectedTabs = new Set<number>();

function pushView(tabId: number) {
  const view: TaskView = tasks.get(tabId)?.view ?? IDLE_VIEW;
  post(tabId, { type: "view", view: structuredClone(view), mode, hasApiKey });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "hepi") return;
  const tabId = port.sender?.tab?.id;
  if (tabId === undefined) return;

  attach(tabId, port);
  connectedTabs.add(tabId);

  port.onMessage.addListener(async (msg: ToBackground) => {
    await ready;
    const task = tasks.get(tabId);
    switch (msg.type) {
      case "hello":
        pushView(tabId);
        break;
      case "start": {
        task?.stop();
        const t = new Task(tabId, msg.goal, () => pushView(tabId), () => mode);
        tasks.set(tabId, t);
        pushView(tabId);
        void t.run();
        break;
      }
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
      case "response":
        resolveResponse(tabId, msg.requestId, msg.payload);
        break;
      case "openSettings":
        if (msg.section) void chrome.tabs.create({ url: chrome.runtime.getURL(`options.html#${msg.section}`) });
        else void chrome.runtime.openOptionsPage();
        break;
      case "keepalive":
        break;
    }
  });

  port.onDisconnect.addListener(() => {
    detach(tabId, port);
    connectedTabs.delete(tabId);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tasks.get(tabId)?.stop();
  tasks.delete(tabId);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-panel") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) post(tab.id, { type: "togglePanel" });
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) post(tab.id, { type: "togglePanel" });
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") await chrome.runtime.openOptionsPage();
});
