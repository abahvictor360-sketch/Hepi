// Hepi Desktop: main process. Owns the floating window, tray, hotkeys, the agent and Guide me.
import { BrowserWindow, Menu, Notification, Tray, app, clipboard, dialog, globalShortcut, ipcMain, nativeImage, screen, shell } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AppState, BrowserEntry, BrowserSetupResult, ControlMode, Profile, TaskView, ToMain } from "../shared/types";
import { IDLE_VIEW } from "../shared/types";
import { MODELS, friendlyError, makeClient } from "./ai";
import { DesktopTask } from "./agent";
import { ScreenGuide } from "./guide";
import { makeInput } from "./input";
import { Plan } from "./plan";
import { followUpGoal, needsFollowUp, newApplication, toCsv, update as updateApplication, upsert as upsertApplication, type AppStatus } from "../shared/applications";
import { type Shot, capture, difference, fingerprint, zoom } from "./screen";
import { type Settings, Store } from "./store";
import { configureStoreIds, detectBrowsers, offerInBrowser, openExtensionsPage, prepareFolder, runningBrowsers, STORE_IDS, statusOf, type BrowserInfo } from "./browsers";
import { installHost, startLinkServer } from "./link";
import type { FromApp, ToApp } from "../shared/app-link";

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.env.HEPI_USER_DATA) app.setPath("userData", process.env.HEPI_USER_DATA);

const BUBBLE = 64;
const PANEL = { width: 400, height: 620 };
const MARGIN = 24;

if (!app.requestSingleInstanceLock()) app.quit();

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: Store;
let plan: Plan;
let open = false;
let task: DesktopTask<Shot> | null = null;
let view: TaskView = IDLE_VIEW;
let controlNote = "";
const input = makeInput(process.platform, () => {
  // Screenshots show the primary screen, so the mouse maps onto it (in X pixels), read fresh every move.
  if (!app.isReady()) return null;
  const d = screen.getPrimaryDisplay();
  const f = d.scaleFactor || 1;
  return { x: Math.round(d.bounds.x * f), y: Math.round(d.bounds.y * f), width: Math.round(d.bounds.width * f), height: Math.round(d.bounds.height * f) };
});
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("stopped"));
    });
  });

let guide: ScreenGuide;

function state(): AppState {
  return { view, guide: guide.view, settings: store.publicSettings(), controlNote, platform: process.platform, browserOffer };
}

// ---------- Hepi for your browser ----------

/** The browser extension that ships inside this app. */
const bundledExtension = () => (app.isPackaged ? path.join(process.resourcesPath, "extension") : path.join(here, "..", "..", "extension", "dist"));
/** Where it's copied for "Load unpacked"; the same folder every time, so the browser keeps finding it. */
const extensionFolder = () => path.join(app.getPath("userData"), "browser-extension");
let browsers: BrowserInfo[] = [];
let browserOffer = "";

function refreshBrowsers() {
  browsers = detectBrowsers();
  const missing = browsers.find((b) => !statusOf(b, extensionFolder()).added);
  const linked = (link?.clients() ?? 0) > 0; // the extension is talking to us, so it's in a browser
  browserOffer = linked || store.settings.browserSetupDismissed || !missing || browsers.some((b) => statusOf(b, extensionFolder()).added) ? "" : missing.name;
}

/**
 * When a browser opens and Hepi isn't in it yet, Hepi pops up with the offer (once per browser per
 * run, and never after "Not now"). Checks which browsers are running every few seconds.
 */
let wasRunning = new Set<string>();
const poppedFor = new Set<string>();
async function watchBrowsers() {
  // Never jump in front while Hepi is using the mouse and keyboard for a task.
  if (store.settings.browserSetupDismissed || task?.running) return;
  const now = await runningBrowsers(browsers).catch(() => new Set<string>());
  for (const id of now) {
    if (wasRunning.has(id) || poppedFor.has(id)) continue;
    const b = browsers.find((x) => x.id === id);
    if (!b || statusOf(b, extensionFolder()).added || (link?.clients() ?? 0) > 0) continue;
    poppedFor.add(id);
    browserOffer = b.name;
    setOpen(true);
    win?.show();
    win?.moveTop();
    push();
  }
  wasRunning = now;
}

