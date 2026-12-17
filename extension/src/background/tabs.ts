// Keeps track of the connection to each tab's content script and lets the brain ask it to do things.
import type { PageAction, ToContent } from "../shared/types";

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class PageGone extends Error {
  constructor() {
    super("The page changed or closed.");
  }
}

interface Conn {
  port: chrome.runtime.Port;
  pending: Map<string, Pending>;
}

const conns = new Map<number, Conn>();
const waiters = new Map<number, ((c: Conn) => void)[]>();

export function attach(tabId: number, port: chrome.runtime.Port) {
  const old = conns.get(tabId);
  if (old && old.port !== port) failAll(old);
  const conn: Conn = { port, pending: new Map() };
  conns.set(tabId, conn);
  for (const w of waiters.get(tabId) ?? []) w(conn);
  waiters.delete(tabId);
}

export function detach(tabId: number, port: chrome.runtime.Port) {
  const c = conns.get(tabId);
  if (c && c.port === port) {
    failAll(c);
    conns.delete(tabId);
  }
}

function failAll(c: Conn) {
  for (const p of c.pending.values()) {
    clearTimeout(p.timer);
    p.reject(new PageGone());
  }
  c.pending.clear();
}

export function resolveResponse(tabId: number, requestId: string, payload: unknown) {
  const c = conns.get(tabId);
  const p = c?.pending.get(requestId);
  if (!p || !c) return;
  clearTimeout(p.timer);
  c.pending.delete(requestId);
  p.resolve(payload);
}

export function post(tabId: number, msg: ToContent) {
  try {
    conns.get(tabId)?.port.postMessage(msg);
  } catch {
    /* tab gone */
  }
}

export function isConnected(tabId: number) {
  return conns.has(tabId);
}

/** Wait until the tab's content script is connected (e.g. after a page load). */
export function waitForTab(tabId: number, timeoutMs = 20_000, signal?: AbortSignal): Promise<void> {
  if (conns.has(tabId)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The page took too long to load.")), timeoutMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Stopped", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const list = waiters.get(tabId) ?? [];
    list.push(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve();
    });
    waiters.set(tabId, list);
  });
}

function request<T>(tabId: number, msg: { op: "snapshot" } | { op: "act"; action: PageAction }, timeoutMs = 30_000): Promise<T> {
  const c = conns.get(tabId);
  if (!c) return Promise.reject(new PageGone());
  const requestId = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      c.pending.delete(requestId);
      reject(new Error("The page did not respond in time."));
    }, timeoutMs);
    c.pending.set(requestId, { resolve: resolve as (v: unknown) => void, reject, timer });
    try {
      c.port.postMessage({ type: "request", requestId, ...msg } as ToContent);
    } catch {
      clearTimeout(timer);
      c.pending.delete(requestId);
      reject(new PageGone());
    }
  });
}

export const page = {
  snapshot: (tabId: number) => request<import("../shared/types").PageSnapshot>(tabId, { op: "snapshot" }),
  act: (tabId: number, action: PageAction) => request<import("../shared/types").ActionResult>(tabId, { op: "act", action }),
};
