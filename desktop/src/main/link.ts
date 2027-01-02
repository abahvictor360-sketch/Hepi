// The link with Hepi in the browser (Chrome "native messaging").
//
// The browser starts a tiny relay program when the extension connects. The relay talks to this app
// over a local socket that only this user can reach, and adds a secret from its own (user-only) folder
// so the app knows the connection came through the browser's relay. The browser only lets Hepi's own
// extension start the relay (allowed_origins in the host manifest).
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NATIVE_HOST, UNPACKED_EXTENSION_ID, type FromApp, type ToApp } from "../shared/app-link";

const run = promisify(execFile);

export interface HostPaths {
  dir: string; // the app's own folder for the relay (inside the user's app data)
  socket: string;
  script: string;
  launcher: string;
  manifest: string;
  secretFile: string;
}

export function hostPaths(userData: string, platform: NodeJS.Platform = process.platform, user = safeUser()): HostPaths {
  const dir = path.join(userData, "browser-link");
  const j = platform === "win32" ? path.win32.join : path.join;
  return {
    dir,
    // Windows uses a named pipe; macOS and Linux a socket file in the user's own folder.
    socket: platform === "win32" ? `\\\\.\\pipe\\hepi-link-${user}` : j(dir, "link.sock"),
    script: j(dir, "native-host.cjs"),
    launcher: j(dir, platform === "win32" ? "hepi-native-host.cmd" : "hepi-native-host.sh"),
    manifest: j(dir, `${NATIVE_HOST}.json`),
    secretFile: j(dir, "secret"),
  };
}

function safeUser(): string {
  try {
    return userInfo().username.replace(/[^\w.-]/g, "_") || "user";
  } catch {
    return "user";
  }
}

/** Where each browser looks for native messaging hosts (folders on macOS/Linux, registry keys on Windows). */
export function hostLocations(platform: NodeJS.Platform = process.platform, home = homedir(), env: NodeJS.ProcessEnv = process.env): { dirs: string[]; registry: string[] } {
  if (platform === "win32")
    return {
      dirs: [],
      registry: ["Google\\Chrome", "Microsoft\\Edge", "BraveSoftware\\Brave-Browser", "Chromium"].map((b) => `HKCU\\Software\\${b}\\NativeMessagingHosts\\${NATIVE_HOST}`),
    };
  if (platform === "darwin") {
    const sup = path.join(home, "Library", "Application Support");
    return { dirs: ["Google/Chrome", "Microsoft Edge", "BraveSoftware/Brave-Browser", "Chromium"].map((b) => path.join(sup, b, "NativeMessagingHosts")), registry: [] };
  }
  const cfg = env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  return { dirs: ["google-chrome", "microsoft-edge", "BraveSoftware/Brave-Browser", "chromium"].map((b) => path.join(cfg, b, "NativeMessagingHosts")), registry: [] };
}

export function hostManifest(launcher: string, storeIds: string[]): Record<string, unknown> {
  const ids = [UNPACKED_EXTENSION_ID, ...storeIds.filter((x) => /^[a-p]{32}$/.test(x))];
  return {
    name: NATIVE_HOST,
    description: "Hepi desktop app: lets Hepi in the browser hand tasks to the app",
    path: launcher,
    type: "stdio",
    allowed_origins: [...new Set(ids)].map((id) => `chrome-extension://${id}/`),
  };
}

/**
 * The relay the browser starts. Plain JavaScript, run by this app's own executable in Node mode, so
 * nothing else needs to be installed. Browser side: 4-byte length + JSON. App side: one JSON per line.
 */
export const RELAY_SOURCE = String.raw`"use strict";
const net = require("net");
const fs = require("fs");
const { spawn } = require("child_process");
const [socketPath, secretFile, appExe] = process.argv.slice(2);
const secret = fs.readFileSync(secretFile, "utf8").trim();

function toBrowser(obj) {
  const body = Buffer.from(JSON.stringify(obj));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

let sock = null;
let queue = [];
let pending = Buffer.alloc(0);
let closedTimer = null;

function connect(first) {
  const s = net.createConnection(socketPath);
  s.on("connect", () => {
    sock = s;
    clearTimeout(closedTimer);
    s.write(JSON.stringify({ type: "auth", secret }) + "\n");
    for (const m of queue) s.write(JSON.stringify(m) + "\n");
    queue = [];
  });
  let buf = "";
  s.on("data", (d) => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line.trim()) try { toBrowser(JSON.parse(line)); } catch {}
    }
  });
  s.on("error", () => {});
  s.on("close", () => {
    const was = sock === s;
    sock = null;
    if (first || was) {
      toBrowser({ type: "appClosed" });
      // Wait a little for a "launch" request, then quit.
      closedTimer = setTimeout(() => process.exit(0), 8000);
    }
  });
}

function fromBrowser(msg) {
  if (msg && msg.type === "launch") {
    if (sock || !appExe) return;
    const env = Object.assign({}, process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    spawn(appExe, [], { detached: true, stdio: "ignore", env }).unref();
    clearTimeout(closedTimer);
    let tries = 0;
    const retry = setInterval(() => {
      if (sock || ++tries > 30) return clearInterval(retry);
      connect(false);
    }, 700);
    return;
  }
  if (sock) sock.write(JSON.stringify(msg) + "\n");
  else queue.push(msg);
}

process.stdin.on("data", (d) => {
  pending = Buffer.concat([pending, d]);
  while (pending.length >= 4) {
    const n = pending.readUInt32LE(0);
    if (pending.length < 4 + n) break;
    const body = pending.subarray(4, 4 + n);
    pending = pending.subarray(4 + n);
    try { fromBrowser(JSON.parse(body.toString("utf8"))); } catch {}
  }
});
process.stdin.on("end", () => process.exit(0));
connect(true);
`;