// ---------- Link with Hepi in the browser ----------

let link: ReturnType<typeof startLinkServer> | null = null;
let linkTaskId = "";

async function startLink() {
  try {
    // An AppImage runs from a temporary mount that changes every start and vanishes when the app
    // quits, so the browser must start the AppImage file itself.
    const exe = process.env.APPIMAGE || process.execPath;
    const { secret, paths } = await installHost({
      userData: app.getPath("userData"),
      exe,
      appExe: app.isPackaged ? exe : "",
      storeIds: [STORE_IDS.chrome, STORE_IDS.edge],
    });
    link = startLinkServer(paths.socket, secret, app.getVersion(), onLinkMessage);
  } catch (e) {
    store.log("error", `Couldn't set up the link with the browser: ${(e as Error).message}`);
  }
}

function onLinkMessage(msg: ToApp, reply: (m: FromApp) => void) {
  if (browserOffer) {
    browserOffer = ""; // the extension is installed: no need to offer it
    push();
  }
  switch (msg.type) {
    case "deviceTask":
      void askThenRun(msg.id, String(msg.goal).slice(0, 2000), reply);
      return;
    case "stopTask":
      if (msg.id === askingId) askingId = "";
      if (msg.id === linkTaskId) task?.stop();
      return;
    case "getSetup":
      void shareSetup(reply);
      return;
  }
}

/** The browser task waiting for the person's answer on this computer, if any. */
let askingId = "";

/**
 * A task from the browser runs only after the person says yes here, in the app's own window.
 * The extension asks too, but anything that can reach the app through the browser link (for
 * example a copycat extension with Hepi's unpacked ID) must not be able to take over the mouse
 * and keyboard without the person seeing and approving the exact task on this computer.
 */
async function askThenRun(id: string, goal: string, reply: (m: FromApp) => void) {
  if (task?.running || askingId) return reply({ type: "taskUpdate", id, status: "error", text: "The Hepi app is busy with another task." });
  if (!goal.trim()) return reply({ type: "taskUpdate", id, status: "error", text: "No task was given." });
  askingId = id;
  reply({ type: "taskUpdate", id, status: "waiting", text: "Waiting for your OK in the Hepi app on your computer" });
  setOpen(true);
  win?.show();
  win?.focus();
  const r = await dialog.showMessageBox(win!, {
    type: "question",
    buttons: ["Let Hepi do it", "Don't do it"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    message: "Hepi in your browser asked the app to do this on your computer:",
    detail: `${goal}\n\nHepi will use your mouse and keyboard and show each step. Only say yes if you asked Hepi for this.`,
  });
  const stillWanted = askingId === id;
  askingId = "";
  if (!stillWanted) return; // stopped from the browser while the question was open
  if (r.response !== 0) return reply({ type: "taskUpdate", id, status: "error", text: "You said no in the Hepi app, so nothing was done on the computer." });
  if (task?.running) return reply({ type: "taskUpdate", id, status: "error", text: "The Hepi app is busy with another task." });
  const locked = await plan.locked("computer");
  if (locked) return reply({ type: "taskUpdate", id, status: "error", text: locked });
  linkTaskId = id;
  startTask(goal);
}

let sharePending = false;
async function shareSetup(reply: (m: FromApp) => void) {
  // One question at a time: a page can't stack up requests hoping one gets clicked through.
  if (sharePending) return reply({ type: "setup", ok: false, message: "Hepi is already asking about this." });
  sharePending = true;
  try {
    await askShare(reply);
  } finally {
    sharePending = false;
  }
}

async function askShare(reply: (m: FromApp) => void) {
  setOpen(true);
  const r = await dialog.showMessageBox(win!, {
    type: "question",
    buttons: ["Share", "Don't share"],
    defaultId: 1,
    cancelId: 1,
    message: "Share your profile and Claude key with Hepi in your browser?",
    detail: "They stay on this computer: the app hands them to Hepi's browser extension so you don't have to type them again.",
  });
  if (r.response !== 0) return reply({ type: "setup", ok: false, message: "You chose not to share." });
  const p = store.profile as unknown as Record<string, unknown>;
  const profile: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) if (typeof v === "string") profile[k] = v;
  reply({ type: "setup", ok: true, profile, claudeKey: store.settings.apiKey || undefined });
}

