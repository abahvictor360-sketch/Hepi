// Hepi Desktop: main process. Owns the floating window, tray, hotkeys, the agent and Guide me.
import { BrowserWindow, Menu, Tray, app, clipboard, dialog, globalShortcut, ipcMain, nativeImage, screen, shell } from "electron";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AppState, BrowserEntry, BrowserSetupResult, ControlMode, Profile, TaskView, ToMain } from "../shared/types";
import { IDLE_VIEW } from "../shared/types";
import { MODELS, friendlyError, makeClient } from "./ai";
import { DesktopTask } from "./agent";
import { ScreenGuide } from "./guide";
import { makeInput } from "./input";
import { type Shot, capture, difference, fingerprint, zoom } from "./screen";
import { type Settings, Store } from "./store";
import { detectBrowsers, offerInBrowser, openExtensionsPage, prepareFolder, statusOf, type BrowserInfo } from "./browsers";

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.env.HEPI_USER_DATA) app.setPath("userData", process.env.HEPI_USER_DATA);

const BUBBLE = 64;
const PANEL = { width: 400, height: 620 };
const MARGIN = 24;

if (!app.requestSingleInstanceLock()) app.quit();

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: Store;
let open = false;
let task: DesktopTask<Shot> | null = null;
let view: TaskView = IDLE_VIEW;
let controlNote = "";
const input = makeInput();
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
  browserOffer = store.settings.browserSetupDismissed || !missing || browsers.some((b) => statusOf(b, extensionFolder()).added) ? "" : missing.name;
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

// ---------- Tasks ----------

function startTask(goal: string) {
  if (task?.running) return;
  task = new DesktopTask<Shot>(goal, {
    settings: () => store.settings,
    profile: () => store.profile,
    savedAnswers: () => store.savedAnswers,
    saveAnswer: (q, a) => store.saveAnswer(q, a),
    log: (k, t) => store.log(k, t),
    client: makeClient,
    computer: { input, capture: captureAndKeep, zoom, lastShot: () => lastShot, sleep },
    ownWindow,
    mode: () => store.settings.mode,
    shotUrl: (s) => `data:image/jpeg;base64,${s.data}`,
    onChange: (v) => {
      view = v;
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
      return { ok: true, message: `Imported your profile${r.answers ? ` and ${r.answers} saved answer${r.answers === 1 ? "" : "s"}` : ""}.` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });
  ipcMain.handle("hepi:browsers", (): BrowserEntry[] => {
    refreshBrowsers();
    push();
    return browsers.map((b) => statusOf(b, extensionFolder()));
  });
  ipcMain.handle("hepi:setUpBrowser", (_e, id: string) => setUpBrowser(String(id)));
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
  globalShortcut.unregisterAll();
  input.close();
});

void app.whenReady().then(async () => {
  store = new Store();
  refreshBrowsers();
  guide = new ScreenGuide({
    settings: () => store.settings,
    client: makeClient,
    capture,
    fingerprint,
    difference,
    log: (k, t) => store.log(k, t),
    onChange: () => push(),
    busy: () => Boolean(task?.running),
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
  controlNote = (await input.check()) ?? "";
  push();
});
