import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { STORE_IDS, browserCandidates, canUseStoreRoute, detectBrowsers, isAdded, prepareFolder, registryCommand, statusOf, type BrowserInfo } from "../../src/main/browsers";

const win = { platform: "win32" as const, home: "C:\\Users\\ada", env: { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local" } };

describe("finding browsers", () => {
  it("knows where Chrome, Edge and Brave live on Windows, with their registry keys", () => {
    const c = browserCandidates(win);
    expect(c.map((b) => b.id)).toEqual(["chrome", "edge", "brave"]);
    expect(c[0].exes).toContain("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
    expect(c[0].registryKey).toBe("HKCU\\Software\\Google\\Chrome\\Extensions");
    expect(c[1].extensionsPage).toBe("edge://extensions/");
    expect(c[2].userData).toBe("C:\\Users\\ada\\AppData\\Local\\BraveSoftware\\Brave-Browser\\User Data");
  });
  it("uses External Extensions folders on macOS", () => {
    const c = browserCandidates({ platform: "darwin", home: "/Users/ada", env: {} });
    expect(c[0].externalDir).toBe("/Users/ada/Library/Application Support/Google/Chrome/External Extensions");
    expect(c.every((b) => !b.registryKey)).toBe(true);
  });
  it("lists only browsers that are installed", () => {
    const found = detectBrowsers(win, (p) => p.endsWith("msedge.exe"));
    expect(found.map((b) => b.id)).toEqual(["edge"]);
    expect(found[0].exe).toBe("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
  });
});

describe("adding Hepi", () => {
  const chrome = (over: Partial<BrowserInfo> = {}): BrowserInfo => ({ ...browserCandidates(win)[0], exe: "chrome.exe", ...over });

  it("uses the folder route until Hepi is in the store", () => {
    STORE_IDS.chrome = "";
    expect(canUseStoreRoute(chrome())).toBe(false);
    expect(statusOf(chrome({ userData: "/nope" }), "/x").route).toBe("folder");
  });

  it("registers the store ID so the browser itself asks to add Hepi", () => {
    STORE_IDS.chrome = "abcdefghijklmnopabcdefghijklmnop";
    expect(canUseStoreRoute(chrome())).toBe(true);
    expect(registryCommand(chrome(), STORE_IDS.chrome)).toEqual([
      "add",
      "HKCU\\Software\\Google\\Chrome\\Extensions\\abcdefghijklmnopabcdefghijklmnop",
      "/v",
      "update_url",
      "/t",
      "REG_SZ",
      "/d",
      "https://clients2.google.com/service/update2/crx",
      "/f",
    ]);
    // Linux has no per-user route, so it stays on the folder route.
    const linux = { ...browserCandidates({ platform: "linux", home: "/home/ada", env: {} })[0], exe: "/usr/bin/google-chrome" };
    expect(canUseStoreRoute(linux)).toBe(false);
    STORE_IDS.chrome = "";
  });

  it("sees when Hepi is already added, from the store or from Hepi's folder", () => {
    const ud = mkdtempSync(path.join(tmpdir(), "ud-"));
    const folder = "C:\\Users\\ada\\AppData\\Roaming\\Hepi\\browser-extension";
    const b = chrome({ userData: ud });
    expect(isAdded(b, folder)).toBe(false);
    mkdirSync(path.join(ud, "Profile 2"), { recursive: true });
    writeFileSync(path.join(ud, "Profile 2", "Secure Preferences"), JSON.stringify({ extensions: { settings: { x: { path: folder } } } }));
    expect(isAdded(b, folder)).toBe(true);
    STORE_IDS.chrome = "abcdefghijklmnopabcdefghijklmnop";
    const ud2 = mkdtempSync(path.join(tmpdir(), "ud-"));
    mkdirSync(path.join(ud2, "Default", "Extensions", STORE_IDS.chrome), { recursive: true });
    expect(isAdded(chrome({ userData: ud2 }), folder)).toBe(true);
    STORE_IDS.chrome = "";
  });

  it("copies the bundled extension to a fixed folder, replacing an older copy", () => {
    const src = mkdtempSync(path.join(tmpdir(), "ext-"));
    writeFileSync(path.join(src, "manifest.json"), '{"name":"Hepi","version":"2"}');
    const dest = path.join(mkdtempSync(path.join(tmpdir(), "dst-")), "browser-extension");
    mkdirSync(dest);
    writeFileSync(path.join(dest, "old.js"), "old");
    prepareFolder(src, dest);
    expect(JSON.parse(readFileSync(path.join(dest, "manifest.json"), "utf8")).version).toBe("2");
    expect(() => readFileSync(path.join(dest, "old.js"))).toThrow();
    expect(() => prepareFolder(mkdtempSync(path.join(tmpdir(), "empty-")), dest)).toThrow(/isn't included/);
  });
});