/** Sends the app's task progress to the extension that asked for it. */
function reportToBrowser(v: TaskView) {
  if (!linkTaskId || !link) return;
  const status = v.status === "idle" ? "running" : v.status;
  const text = status === "done" ? v.summary || "Done." : status === "error" ? v.error || "Something went wrong." : status === "stopped" ? "Stopped." : v.thinking || v.steps.at(-1)?.title || "Working…";
  link.broadcast({ type: "taskUpdate", id: linkTaskId, status, text });
  if (!["running", "waiting"].includes(status)) linkTaskId = "";
}

async function setUpBrowser(id: string): Promise<BrowserSetupResult> {
  const b = browsers.find((x) => x.id === id);
  if (!b) return { ok: false, message: "That browser isn't on this computer any more." };
  try {
    if (statusOf(b, extensionFolder()).route === "store") return { ok: true, message: await offerInBrowser(b) };
    const folder = prepareFolder(bundledExtension(), extensionFolder());
    openExtensionsPage(b);
    return {
      ok: true,
      folder,
      message: `${b.name} is opening its extensions page. Turn on "Developer mode", press "Load unpacked" and choose the Hepi folder.`,
    };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

function push() {
  win?.webContents.send("hepi:state", state());
}

/** Hepi's window as fractions of the primary screen, so actions never land on it. */
function ownWindow() {
  if (!win || !win.isVisible()) return undefined;
  const d = screen.getPrimaryDisplay().bounds;
  const b = win.getBounds();
  return { x0: (b.x - d.x) / d.width, y0: (b.y - d.y) / d.height, x1: (b.x + b.width - d.x) / d.width, y1: (b.y + b.height - d.y) / d.height };
}

// ---------- Window ----------

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    width: BUBBLE,
    height: BUBBLE,
    x: area.x + area.width - BUBBLE - MARGIN,
    y: area.y + area.height - BUBBLE - MARGIN,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: "Hepi",
    icon: path.join(here, "assets/icon.png"),
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.setAlwaysOnTop(true, "screen-saver"); // above full-screen apps too
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.once("ready-to-show", () => win?.showInactive());
  void win.loadFile(path.join(here, "renderer/index.html"));
}

/** Grow the window into the panel (or shrink back to the bubble), keeping the bubble's corner in place. */
function setOpen(next: boolean) {
  if (!win) return;
  open = next;
  const b = win.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  const size = next ? PANEL : { width: BUBBLE, height: BUBBLE };
  const right = b.x + b.width;
  const bottom = b.y + b.height;
  const x = Math.min(Math.max(area.x, right - size.width), area.x + area.width - size.width);
  const y = Math.min(Math.max(area.y, bottom - size.height), area.y + area.height - size.height);
  win.setBounds({ x, y, ...size });
  win.webContents.send("hepi:open", next);
  if (next) win.focus();
}

function moveBy(dx: number, dy: number) {
  if (!win) return;
  const b = win.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  const x = Math.min(Math.max(area.x, b.x + Math.round(dx)), area.x + area.width - b.width);
  const y = Math.min(Math.max(area.y, b.y + Math.round(dy)), area.y + area.height - b.height);
  win.setPosition(x, y);
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(here, "assets/tray.png"));
  tray = new Tray(img);
  tray.setToolTip("Hepi (Alt+Shift+H)");
  const menu = () =>
    Menu.buildFromTemplate([
      { label: open ? "Hide Hepi" : "Open Hepi", click: () => setOpen(!open) },
      { label: guide.view.on ? "Turn off Guide me" : "Guide me", click: () => guide.setOn(!guide.view.on) },
      { label: "Stop task (Alt+Shift+X)", enabled: Boolean(task?.running), click: () => task?.stop() },
      { type: "separator" },
      { label: "Quit Hepi", click: () => app.quit() },
    ]);
  tray.on("click", () => setOpen(!open));
  tray.on("right-click", () => tray?.popUpContextMenu(menu()));
  tray.setContextMenu(menu());
}

