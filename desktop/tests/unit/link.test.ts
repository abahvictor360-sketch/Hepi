import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hostLocations, hostManifest, hostPaths, installHost, launcherSource, startLinkServer } from "../../src/main/link";
import { runningBrowsers, configureStoreIds, STORE_IDS } from "../../src/main/browsers";
import { NATIVE_HOST, UNPACKED_EXTENSION_ID } from "../../src/shared/app-link";

const tmp = () => mkdtempSync(path.join(tmpdir(), "hepi-link-"));

describe("link setup", () => {
  it("both sides use the same protocol file", () => {
    const strip = (s: string) => s.replace(/^\/\/ Keep in step.*\n/, "");
    expect(strip(readFileSync("src/shared/app-link.ts", "utf8"))).toBe(readFileSync("../extension/src/shared/app-link.ts", "utf8"));
  });

  it("only lets Hepi's own extension start the relay", () => {
    const m = hostManifest("/x/launch.sh", ["abcdefghijklmnopabcdefghijklmnop", "not-an-id", ""]);
    expect(m.name).toBe(NATIVE_HOST);
    expect(m.allowed_origins).toEqual([`chrome-extension://${UNPACKED_EXTENSION_ID}/`, "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"]);
  });

  it("knows where each browser looks, on every system", () => {
    expect(hostLocations("win32").registry[0]).toBe(`HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST}`);
    expect(hostLocations("darwin", "/Users/a").dirs).toContain("/Users/a/Library/Application Support/Google/Chrome/NativeMessagingHosts");
    expect(hostLocations("linux", "/home/a", {}).dirs).toContain("/home/a/.config/chromium/NativeMessagingHosts");
    expect(hostPaths("C:\\data", "win32", "me").socket).toBe("\\\\.\\pipe\\hepi-link-me");
  });

  it("quotes paths safely in the launcher", () => {
    const p = hostPaths("/data/it's here", "linux");
    const sh = launcherSource("linux", "/opt/Hepi/hepi", p, "");
    expect(sh).toContain("ELECTRON_RUN_AS_NODE=1 exec '/opt/Hepi/hepi'");
    expect(sh).toContain(`'/data/it'\\''s here/browser-link/native-host.cjs'`);
    expect(launcherSource("win32", "C:\\Hepi\\Hepi.exe", hostPaths("C:\\d", "win32", "me"), "C:\\Hepi\\Hepi.exe")).toMatch(/^@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"C:\\Hepi\\Hepi\.exe" "C:\\d/);
  });

  it("registers with installed browsers only, keeps its secret private, and reuses it", async () => {
    const home = tmp();
    mkdirSync(path.join(home, ".config", "google-chrome"), { recursive: true });
    const data = tmp();
    const a = await installHost({ userData: data, exe: process.execPath, appExe: "", storeIds: [], platform: "linux", home, env: {} });
    expect(a.registered).toEqual([path.join(home, ".config", "google-chrome", "NativeMessagingHosts")]);
    const manifest = JSON.parse(readFileSync(path.join(a.registered[0], `${NATIVE_HOST}.json`), "utf8"));
    expect(manifest.path).toBe(a.paths.launcher);
    expect(existsSync(path.join(home, ".config", "chromium"))).toBe(false);
    expect(statSync(a.paths.secretFile).mode & 0o077).toBe(0);
    expect(statSync(a.paths.launcher).mode & 0o100).toBeTruthy();
    const b = await installHost({ userData: data, exe: process.execPath, appExe: "", storeIds: [], platform: "linux", home, env: {} });
    expect(b.secret).toBe(a.secret);
  });
});

// ---------- The relay, as the browser runs it ----------

function frame(obj: unknown) {
  const body = Buffer.from(JSON.stringify(obj));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

function relay(paths: ReturnType<typeof hostPaths>) {
  const child = spawn(process.execPath, [paths.script, paths.socket, paths.secretFile, ""]) as ChildProcessWithoutNullStreams;
  let buf = Buffer.alloc(0);
  const got: unknown[] = [];
  const waiters: (() => void)[] = [];
  child.stdout.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const n = buf.readUInt32LE(0);
      got.push(JSON.parse(buf.subarray(4, 4 + n).toString()));
      buf = buf.subarray(4 + n);
      waiters.splice(0).forEach((w) => w());
    }
  });
  const next = async (count: number) => {
    while (got.length < count) await new Promise<void>((r) => waiters.push(r));
    return got[count - 1];
  };
  return { child, send: (m: unknown) => child.stdin.write(frame(m)), next };
}

