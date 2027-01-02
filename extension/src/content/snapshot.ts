// Builds a compact, privacy-safe description of the page for the AI.
import { isImportantLabel } from "../shared/safety";
import type { Blocker, ElementKind, PageSnapshot, SnapshotElement } from "../shared/types";

export const HEPI_ATTR = "data-hepi-id";
export const HEPI_HOST_ID = "hepi-root";
const MAX_ELEMENTS = 200;
const MAX_TEXT = 6000;

const INTERACTIVE =
  'input, textarea, select, button, a[href], [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="option"], [role="tab"], [contenteditable=""], [contenteditable="true"]';

const SENSITIVE_AUTOCOMPLETE = /^(current-password|new-password|one-time-code|cc-|.*cc-(number|csc|exp))/i;
const SENSITIVE_NAME = /(passw|pwd|card.?num|cc.?num|credit.?card|cvv|cvc|csc|security.?code|iban|routing|sort.?code|account.?number|ssn|social.?security|\bpin\b)/i;

let counter = 0;

export function idFor(el: Element): string {
  let id = el.getAttribute(HEPI_ATTR);
  if (!id) {
    id = `e${++counter}`;
    el.setAttribute(HEPI_ATTR, id);
  }
  return id;
}

export function findById(id: string, root: Document = document): HTMLElement | null {
  return root.querySelector(`[${HEPI_ATTR}="${CSS.escape(id)}"]`);
}

export function isVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return true;
  if (el.closest(`#${HEPI_HOST_ID}`)) return false;
  if (el.hidden || el.closest("[hidden], [aria-hidden='true']")) return false;
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  // jsdom has no layout; only use geometry when the browser provides it.
  const rect = el.getBoundingClientRect();
  const hasLayout = typeof (globalThis as { navigator?: Navigator }).navigator !== "undefined" && !/jsdom/i.test(navigator.userAgent);
  if (hasLayout && rect.width === 0 && rect.height === 0) {
    // Custom-styled radios/checkboxes are often visually hidden but still usable via their label.
    if (el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox") && el.labels?.length) return true;
    return false;
  }
  return true;
}

function clean(s: string | null | undefined, max = 200): string {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function textOf(el: Element | null): string {
  if (!el) return "";
  // Ignore our own UI and hidden bits.
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("script, style, [aria-hidden='true'], [hidden]").forEach((n) => n.remove());
  return clean(clone.textContent);
}

export function labelFor(el: HTMLElement): string {
  const aria = el.getAttribute("aria-label");
  if (aria) return clean(aria);

  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const t = labelledBy
      .split(/\s+/)
      .map((id) => textOf(document.getElementById(id)))
      .filter(Boolean)
      .join(" ");
    if (t) return clean(t);
  }

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    const labels = el.labels ? Array.from(el.labels) : [];
    const t = labels.map((l) => textOf(l)).filter(Boolean).join(" ");
    if (t) return t;
  }

  if (el instanceof HTMLInputElement && ["submit", "button", "reset"].includes(el.type)) {
    return clean(el.value || el.type);
  }

  if (el.tagName === "BUTTON" || el.tagName === "A" || el.getAttribute("role")) {
    const t = textOf(el);
    if (t) return t;
    const img = el.querySelector("img[alt]");
    if (img) return clean(img.getAttribute("alt"));
  }

  const placeholder = el.getAttribute("placeholder");
  const title = el.getAttribute("title");
  // An icon-only button says what it does in its title: a nearby heading ("Invoice #12") would
  // hide that it's a "Delete" button.
  if (el.tagName === "BUTTON" || el.tagName === "A" || el.getAttribute("role") === "button") {
    const own = title || el.getAttribute("aria-description") || el.querySelector("svg title")?.textContent || "";
    if (own.trim()) return clean(own);
  }

  // Nearby text: the closest preceding label-like text in the same container.
  const near = nearbyText(el) || (el instanceof HTMLInputElement && el.type === "file" ? textOf(el.parentElement) : "");
  return clean(near || placeholder || title || el.getAttribute("name") || "");
}

function nearbyText(el: HTMLElement): string {
  let node: Element | null = el;
  for (let depth = 0; node && depth < 3; depth++) {
    let sib: Element | null = node.previousElementSibling;
    while (sib) {
      if (!sib.matches(INTERACTIVE) && !sib.querySelector(INTERACTIVE)) {
        const t = textOf(sib);
        if (t) return t;
      }
      sib = sib.previousElementSibling;
    }
    node = node.parentElement;
  }
  return "";
}