// ---------- Follow-up reminder ----------

function saveApps(list: typeof store.applications) {
  store.setApplications(list);
  checkFollowUps();
}

let lastNotice: Notification | null = null;

/** Opens Hepi on its settings, at the job applications. */
function showApplications() {
  setOpen(true);
  win?.webContents.send("hepi:show", "applications");
}

/**
 * Applications with no news for a week: said in the tray tooltip, and once a day in a system
 * notification (clicking it opens the list).
 */
function checkFollowUps() {
  const due = store.applications.filter((a) => needsFollowUp(a)).length;
  tray?.setToolTip(due ? `Hepi: ${due} job application${due === 1 ? "" : "s"} to follow up on (Alt+Shift+H)` : "Hepi (Alt+Shift+H)");
  const today = new Date().toDateString();
  if (!due || store.settings.followUpNoticeDay === today || !Notification.isSupported()) return;
  store.saveSettings({ followUpNoticeDay: today });
  const n = new Notification({
    title: "Time to follow up",
    body: `${due} job application${due === 1 ? " has" : "s have"} had no news for a week. Hepi can draft short follow-up emails for you to send.`,
  });
  n.on("click", showApplications);
  // Keep a reference: a notification that's garbage-collected loses its click handler.
  lastNotice = n;
  n.show();
}

// ---------- Tasks ----------

/** Starts a task once Hepi Pro's daily allowance allows it (always, unless the paywall is on). */
function startTask(goal: string) {
  if (task?.running) return;
  void (async () => {
    const over = await plan.useTask();
    if (task?.running) return;
    if (over) {
      view = { ...IDLE_VIEW, goal, status: "error", error: over, chat: [{ from: "user", text: goal }] };
      reportToBrowser(view);
      push();
      return;
    }
    runTask(goal);
  })();
}

function runTask(goal: string) {
  if (task?.running) return;
  task = new DesktopTask<Shot>(goal, {
    settings: () => store.settings,
    profile: () => store.profile,
    savedAnswers: () => store.savedAnswers,
    saveAnswer: (q, a) => store.saveAnswer(q, a),
    recordApplication: ({ company, role, url }) => {
      const a = newApplication({ company, role, url, source: "hepi" });
      if (!a.company && !a.role) return null;
      saveApps(upsertApplication(store.applications, a));
      return [a.role, a.company].filter(Boolean).join(" at ");
    },
    log: (k, t) => store.log(k, t),
    client: makeClient,
    computer: {
      input,
      capture: captureAndKeep,
      zoom,
      lastShot: () => lastShot,
      sleep,
      // After an approval the keyboard is still in Hepi's window: hand it back so typing reaches the app.
      beforeKeys: async () => {
        if (win?.isFocused()) {
          win.blur();
          await sleep(150);
        }
      },
    },
    ownWindow,
    mode: () => store.settings.mode,
    shotUrl: (s) => `data:image/jpeg;base64,${s.data}`,
    onChange: (v) => {
      view = v;
      reportToBrowser(v);
      if (v.need && !open) setOpen(true); // Hepi needs you: show the panel
      push();
      if (!["running", "waiting"].includes(v.status)) void guide.tick(true);
    },
  });
  view = task.view;
  push();
  void task.run();
}

// Track the latest full screenshot so action coordinates map to the right screen space.
let lastShot: Shot = { data: "", width: 1, height: 1, at: 0 };
const captureAndKeep = async () => (lastShot = await capture());

// ---------- IPC ----------

function handle(msg: ToMain) {
  guide.touch();
  switch (msg.type) {
    case "start":
      return startTask(msg.goal.trim());
    case "stop":
      return task?.stop();
    case "reset":
      if (task?.running) return;
      task = null;
      view = IDLE_VIEW;
      return push();
    case "reply":
      return task?.reply(msg);
    case "setMode":
      store.saveSettings({ mode: msg.mode });
      return push();
    case "guide":
      return guide.setOn(msg.on);
    case "expand":
      return setOpen(msg.open);
    case "moveBy":
      return moveBy(msg.dx, msg.dy);
    case "snap":
      return;
  }
}