export function launcherSource(platform: NodeJS.Platform, exe: string, p: HostPaths, appExe: string): string {
  if (platform === "win32")
    return `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${exe}" "${p.script}" "${p.socket}" "${p.secretFile}" "${appExe}"\r\n`;
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${q(exe)} ${q(p.script)} ${q(p.socket)} ${q(p.secretFile)} ${q(appExe)}\n`;
}

/**
 * Registers the relay with every supported browser. Safe to run at every start: it rewrites the
 * same files. Returns the secret the relay will present.
 */
export async function installHost(opts: { userData: string; exe: string; appExe: string; storeIds: string[]; platform?: NodeJS.Platform; home?: string; env?: NodeJS.ProcessEnv }): Promise<{ secret: string; paths: HostPaths; registered: string[] }> {
  const platform = opts.platform ?? process.platform;
  const p = hostPaths(opts.userData, platform);
  mkdirSync(p.dir, { recursive: true });
  let secret = "";
  try {
    secret = readFileSync(p.secretFile, "utf8").trim();
  } catch {
    /* first run */
  }
  if (secret.length < 32) secret = randomBytes(24).toString("hex");
  writeFileSync(p.secretFile, secret, { mode: 0o600 });
  // A named pipe anyone could create first: make the name impossible to guess, so another program
  // can't sit on it and wait for the browser to connect.
  if (platform === "win32") p.socket = `${p.socket}-${createHash("sha256").update(secret).digest("hex").slice(0, 16)}`;
  writeFileSync(p.script, RELAY_SOURCE);
  writeFileSync(p.launcher, launcherSource(platform, opts.exe, p, opts.appExe), { mode: 0o700 });
  if (platform !== "win32") chmodSync(p.launcher, 0o700);
  const manifest = JSON.stringify(hostManifest(p.launcher, opts.storeIds), null, 2);
  writeFileSync(p.manifest, manifest);
  const where = hostLocations(platform, opts.home, opts.env);
  const registered: string[] = [];
  for (const d of where.dirs) {
    // Only for browsers that are installed (their config folder exists).
    if (!existsSync(path.dirname(d))) continue;
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, `${NATIVE_HOST}.json`), manifest);
    registered.push(d);
  }
  for (const key of where.registry) {
    try {
      await run("reg", ["add", key, "/ve", "/t", "REG_SZ", "/d", p.manifest, "/f"], { windowsHide: true });
      registered.push(key);
    } catch {
      /* that browser isn't installed, or the registry is locked down */
    }
  }
  return { secret, paths: p, registered };
}

export type LinkHandler = (msg: ToApp, reply: (m: FromApp) => void) => void;

/** Serves the relay. Each browser connection must first present the secret. */
export function startLinkServer(socketPath: string, secret: string, version: string, onMessage: LinkHandler): { close(): void; broadcast(m: FromApp): void; clients(): number } {
  if (!socketPath.startsWith("\\\\.\\pipe\\")) rmSync(socketPath, { force: true });
  const conns = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    let authed = false;
    let buf = "";
    const send = (m: FromApp) => sock.write(`${JSON.stringify(m)}\n`);
    const timer = setTimeout(() => !authed && sock.destroy(), 5000);
    sock.on("data", (d) => {
      buf += d.toString("utf8");
      if (buf.length > 1_000_000) return sock.destroy();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg: { type?: string; secret?: string };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (!authed) {
          if (msg.type === "auth" && msg.secret === secret) {
            authed = true;
            clearTimeout(timer);
            conns.add(sock);
            continue;
          }
          return sock.destroy();
        }
        if (msg.type === "hello") send({ type: "hello", app: true, version, features: ["deviceTask", "setup"] });
        onMessage(msg as ToApp, send);
      }
    });
    sock.on("close", () => conns.delete(sock));
    sock.on("error", () => {});
  });
  server.on("error", () => {});
  server.on("error", (e) => console.error(`Hepi link: couldn't listen (${(e as Error).message})`));
  server.listen(socketPath, () => {
    if (!socketPath.startsWith("\\\\.\\pipe\\")) {
      try {
        chmodSync(socketPath, 0o600);
      } catch {
        /* best effort */
      }
    }
  });
  return {
    close: () => {
      server.close();
      // Tell the relays the app is gone, so the browser stops offering its help.
      conns.forEach((c) => c.destroy());
    },
    broadcast: (m) => conns.forEach((c) => c.write(`${JSON.stringify(m)}\n`)),
    clients: () => conns.size,
  };
}