function groupLabel(el: HTMLElement): string {
  const fs = el.closest("fieldset");
  const legend = fs?.querySelector("legend");
  if (legend) return textOf(legend);
  const rg = el.closest('[role="radiogroup"], [role="group"]');
  if (rg) return labelFor(rg as HTMLElement);
  return "";
}

function kindOf(el: HTMLElement): ElementKind {
  const role = el.getAttribute("role");
  if (el instanceof HTMLInputElement) {
    switch (el.type) {
      case "email":
        return "email";
      case "tel":
        return "tel";
      case "url":
        return "url";
      case "number":
      case "range":
        return "number";
      case "date":
      case "datetime-local":
      case "month":
      case "week":
      case "time":
        return "date";
      case "radio":
        return "radio";
      case "checkbox":
        return "checkbox";
      case "file":
        return "file";
      case "submit":
      case "button":
      case "reset":
      case "image":
        return "button";
      default:
        return "text";
    }
  }
  if (el instanceof HTMLTextAreaElement) return "textarea";
  if (el instanceof HTMLSelectElement) return "select";
  if (el instanceof HTMLButtonElement) return "button";
  if (el instanceof HTMLAnchorElement) return "link";
  if (role === "checkbox" || role === "switch") return "checkbox";
  if (role === "radio") return "radio";
  if (role === "combobox") return "select";
  if (role === "button" || role === "tab" || role === "option") return "button";
  if (role === "link") return "link";
  if (el.isContentEditable) return "editable";
  return "other";
}

function isSensitive(el: HTMLElement, label: string): boolean {
  if (el instanceof HTMLInputElement && el.type === "password") return true;
  const ac = el.getAttribute("autocomplete") ?? "";
  if (SENSITIVE_AUTOCOMPLETE.test(ac)) return true;
  const fillable =
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el.isContentEditable || el.getAttribute("role") === "textbox";
  if (!fillable) return false;
  // The computed label counts too (aria-labelledby, nearby text), not only name, id and placeholder.
  const hay = `${el.getAttribute("name") ?? ""} ${el.id} ${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("placeholder") ?? ""} ${label}`;
  if (SENSITIVE_NAME.test(hay)) return true;
  const labels = "labels" in el ? (el as HTMLInputElement).labels : null;
  return Boolean(labels && Array.from(labels).some((l) => SENSITIVE_NAME.test(l.textContent ?? "")));
}

/** True for text inputs that open a list of choices as you type (React-Select, MUI Autocomplete, etc.). */
export function isComboInput(el: HTMLElement): boolean {
  return (
    el instanceof HTMLInputElement &&
    (el.getAttribute("role") === "combobox" || ["list", "both"].includes(el.getAttribute("aria-autocomplete") ?? ""))
  );
}

function hintFor(el: HTMLElement, kind: ElementKind): string {
  if (isComboInput(el) || (kind === "select" && !(el instanceof HTMLSelectElement))) return "searchable dropdown: use select_option";
  if (el instanceof HTMLInputElement) {
    if (el.type === "date") return "date";
    if (el.type === "month") return "month";
    if (el.type === "time") return "time";
    if (el.type === "datetime-local") return "date and time";
  }
  return "";
}

