// Setting up Hepi for your browser from the desktop app.
//
// The desktop app ships with the browser extension. Browsers don't let other programs install an
// extension silently, but Chrome, Edge and Brave have an official "external extensions" route: the app
// registers the extension's store ID, and the next time the browser starts it shows its own
// "Add Hepi?" prompt, which the person accepts or ignores. That route needs the extension to be listed
// in the Chrome Web Store (or Edge Add-ons). Until it is, or on Linux where the route needs admin rights,
// the app copies the extension to a fixed folder, opens the browser's extensions page and walks the
// person through "Load unpacked".
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export type BrowserId = "chrome" | "edge" | "brave" | "chromium";

/**
 * Store IDs, filled in once the extension is published: put them in store-ids.json (shipped next to
 * the app) and rebuild. Environment variables override them for testing.
 */
export const STORE_IDS: Record<"chrome" | "edge", string> = {
  chrome: process.env.HEPI_CHROME_EXTENSION_ID ?? "",
  edge: process.env.HEPI_EDGE_EXTENSION_ID ?? "",
};

const VALID_ID = /^[a-p]{32}$/;

export function configureStoreIds(file: string): void {
  try {
    const ids = JSON.parse(readFileSync(file, "utf8")) as Partial<Record<"chrome" | "edge", string>>;
    if (!STORE_IDS.chrome && VALID_ID.test(ids.chrome ?? "")) STORE_IDS.chrome = ids.chrome!;
    if (!STORE_IDS.edge && VALID_ID.test(ids.edge ?? "")) STORE_IDS.edge = ids.edge!;
  } catch {
    /* no file: not published yet */
  }
}

const LINUX_PROCESS_NAMES: Partial<Record<BrowserId, string[]>> = {
  chrome: ["chrome"],
  edge: ["msedge"],
  brave: ["brave"],
  chromium: ["chromium", "chromium-browser"],
};

