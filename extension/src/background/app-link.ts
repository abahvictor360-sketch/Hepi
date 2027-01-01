// Talks to the Hepi desktop app, when it's installed. Hepi in the browser works fine without it;
// with it, Hepi can hand over tasks that need the rest of the computer (desktop apps, files, settings).
import { NATIVE_HOST, type FromApp, type ToApp } from "../shared/app-link";

export interface AppStatus {
  /** installed: the browser knows the app. running: it answered. */
  installed: boolean;
  running: boolean;
  version?: string;
  features?: string[];
}

let port: chrome.runtime.Port | null = null;
let status: AppStatus = { installed: false, running: false };
let hello: Promise<AppStatus> | null = null;
const listeners = new Set<(m: FromApp) => void>();

function connect(): Promise<AppStatus> {
  if (port && status.running) return Promise.resolve(status);
  hello ??= new Promise<AppStatus>((resolve) => {
    let p: chrome.runtime.Port;
    try {
      p = chrome.runtime.connectNative(NATIVE_HOST);
    } catch {
      hello = null;
      return resolve((status = { installed: false, running: false }));
    }
    port = p;
    const timer = setTimeout(() => done({ installed: true, running: false }), 4000);
    let settled = false;
    // An older port (e.g. a relay exiting after the app closed) must not clobber a newer connection.
    function done(s: AppStatus, own = port === p) {
      if (own) status = s;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      hello = null;
      resolve(s);
    }
    p.onMessage.addListener((m: FromApp) => {
      if (m.type === "hello") done({ installed: true, running: true, version: m.version, features: m.features });
      else if (m.type === "appClosed") done({ installed: true, running: false });
      for (const l of listeners) l(m);
    });
    p.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError?.message ?? "";
      const own = port === p;
      if (own) port = null;
      // "Specified native messaging host not found" = the app isn't installed (or is too old).
      done({ installed: !/not found|forbidden/i.test(err) && status.installed, running: false }, own);
    });
    p.postMessage({ type: "hello", version: chrome.runtime.getManifest().version } satisfies ToApp);
  });
  return hello;
}

export async function appStatus(): Promise<AppStatus> {
  return connect();
}

export function sendToApp(msg: ToApp) {
  port?.postMessage(msg);
}

export function onAppMessage(fn: (m: FromApp) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Starts the app if it's installed but closed, then waits for it to answer. */
export async function wakeApp(): Promise<AppStatus> {
  const s = await connect();
  if (s.running || !s.installed) return s;
  port?.postMessage({ type: "launch" } satisfies ToApp);
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 750));
    port?.disconnect();
    port = null;
    const again = await connect();
    if (again.running) return again;
  }
  return status;
}

/** Hands a task to the app and waits for it to finish. */
export function runOnComputer(goal: string, signal: AbortSignal, onUpdate: (text: string) => void): Promise<{ ok: boolean; text: string }> {
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const stop = onAppMessage((m) => {
      if (m.type !== "taskUpdate" || m.id !== id) return;
      if (m.status === "running" || m.status === "waiting") return onUpdate(m.text);
      finish({ ok: m.status === "done", text: m.text });
    });
    const onAbort = () => {
      sendToApp({ type: "stopTask", id });
      finish({ ok: false, text: "Stopped." });
    };
    const watchdog = setInterval(() => {
      if (!port) finish({ ok: false, text: "The Hepi app closed before the task finished." });
    }, 2000);
    function finish(r: { ok: boolean; text: string }) {
      stop();
      clearInterval(watchdog);
      signal.removeEventListener("abort", onAbort);
      resolve(r);
    }
    signal.addEventListener("abort", onAbort, { once: true });
    sendToApp({ type: "deviceTask", id, goal });
  });
}

/** Asks the app for its profile and Claude key. The app asks the person first. */
export function setupFromApp(): Promise<Extract<FromApp, { type: "setup" }>> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish({ type: "setup", ok: false, message: "The Hepi app didn't answer." }), 120_000);
    const stop = onAppMessage((m) => m.type === "setup" && finish(m));
    function finish(m: Extract<FromApp, { type: "setup" }>) {
      clearTimeout(timer);
      stop();
      resolve(m);
    }
    sendToApp({ type: "getSetup" });
  });
}
