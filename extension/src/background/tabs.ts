import type { PageRead } from "../content/reader";
// Keeps track of the content script in every frame of every tab, and lets the brain read and act on them.
// Elements inside an embedded frame get ids like "f3:e12" (frame 3, element e12). The top frame uses plain ids.
import type { ActionResult, AudioGrab, PageAction, PageSnapshot, ToContent } from "../shared/types";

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
  frameId: number;
  url: string;
  pending: Map<string, Pending>;
}

const conns = new Map<number, Map<number, Conn>>(); // tabId -> frameId -> conn
const waiters = new Map<string, (() => void)[]>(); // "tab:frame" -> callbacks

const key = (tabId: number, frameId: number) => `${tabId}:${frameId}`;

export function attach(tabId: number, frameId: number, port: chrome.runtime.Port, url: string) {
  let frames = conns.get(tabId);
  if (!frames) conns.set(tabId, (frames = new Map()));
  const old = frames.get(frameId);
  if (old && old.port !== port) failAll(old);
  frames.set(frameId, { port, frameId, url, pending: new Map() });
  for (const w of waiters.get(key(tabId, frameId)) ?? []) w();
  waiters.delete(key(tabId, frameId));
}

export function detach(tabId: number, frameId: number, port: chrome.runtime.Port) {
  const frames = conns.get(tabId);
  const c = frames?.get(frameId);
  if (c && c.port === port) {
    failAll(c);
    frames!.delete(frameId);
    if (!frames!.size) conns.delete(tabId);
  }
}

function failAll(c: Conn) {
  for (const p of c.pending.values()) {
    clearTimeout(p.timer);
    p.reject(new PageGone());
  }
  c.pending.clear();
}

export function resolveResponse(tabId: number, frameId: number, requestId: string, payload: unknown) {
  const c = conns.get(tabId)?.get(frameId);
  const p = c?.pending.get(requestId);
  if (!p || !c) return;
  clearTimeout(p.timer);
  c.pending.delete(requestId);
  p.resolve(payload);
}

/** Send to the top frame (where the panel lives). */
export function post(tabId: number, msg: ToContent, frameId = 0) {
  try {
    conns.get(tabId)?.get(frameId)?.port.postMessage(msg);
  } catch {
    /* tab gone */
  }
}

export function isConnected(tabId: number, frameId = 0) {
  return Boolean(conns.get(tabId)?.has(frameId));
}

/** Wait until a frame's content script is connected (e.g. after a page load). */
export function waitForTab(tabId: number, timeoutMs = 20_000, signal?: AbortSignal, frameId = 0): Promise<void> {
  if (isConnected(tabId, frameId)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The page took too long to load.")), timeoutMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Stopped", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const k = key(tabId, frameId);
    const list = waiters.get(k) ?? [];
    list.push(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve();
    });
    waiters.set(k, list);
  });
}

type RequestOp =
  | { op: "snapshot" }
  | { op: "act"; action: PageAction }
  | { op: "readText"; id: string }
  | { op: "readPage"; scroll: boolean; max: number }
  | { op: "grabAudio"; id: string; maxSeconds: number; record: boolean };