/** Which of these browsers are running now (from the process list). */
export async function runningBrowsers(list: BrowserInfo[], platform: NodeJS.Platform = process.platform): Promise<Set<string>> {
  const out = new Set<string>();
  if (!list.length) return out;
  let names: string[];
  if (platform === "win32") {
    const { stdout } = await run("tasklist", ["/fo", "csv", "/nh"], { windowsHide: true, maxBuffer: 8_000_000 });
    names = stdout.split(/\r?\n/).map((l) => l.split('","')[0].replace(/^"/, "").toLowerCase());
  } else {
    const { stdout } = await run("ps", ["-A", "-o", "comm="], { maxBuffer: 8_000_000 });
    names = stdout.split("\n").map((l) => l.trim().toLowerCase());
  }
  for (const b of list) {
    const exe = path.basename(b.exe).toLowerCase();
    // On Linux the detected exe is a launcher script (google-chrome, microsoft-edge…) and the running
    // process has another name; the process list also cuts names to 15 characters.
    const wanted = platform === "linux" ? [exe, ...(LINUX_PROCESS_NAMES[b.id] ?? [])].map((w) => w.slice(0, 15)) : [exe];
    if (names.some((n) => wanted.some((w) => n === w || n.endsWith(`/${w}`) || path.basename(n) === w))) out.add(b.id);
  }
  return out;
}

const CHROME_UPDATE_URL = "https://clients2.google.com/service/update2/crx";
const EDGE_UPDATE_URL = "https://edge.microsoft.com/extensionwebstorebase/v1/crx";

export interface BrowserInfo {
  id: BrowserId;
  name: string;
  exe: string;
  userData: string; // profile folder
  extensionsPage: string;
  /** Windows registry key for external extensions, or "" when not on Windows. */
  registryKey: string;
  /** macOS folder for external extension files, or "" when not on macOS. */
  externalDir: string;
}

export interface BrowserStatus {
  id: BrowserId;
  name: string;
  added: boolean;
  /** "store": the browser will ask to add Hepi next time it starts. "folder": guided Load unpacked. */
  route: "store" | "folder";
}

interface Env {
  platform: NodeJS.Platform;
  home: string;
  env: NodeJS.ProcessEnv;
}

const here = (): Env => ({ platform: process.platform, home: homedir(), env: process.env });

/** Where each supported browser lives on this kind of computer. */
export function browserCandidates(e: Env = here()): (Omit<BrowserInfo, "exe"> & { exes: string[] })[] {
  const { platform, home, env } = e;
  if (platform === "win32") {
    const pf = env.ProgramFiles ?? "C:\\Program Files";
    const pf86 = env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const local = env.LOCALAPPDATA ?? path.win32.join(home, "AppData", "Local");
    const j = path.win32.join;
    return [
      { id: "chrome", name: "Google Chrome", exes: [j(pf, "Google\\Chrome\\Application\\chrome.exe"), j(pf86, "Google\\Chrome\\Application\\chrome.exe"), j(local, "Google\\Chrome\\Application\\chrome.exe")], userData: j(local, "Google\\Chrome\\User Data"), extensionsPage: "chrome://extensions/", registryKey: "HKCU\\Software\\Google\\Chrome\\Extensions", externalDir: "" },
      { id: "edge", name: "Microsoft Edge", exes: [j(pf86, "Microsoft\\Edge\\Application\\msedge.exe"), j(pf, "Microsoft\\Edge\\Application\\msedge.exe")], userData: j(local, "Microsoft\\Edge\\User Data"), extensionsPage: "edge://extensions/", registryKey: "HKCU\\Software\\Microsoft\\Edge\\Extensions", externalDir: "" },
      { id: "brave", name: "Brave", exes: [j(pf, "BraveSoftware\\Brave-Browser\\Application\\brave.exe"), j(pf86, "BraveSoftware\\Brave-Browser\\Application\\brave.exe"), j(local, "BraveSoftware\\Brave-Browser\\Application\\brave.exe")], userData: j(local, "BraveSoftware\\Brave-Browser\\User Data"), extensionsPage: "brave://extensions/", registryKey: "HKCU\\Software\\BraveSoftware\\Brave-Browser\\Extensions", externalDir: "" },
    ];
  }
  if (platform === "darwin") {
    const sup = path.join(home, "Library", "Application Support");
    return [
      { id: "chrome", name: "Google Chrome", exes: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"], userData: path.join(sup, "Google", "Chrome"), extensionsPage: "chrome://extensions/", registryKey: "", externalDir: path.join(sup, "Google", "Chrome", "External Extensions") },
      { id: "edge", name: "Microsoft Edge", exes: ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"], userData: path.join(sup, "Microsoft Edge"), extensionsPage: "edge://extensions/", registryKey: "", externalDir: path.join(sup, "Microsoft Edge", "External Extensions") },
      { id: "brave", name: "Brave", exes: ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"], userData: path.join(sup, "BraveSoftware", "Brave-Browser"), extensionsPage: "brave://extensions/", registryKey: "", externalDir: path.join(sup, "BraveSoftware", "Brave-Browser", "External Extensions") },
    ];
  }
  const cfg = env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  const bins = (names: string[]) => names.flatMap((n) => ["/usr/bin/", "/usr/local/bin/", "/snap/bin/", "/opt/google/chrome/"].map((d) => d + n));
  return [
    { id: "chrome", name: "Google Chrome", exes: bins(["google-chrome", "google-chrome-stable"]), userData: path.join(cfg, "google-chrome"), extensionsPage: "chrome://extensions/", registryKey: "", externalDir: "" },
    { id: "edge", name: "Microsoft Edge", exes: bins(["microsoft-edge", "microsoft-edge-stable"]), userData: path.join(cfg, "microsoft-edge"), extensionsPage: "edge://extensions/", registryKey: "", externalDir: "" },
    { id: "brave", name: "Brave", exes: bins(["brave-browser", "brave"]), userData: path.join(cfg, "BraveSoftware", "Brave-Browser"), extensionsPage: "brave://extensions/", registryKey: "", externalDir: "" },
    { id: "chromium", name: "Chromium", exes: bins(["chromium", "chromium-browser"]), userData: path.join(cfg, "chromium"), extensionsPage: "chrome://extensions/", registryKey: "", externalDir: "" },
  ];
}

export function detectBrowsers(e: Env = here(), exists: (p: string) => boolean = existsSync): BrowserInfo[] {
  const out: BrowserInfo[] = [];
  const list = browserCandidates(e);
  // Automated tests point this at a stand-in browser; never set in normal use.
  if (e.env.HEPI_TEST_BROWSER && e.env.HEPI_TEST_BROWSER_DATA)
    list.push({ id: "chromium", name: "Chromium", exes: [e.env.HEPI_TEST_BROWSER], userData: e.env.HEPI_TEST_BROWSER_DATA, extensionsPage: "chrome://extensions/", registryKey: "", externalDir: "" });
  for (const c of list) {
    const exe = c.exes.find(exists);
    if (exe) out.push({ ...c, exe });
  }
  return out;
}

/** The store ID this browser installs Hepi from, or "" if there's none yet. */
export function storeIdFor(b: BrowserInfo): string {
  if (b.id === "edge") return STORE_IDS.edge || STORE_IDS.chrome; // Edge can also install from the Chrome Web Store
  return STORE_IDS.chrome;
}

/** Can the app ask this browser to offer Hepi by itself (no admin rights needed)? */
export function canUseStoreRoute(b: BrowserInfo): boolean {
  return Boolean(storeIdFor(b) && (b.registryKey || b.externalDir));
}

function profiles(userData: string): string[] {
  try {
    return readdirSync(userData).filter((d) => d === "Default" || /^Profile \d+$/.test(d));
  } catch {
    return [];
  }
}

/** Is Hepi already in this browser, from the store or loaded from Hepi's folder? */
export function isAdded(b: BrowserInfo, unpackedDir: string): boolean {
  const id = storeIdFor(b);
  const needle = JSON.stringify(unpackedDir).slice(1, -1); // as the path appears inside the browser's JSON
  for (const p of profiles(b.userData)) {
    if (id && existsSync(path.join(b.userData, p, "Extensions", id))) return true;
    for (const f of ["Secure Preferences", "Preferences"]) {
      try {
        if (readFileSync(path.join(b.userData, p, f), "utf8").includes(needle)) return true;
      } catch {
        /* no such file */
      }
    }
  }
  return false;
}

export function statusOf(b: BrowserInfo, unpackedDir: string): BrowserStatus {
  return { id: b.id, name: b.name, added: isAdded(b, unpackedDir), route: canUseStoreRoute(b) ? "store" : "folder" };
}

/** The command that registers Hepi with the browser on Windows (exported for tests). */
export function registryCommand(b: BrowserInfo, id: string): string[] {
  const url = b.id === "edge" && STORE_IDS.edge ? EDGE_UPDATE_URL : CHROME_UPDATE_URL;
  return ["add", `${b.registryKey}\\${id}`, "/v", "update_url", "/t", "REG_SZ", "/d", url, "/f"];
}

/**
 * Registers Hepi's store ID so the browser itself asks "Add Hepi?" the next time it starts.
 * Also opens the store page in that browser, so the person can add it right away.
 */
export async function offerInBrowser(b: BrowserInfo): Promise<string> {
  const id = storeIdFor(b);
  if (!id) throw new Error("Hepi isn't in the browser's store yet.");
  if (b.registryKey) {
    await run("reg", registryCommand(b, id), { windowsHide: true });
  } else if (b.externalDir) {
    mkdirSync(b.externalDir, { recursive: true });
    const url = b.id === "edge" && STORE_IDS.edge ? EDGE_UPDATE_URL : CHROME_UPDATE_URL;
    writeFileSync(path.join(b.externalDir, `${id}.json`), JSON.stringify({ external_update_url: url }));
  }
  const page = b.id === "edge" && STORE_IDS.edge ? `https://microsoftedge.microsoft.com/addons/detail/${id}` : `https://chromewebstore.google.com/detail/${id}`;
  openIn(b, page);
  return `${b.name} will ask you to add Hepi. If it's open, the store page is showing now: press "Add to ${b.name.replace(/^Google |^Microsoft /, "")}". Otherwise you'll see the question next time you open it.`;
}

/** Copies the bundled extension to a folder that stays put across app updates. */
export function prepareFolder(bundledDir: string, targetDir: string): string {
  if (!existsSync(path.join(bundledDir, "manifest.json"))) throw new Error("The browser extension isn't included in this copy of Hepi.");
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });
  cpSync(bundledDir, targetDir, { recursive: true });
  return targetDir;
}

/** Opens the browser's extensions page so the person can "Load unpacked" from Hepi's folder. */
export function openExtensionsPage(b: BrowserInfo): void {
  openIn(b, b.extensionsPage);
}

function openIn(b: BrowserInfo, url: string) {
  execFile(b.exe, [url], { windowsHide: false }, () => {
    /* the browser keeps running after this returns; errors show up as "nothing opened" */
  });
}