function registerIpc() {
  ipcMain.on("hepi:send", (e, msg: ToMain) => {
    if (e.sender !== win?.webContents) return;
    handle(msg);
  });
  ipcMain.handle("hepi:state", () => state());
  ipcMain.handle("hepi:settings", () => ({ settings: store.publicSettings(), profile: store.profile, models: MODELS, log: store.logEntries.slice(-100).reverse() }));
  ipcMain.handle("hepi:saveSettings", (_e, patch: Partial<Settings>) => {
    const clean: Partial<Settings> = {};
    if (typeof patch.apiKey === "string") clean.apiKey = patch.apiKey.trim();
    if (typeof patch.model === "string" && MODELS.some((m) => m.id === patch.model)) clean.model = patch.model;
    if (patch.mode && ["watch", "confirm", "auto"].includes(patch.mode)) clean.mode = patch.mode as ControlMode;
    if (Number.isFinite(patch.taskBudgetUsd)) clean.taskBudgetUsd = Math.min(100, Math.max(0, Number(patch.taskBudgetUsd)));
    if (Number.isFinite(patch.guideIntervalSec)) clean.guideIntervalSec = Math.min(600, Math.max(10, Number(patch.guideIntervalSec)));
    store.saveSettings(clean);
    push();
    return store.publicSettings();
  });
  ipcMain.handle("hepi:saveProfile", (_e, p: Partial<Profile>) => {
    store.saveProfile(p);
    return store.profile;
  });
  ipcMain.handle("hepi:testKey", async () => {
    try {
      const s = store.settings;
      if (!s.apiKey) throw new Error("Enter your API key first.");
      await makeClient(s).messages.create({ model: s.model, max_tokens: 64, output_config: { effort: "low" }, messages: [{ role: "user", content: "Reply with the word OK." }] });
      return { ok: true, message: "Connected. Hepi is ready." };
    } catch (e) {
      return { ok: false, message: friendlyError(e) };
    }
  });
  ipcMain.handle("hepi:import", async () => {
    const pick = await dialog.showOpenDialog(win!, { title: "Import from Hepi for your browser", filters: [{ name: "Hepi export", extensions: ["json"] }], properties: ["openFile"] });
    if (pick.canceled || !pick.filePaths[0]) return { ok: false, message: "" };
    try {
      const r = store.importExtensionExport(readFileSync(pick.filePaths[0], "utf8"));
      checkFollowUps();
      const extra = [r.answers ? `${r.answers} saved answer${r.answers === 1 ? "" : "s"}` : "", r.applications ? `${r.applications} application${r.applications === 1 ? "" : "s"}` : ""].filter(Boolean);
      return { ok: true, message: `Imported your profile${extra.length ? ` and ${extra.join(" and ")}` : ""}.` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });
  // Job applications
  ipcMain.handle("hepi:applications", () => store.applications);
  ipcMain.handle("hepi:draftFollowUps", () => {
    if (!store.applications.some((a) => needsFollowUp(a))) return;
    startTask(followUpGoal(store.applications));
  });
  ipcMain.handle("hepi:addApplication", (_e, f: { company?: string; role?: string; url?: string }) => {
    const url = String(f?.url ?? "").trim();
    if (url && !/^https?:\/\//.test(url)) return "The link should start with https://";
    const a = newApplication({ company: String(f?.company ?? ""), role: String(f?.role ?? ""), url, source: "you" });
    if (!a.company && !a.role) return "Add the company or the job title.";
    saveApps(upsertApplication(store.applications, a));
    return null;
  });
  ipcMain.handle("hepi:updateApplication", (_e, id: string, patch: { status?: AppStatus; notes?: string }) => {
    saveApps(updateApplication(store.applications, String(id), { status: patch?.status, notes: typeof patch?.notes === "string" ? patch.notes : undefined }));
  });
  ipcMain.handle("hepi:removeApplication", (_e, id: string) => saveApps(store.applications.filter((a) => a.id !== String(id))));
  ipcMain.handle("hepi:exportApplications", async () => {
    const r = await dialog.showSaveDialog(win!, { title: "Save your applications", defaultPath: `hepi-applications-${new Date().toISOString().slice(0, 10)}.csv`, filters: [{ name: "Spreadsheet (CSV)", extensions: ["csv"] }] });
    if (r.canceled || !r.filePath) return "";
    writeFileSync(r.filePath, toCsv(store.applications));
    return r.filePath;
  });
  ipcMain.handle("hepi:browsers", (): BrowserEntry[] => {
    refreshBrowsers();
    push();
    return browsers.map((b) => statusOf(b, extensionFolder()));
  });
  ipcMain.handle("hepi:plan", async () => ({ possible: plan.possible, state: await plan.state(), usedToday: plan.usedToday() }));
  ipcMain.handle("hepi:activateLicense", (_e, token: string) => plan.activate(String(token ?? "").slice(0, 4000)));
  ipcMain.handle("hepi:removeLicense", () => plan.removeLicense());
  ipcMain.handle("hepi:setUpBrowser", (_e, id: string) => setUpBrowser(String(id)));
  ipcMain.handle("hepi:autoBrowserSetup", (_e, id: string) => {
    const b = browsers.find((x) => x.id === String(id));
    if (!b || task?.running) return;
    const folder = extensionFolder();
    clipboard.writeText(folder);
    // Hepi does the "Load unpacked" steps with the person watching; the same safety rules apply.
    startTask(
      `Add the Hepi extension to ${b.name}. Its extensions page (${b.extensionsPage}) should be open; if not, bring ${b.name} to the front and open it. ` +
        `Turn on "Developer mode" (a switch, usually top right), press "Load unpacked", and in the folder picker paste this folder address (it's on the clipboard), then choose Select Folder: ${folder} . ` +
        `Finish when Hepi shows in the list of extensions. Don't change any other browser setting.`,
    );
  });
  ipcMain.handle("hepi:showExtensionFolder", () => {
    if (existsSync(extensionFolder())) shell.showItemInFolder(path.join(extensionFolder(), "manifest.json"));
    clipboard.writeText(extensionFolder());
    return extensionFolder();
  });
  ipcMain.handle("hepi:dismissBrowserOffer", () => {
    store.saveSettings({ browserSetupDismissed: true });
    browserOffer = "";
    push();
  });
  ipcMain.handle("hepi:deleteAll", () => {
    task?.stop();
    store.deleteAll();
    view = IDLE_VIEW;
    push();
    return true;
  });
}

// ---------- Start ----------

app.on("second-instance", () => setOpen(true));
app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => {
  link?.close();
  globalShortcut.unregisterAll();
  input.close();
});

void app.whenReady().then(async () => {
  store = new Store();
  plan = new Plan(app.getPath("userData"));
  void plan.refresh();
  configureStoreIds(app.isPackaged ? path.join(process.resourcesPath, "store-ids.json") : path.join(here, "..", "store-ids.json"));
  refreshBrowsers();
  await startLink();
  setInterval(() => void watchBrowsers(), 4000);
  guide = new ScreenGuide({
    settings: () => store.settings,
    client: makeClient,
    capture,
    fingerprint,
    difference,
    log: (k, t) => store.log(k, t),
    onChange: () => push(),
    busy: () => Boolean(task?.running),
    locked: () => plan.locked("guide"),
  });
  registerIpc();
  createWindow();
  try {
    createTray();
  } catch {
    /* some Linux desktops have no tray; the hotkey still works */
  }
  globalShortcut.register("Alt+Shift+H", () => setOpen(!open));
  globalShortcut.register("Alt+Shift+X", () => task?.stop());
  checkFollowUps();
  setInterval(checkFollowUps, 6 * 60 * 60 * 1000).unref?.();
  controlNote = (await input.check()) ?? "";
  push();
});