export function describeElement(el: HTMLElement): SnapshotElement {
  const kind = kindOf(el);
  const out: SnapshotElement = { id: idFor(el), kind, label: labelFor(el) };
  const name = el.getAttribute("name");
  if (name) out.name = name;
  const ph = el.getAttribute("placeholder");
  if (ph) out.placeholder = clean(ph, 120);
  if ((el as HTMLInputElement).required || el.getAttribute("aria-required") === "true") out.required = true;
  if ((el as HTMLInputElement).disabled || el.getAttribute("aria-disabled") === "true") out.disabled = true;

  const sensitive = isSensitive(el, out.label);
  if (sensitive) out.sensitive = true;

  if (el instanceof HTMLInputElement) {
    if (kind === "radio" || kind === "checkbox") {
      out.checked = el.checked;
      if (kind === "radio") out.group = groupLabel(el) || el.name;
    } else if (kind !== "file" && kind !== "button") {
      out.value = sensitive ? (el.value ? "[hidden]" : "") : clean(el.value, 500);
    } else if (kind === "file") {
      out.value = el.files && el.files.length ? Array.from(el.files).map((f) => f.name).join(", ") : "";
    }
    if (el.maxLength > 0) out.maxLength = el.maxLength;
    if (el.type === "submit" || el.type === "image") out.submitLike = true;
  } else if (el instanceof HTMLTextAreaElement) {
    out.value = sensitive ? (el.value ? "[hidden]" : "") : clean(el.value, 1500);
    if (el.maxLength > 0) out.maxLength = el.maxLength;
  } else if (el instanceof HTMLSelectElement) {
    out.options = Array.from(el.options)
      .map((o) => clean(o.textContent, 80))
      .slice(0, 60);
    const sel = el.selectedOptions[0];
    out.value = sel ? clean(sel.textContent, 80) : "";
  } else if (el instanceof HTMLButtonElement) {
    if ((el.type || "submit") === "submit" && el.form) out.submitLike = true;
  } else if (el instanceof HTMLAnchorElement) {
    out.href = el.href;
  } else if (kind === "checkbox" || kind === "radio") {
    out.checked = el.getAttribute("aria-checked") === "true";
  } else if (kind === "editable") {
    out.value = clean(el.textContent, 1500);
  }
  if (el instanceof HTMLInputElement && el.form && !["checkbox", "radio", "file", "submit", "button", "reset", "image"].includes(el.type)) {
    // Enter in a form's text field sends the form, whatever its button says (or if it has none).
    // Search boxes are the exception: searching sends nothing of the person's.
    const search =
      el.type === "search" ||
      el.form.getAttribute("role") === "search" ||
      el.closest('[role="search"]') !== null ||
      /\b(search|find|look ?up|filter)\b/i.test(`${out.label} ${el.name} ${el.form.getAttribute("action") ?? ""}`);
    if (!search || formHasImportantSubmit(el.form)) out.enterSubmits = true;
  }
  const hint = hintFor(el, kind);
  if (hint) out.hint = hint;
  if (kind === "select" && !(el instanceof HTMLSelectElement)) {
    out.value = clean((el as HTMLElement).textContent, 80);
  }
  return out;
}

function formHasImportantSubmit(form: HTMLFormElement): boolean {
  const buttons = Array.from(form.querySelectorAll<HTMLElement>('button:not([type]), button[type="submit"], input[type="submit"], input[type="image"]'));
  return buttons.some((b) => isImportantLabel(labelFor(b)));
}

const CAPTCHA_HINT = /captcha|recaptcha|hcaptcha|turnstile|arkose|funcaptcha|are you (a )?(human|robot)|not a robot/i;

/** Is this audio/video part of a CAPTCHA ("type the words you hear")? Hepi never solves those. */
export function isCaptchaMedia(el: HTMLElement): boolean {
  if (CAPTCHA_HINT.test(location.href)) return true;
  const src = (el as HTMLMediaElement).currentSrc || el.getAttribute("src") || "";
  if (CAPTCHA_HINT.test(src)) return true;
  let node: Element | null = el;
  for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
    const hay = `${node.id} ${node.getAttribute("class") ?? ""} ${node.getAttribute("aria-label") ?? ""} ${node.getAttribute("title") ?? ""}`;
    if (CAPTCHA_HINT.test(hay)) return true;
  }
  const around = el.closest("form, section, div")?.textContent ?? "";
  return /(type|enter) (the )?(words|numbers|digits|letters|characters) you hear/i.test(around) || CAPTCHA_HINT.test(around.slice(0, 2000));
}

function describeMedia(el: HTMLMediaElement): SnapshotElement {
  const tag = el instanceof HTMLVideoElement ? "video" : "audio";
  const label =
    clean(el.getAttribute("aria-label") || el.getAttribute("title") || "") ||
    clean(el.closest("figure")?.querySelector("figcaption")?.textContent) ||
    nearbyText(el) ||
    (tag === "video" ? "Video" : "Audio");
  const src = el.currentSrc || el.src || el.querySelector("source")?.src || "";
  const duration = Number.isFinite(el.duration) ? Math.round(el.duration) : 0;
  return {
    id: idFor(el),
    kind: "media",
    label,
    media: { tag, src: src.slice(0, 300), duration, paused: el.paused, ...(isCaptchaMedia(el) ? { captcha: true } : {}) },
  };
}

