// Content script. Runs in every frame of a page:
// - the top frame shows the Hepi panel and watches the page for Guide me,
// - embedded frames (e.g. a job form inside a careers page) only read and act when asked.
import type { ToBackground, ToContent } from "../shared/types";
import { performAction } from "./actions";
import { Panel } from "./panel";
import { Ring } from "./ring";
import { HEPI_HOST_ID, takeSnapshot } from "./snapshot";

declare global {
  interface Window {
    __hepiLoaded?: boolean;
  }
}

const isTop = window.top === window;

async function main() {
  if (window.__hepiLoaded) return;
  window.__hepiLoaded = true;

  const { settings } = await chrome.storage.local.get("settings");
  const disabled: string[] = (settings as { disabledSites?: string[] } | undefined)?.disabledSites ?? [];
  let topHost = location.hostname;
  try {
    topHost = isTop ? location.hostname : new URL(document.referrer || location.href).hostname;
  } catch {
    /* ignore */
  }
  if (disabled.includes(location.hostname) || disabled.includes(topHost)) return;

  let port: chrome.runtime.Port | null = null;
  let panel: Panel | null = null;
  let ring: Ring | null = null;
  let keepalive: ReturnType<typeof setInterval> | undefined;

  const send = (msg: ToBackground) => {
    try {
      port?.postMessage(msg);
    } catch {
      connect();
      port?.postMessage(msg);
    }
  };

  const ensurePanel = () => (panel ??= new Panel(send));
  const highlight = (el: HTMLElement | null, label: string) => {
    if (isTop) ensurePanel().highlight(el, label);
    else if (el || ring) (ring ??= new Ring()).highlight(el, label);
  };

  const pace = (ms: number) =>
    new Promise<void>((r) => setTimeout(r, matchMedia("(prefers-reduced-motion: reduce)").matches ? Math.min(ms, 100) : ms));

  async function onMessage(msg: ToContent) {
    if (msg.type === "togglePanel") {
      if (isTop) ensurePanel().toggle();
      return;
    }
    if (msg.type === "view") {
      if (!isTop) return;
      const p = ensurePanel();
      p.render(msg.view, msg.mode, msg.hasApiKey, msg.guide);
      const active = msg.view.status === "running" || msg.view.status === "waiting" || msg.guide.on;
      if (active && !keepalive) keepalive = setInterval(() => send({ type: "keepalive" }), 20_000);
      if (!active && keepalive) {
        clearInterval(keepalive);
        keepalive = undefined;
      }
      return;
    }
    if (msg.type === "request") {
      let payload: unknown;
      try {
        if (msg.op === "snapshot") payload = takeSnapshot();
        else payload = await performAction(msg.action, { highlight, pace });
      } catch (err) {
        payload = { ok: false, message: `Error on page: ${(err as Error).message}` };
      }
      send({ type: "response", requestId: msg.requestId, payload });
    }
  }

  function connect() {
    if (!chrome.runtime?.id) return; // extension was reloaded or removed; this page's copy is stale
    port = chrome.runtime.connect({ name: "hepi" });
    port.onMessage.addListener((m: ToContent) => void onMessage(m));
    port.onDisconnect.addListener(() => {
      port = null;
      // The service worker may restart; reconnect shortly.
      setTimeout(connect, 500);
    });
    port.postMessage({ type: "hello", url: location.href } satisfies ToBackground);
  }

  if (isTop) ensurePanel();
  connect();
  watchForChanges(() => send({ type: "pageChanged" }));
}

/** Tell the background when the page changes in a meaningful way (for Guide me). Debounced. */
function watchForChanges(notify: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastUrl = location.href;
  // Throttle, not debounce: pages that never stop changing (live feeds, animations) still get updates.
  const schedule = (delay: number) => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      notify();
    }, delay);
  };
  const observer = new MutationObserver((records) => {
    // Ignore changes inside Hepi's own UI.
    const relevant = records.some((r) => !(r.target instanceof Element && (r.target.id === HEPI_HOST_ID || r.target.closest?.(`#${HEPI_HOST_ID}`))));
    if (!relevant) return;
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      schedule(400);
    } else schedule(1500);
  });
  const start = () => observer.observe(document.body ?? document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "aria-hidden", "hidden", "style"] });
  if (document.body) start();
  else addEventListener("DOMContentLoaded", start, { once: true });
  addEventListener("popstate", () => schedule(400));
}

void main();