const kids: ChildProcessWithoutNullStreams[] = [];
const servers: { close(): void }[] = [];
afterEach(() => {
  kids.splice(0).forEach((k) => k.kill());
  servers.splice(0).forEach((s) => s.close());
});

describe("relay and app", () => {
  it("passes messages both ways once the secret checks out", async () => {
    const home = tmp();
    const { secret, paths } = await installHost({ userData: tmp(), exe: process.execPath, appExe: "", storeIds: [], platform: "linux", home, env: {} });
    const seen: unknown[] = [];
    const server = startLinkServer(paths.socket, secret, "9.9.9", (msg, reply) => {
      seen.push(msg);
      if (msg.type === "deviceTask") reply({ type: "taskUpdate", id: msg.id, status: "done", text: "Opened Notes." });
    });
    servers.push(server);
    await new Promise((r) => setTimeout(r, 100));
    const r = relay(paths);
    kids.push(r.child);
    r.send({ type: "hello", version: "0.1.0" });
    expect(await r.next(1)).toEqual({ type: "hello", app: true, version: "9.9.9", features: ["deviceTask", "setup"] });
    r.send({ type: "deviceTask", id: "t1", goal: "Open Notes" });
    expect(await r.next(2)).toEqual({ type: "taskUpdate", id: "t1", status: "done", text: "Opened Notes." });
    expect(seen).toEqual([{ type: "hello", version: "0.1.0" }, { type: "deviceTask", id: "t1", goal: "Open Notes" }]);
    expect(server.clients()).toBe(1);
  });

  it("refuses a connection without the right secret", async () => {
    const { paths } = await installHost({ userData: tmp(), exe: process.execPath, appExe: "", storeIds: [], platform: "linux", home: tmp(), env: {} });
    const seen: unknown[] = [];
    const server = startLinkServer(paths.socket, "a-different-secret-that-wont-match", "1", (m) => seen.push(m));
    servers.push(server);
    await new Promise((r) => setTimeout(r, 100));
    const r = relay(paths);
    kids.push(r.child);
    r.send({ type: "deviceTask", id: "x", goal: "rm -rf" });
    expect(await r.next(1)).toEqual({ type: "appClosed" });
    expect(seen).toEqual([]);
  });

  it("says when the app isn't running", async () => {
    const { paths } = await installHost({ userData: tmp(), exe: process.execPath, appExe: "", storeIds: [], platform: "linux", home: tmp(), env: {} });
    const r = relay(paths);
    kids.push(r.child);
    r.send({ type: "hello", version: "0.1.0" });
    expect(await r.next(1)).toEqual({ type: "appClosed" });
  });
});

describe("browser pop-up helpers", () => {
  it("finds running browsers in the process list", async () => {
    const node = { id: "chromium", name: "Node", exe: process.execPath } as never;
    const none = { id: "edge", name: "Nope", exe: "/nowhere/definitely-not-running-xyz" } as never;
    expect([...(await runningBrowsers([node, none]))]).toEqual(["chromium"]);
  });

  it("reads store IDs from a file once published, ignoring bad ones", () => {
    const f = path.join(tmp(), "ids.json");
    require("node:fs").writeFileSync(f, JSON.stringify({ chrome: "abcdefghijklmnopabcdefghijklmnop", edge: "bad" }));
    const before = { ...STORE_IDS };
    configureStoreIds(f);
    expect(STORE_IDS.chrome).toBe(before.chrome || "abcdefghijklmnopabcdefghijklmnop");
    expect(STORE_IDS.edge).toBe(before.edge);
    STORE_IDS.chrome = before.chrome;
  });
});