function detectBlockers(elements: SnapshotElement[]): Blocker[] {
  const out = new Set<Blocker>();
  const captchaSel =
    'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="challenges.cloudflare"], iframe[title*="captcha" i], .g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]';
  const captcha = Array.from(document.querySelectorAll(captchaSel)).some((el) => isVisible(el));
  if (captcha) out.add("captcha");
  for (const e of elements) {
    if (!e.sensitive) continue;
    if (/card|cvv|cvc|csc|expir|iban|routing|account/i.test(`${e.label} ${e.name ?? ""}`)) out.add("payment");
    else out.add("login");
  }
  return Array.from(out);
}

function visibleErrors(): string[] {
  const sel = '[role="alert"], [aria-live="assertive"], [aria-invalid="true"], .error, .errors, .invalid-feedback, .field-error, [class*="error-message"], [class*="errorMessage"]';
  const msgs = new Set<string>();
  document.querySelectorAll(sel).forEach((el) => {
    if (!isVisible(el)) return;
    if (el.matches("input, textarea, select")) {
      const label = labelFor(el as HTMLElement);
      const msg = (el as HTMLInputElement).validationMessage;
      msgs.add(clean(`${label}: ${msg || "marked invalid"}`, 200));
      return;
    }
    const t = textOf(el);
    if (t) msgs.add(clean(t, 200));
  });
  return Array.from(msgs).slice(0, 20);
}

/** Upload boxes ("Drop your CV here") often hide the real file input inside a visible container. */
function isHiddenFileInputInDropzone(el: HTMLElement): boolean {
  if (!(el instanceof HTMLInputElement) || el.type !== "file" || el.disabled) return false;
  if (el.closest(`#${HEPI_HOST_ID}`)) return false;
  const container = el.parentElement;
  return Boolean(container && isVisible(container));
}

export function takeSnapshot(): PageSnapshot {
  const seen = new Set<Element>();
  const elements: SnapshotElement[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(INTERACTIVE))) {
    if (elements.length >= MAX_ELEMENTS) break;
    if (seen.has(el)) continue;
    seen.add(el);
    if (el instanceof HTMLInputElement && el.type === "hidden") continue;
    if (!isVisible(el) && !isHiddenFileInputInDropzone(el)) continue;
    // Skip links/buttons nested inside another interactive element we already have.
    elements.push(describeElement(el));
  }

  // Audio and video: custom players often hide the real element, so include hidden ones that have a source.
  for (const m of Array.from(document.querySelectorAll<HTMLMediaElement>("audio, video"))) {
    if (elements.length >= MAX_ELEMENTS) break;
    if (m.closest(`#${HEPI_HOST_ID}`)) continue;
    const hasSource = Boolean(m.currentSrc || m.src || m.querySelector("source[src]") || m.srcObject);
    if (!hasSource) continue;
    elements.push(describeMedia(m));
  }

  const headings = Array.from(document.querySelectorAll("h1, h2, h3, legend"))
    .filter((h) => isVisible(h))
    .map((h) => textOf(h))
    .filter(Boolean)
    .slice(0, 30);

  const main = document.querySelector("main, [role='main'], article") ?? document.body;
  const text = textOf(main).slice(0, MAX_TEXT);

  return {
    url: location.href,
    title: document.title,
    headings,
    text,
    elements,
    errors: visibleErrors(),
    blockers: detectBlockers(elements),
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
}

/** The exact, full text of a field (the snapshot shortens long values). */
export function readText(id: string): { ok: boolean; message: string; text?: string } {
  const el = findById(id);
  if (!el) return { ok: false, message: `Element ${id} is no longer on the page.` };
  const d = describeElement(el);
  if (d.sensitive) return { ok: false, message: "This is a password or payment field. Hepi doesn't read those." };
  let text: string;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) text = el.value;
  else if (el.isContentEditable) text = el.innerText ?? el.textContent ?? "";
  else text = el.innerText ?? el.textContent ?? "";
  const max = 20000;
  return { ok: true, message: text.length > max ? `Showing the first ${max} of ${text.length} characters.` : "", text: text.slice(0, max) };
}
