// Content script: mounts the Hepi overlay and acts on the page when the background "brain" asks.
import type { ToBackground, ToContent } from "../shared/types";
import { performAction } from "./actions";
import { Panel } from "./panel";
import { takeSnapshot } from "./snapshot";

declare global {
  interface Window {
    __hepiLoaded?: boolean;
  }
}

async function main() {
  if (window.top !== window || window.__hepiLoaded) return; // top frame only, once
  window.__hepiLoaded = true;

  const { settings } = await chrome.storage.local.get("settings");
  const disabled: string[] = (settings as { disabledSites?: string[] } | undefined)?.disabledSites ?? [];
  if (disabled.includes(location.hostname)) return;

  let port: chrome.runtime.Port | null = null;
  let panel: Panel | null = null;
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

  const pace = (ms: number) =>
    new Promise<void>((r) => setTimeout(r, matchMedia("(prefers-reduced-motion: reduce)").matches ? Math.min(ms, 100) : ms));

  async function onMessage(msg: ToContent) {
    if (msg.type === "togglePanel") {
      ensurePanel().toggle();
      return;
    }
    if (msg.type === "view") {
      const p = ensurePanel();
      p.render(msg.view, msg.mode, msg.hasApiKey);
      const active = msg.view.status === "running" || msg.view.status === "waiting";
      if (active && !keepalive) keepalive = setInterval(() => send({ type: "keepalive" }), 20_000);
      if (!active && keepalive) {
        clearInterval(keepalive);
        keepalive = undefined;
        p.highlight(null, "");
      }
      return;
    }
    if (msg.type === "request") {
      let payload: unknown;
      try {
        if (msg.op === "snapshot") payload = takeSnapshot();
        else payload = await performAction(msg.action, { highlight: (el, label) => ensurePanel().highlight(el, label), pace });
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

  ensurePanel();
  connect();
}

void main();