function request<T>(tabId: number, frameId: number, msg: RequestOp, timeoutMs = 30_000): Promise<T> {
  const c = conns.get(tabId)?.get(frameId);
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

// ---------- Frame ids ----------

export function splitId(id: string): { frameId: number; local: string } {
  const m = /^f(\d+):(.+)$/.exec(id);
  return m ? { frameId: Number(m[1]), local: m[2] } : { frameId: 0, local: id };
}

export function joinId(frameId: number, local: string) {
  return frameId === 0 ? local : `f${frameId}:${local}`;
}

const CAPTCHA_FRAME = /(recaptcha|hcaptcha|challenges\.cloudflare|turnstile|arkoselabs|funcaptcha)/i;
const AD_FRAME = /(doubleclick|googlesyndication|adservice|amazon-adsystem|adnxs|taboola|outbrain|criteo|facebook\.com\/plugins|platform\.twitter|disqus|youtube\.com\/embed|player\.vimeo)/i;

/** Is an embedded frame worth showing to the AI? Forms yes; ads, captchas and tiny widgets no. */
export function frameIsUseful(s: PageSnapshot): boolean {
  if (CAPTCHA_FRAME.test(s.url) || AD_FRAME.test(s.url)) return false;
  const vp = s.viewport;
  if (vp && (vp.width < 120 || vp.height < 60)) return false;
  const fields = s.elements.filter((e) => !["button", "link", "other"].includes(e.kind)).length;
  if (fields > 0) return true;
  return Boolean(vp && vp.width >= 300 && vp.height >= 200 && s.elements.length >= 3);
}

/** Merge the top page and its useful embedded frames into one snapshot. */
export function mergeSnapshots(top: PageSnapshot, frames: { frameId: number; snap: PageSnapshot }[]): PageSnapshot {
  const merged: PageSnapshot = {
    ...top,
    headings: [...top.headings],
    elements: [...top.elements],
    errors: [...top.errors],
    blockers: [...top.blockers],
    frames: [],
  };
  let budget = 6000;
  for (const { frameId, snap } of frames) {
    if (!frameIsUseful(snap)) continue;
    merged.frames!.push({ id: `f${frameId}`, url: snap.url, title: snap.title });
    merged.headings.push(...snap.headings);
    for (const e of snap.elements) merged.elements.push({ ...e, id: joinId(frameId, e.id), frameUrl: snap.url });
    merged.errors.push(...snap.errors);
    for (const b of snap.blockers) if (!merged.blockers.includes(b)) merged.blockers.push(b);
    if (snap.text && budget > 0) {
      const t = snap.text.slice(0, budget);
      merged.text += `\n\n[Embedded frame f${frameId}: ${snap.title || snap.url}]\n${t}`;
      budget -= t.length;
    }
  }
  return merged;
}

async function snapshotAll(tabId: number): Promise<PageSnapshot> {
  const frames = conns.get(tabId);
  if (!frames?.has(0)) throw new PageGone();
  const top = request<PageSnapshot>(tabId, 0, { op: "snapshot" });
  const subs = Array.from(frames.keys())
    .filter((f) => f !== 0)
    .map((frameId) =>
      request<PageSnapshot>(tabId, frameId, { op: "snapshot" }, 5_000).then(
        (snap) => ({ frameId, snap }),
        () => null, // a frame that is reloading or slow is skipped this time
      ),
    );
  const [topSnap, ...rest] = await Promise.all([top, ...subs]);
  return mergeSnapshots(topSnap as PageSnapshot, rest.filter(Boolean) as { frameId: number; snap: PageSnapshot }[]);
}

function act(tabId: number, action: PageAction): Promise<ActionResult> {
  if ("id" in action) {
    const { frameId, local } = splitId(action.id);
    return request<ActionResult>(tabId, frameId, { op: "act", action: { ...action, id: local } as PageAction });
  }
  if (action.type === "clearHighlight") {
    // Clear in every frame.
    const frames = Array.from(conns.get(tabId)?.keys() ?? []);
    return Promise.all(frames.map((f) => request<ActionResult>(tabId, f, { op: "act", action }).catch(() => null))).then(() => ({
      ok: true,
      message: "cleared",
    }));
  }
  return request<ActionResult>(tabId, 0, { op: "act", action });
}

function readText(tabId: number, id: string): Promise<{ ok: boolean; message: string; text?: string }> {
  const { frameId, local } = splitId(id);
  return request(tabId, frameId, { op: "readText", id: local });
}

function grabAudio(tabId: number, id: string, maxSeconds: number, record: boolean): Promise<AudioGrab> {
  const { frameId, local } = splitId(id);
  return request(tabId, frameId, { op: "grabAudio", id: local, maxSeconds, record }, (maxSeconds + 60) * 1000);
}

/** The whole page's text (top frame), scrolling through it first if asked. */
function readPage(tabId: number, scroll: boolean, max = 60_000): Promise<PageRead> {
  return request(tabId, 0, { op: "readPage", scroll, max }, 45_000);
}

export const page = { snapshot: snapshotAll, act, readText, grabAudio, readPage };
