// Performs actions on the page the way real input would arrive, so frameworks notice the change.
import { locate } from "../shared/edits";
import type { ActionResult, PageAction, TextEdit } from "../shared/types";
import { findById, isComboInput, isVisible, labelFor } from "./snapshot";

export interface ActionHooks {
  highlight(el: HTMLElement | null, label: string): void;
  pace(ms: number): Promise<void>;
}

const noHooks: ActionHooks = {
  highlight() {},
  pace: () => Promise.resolve(),
};

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = Object.getPrototypeOf(el);
  const desc = Object.getOwnPropertyDescriptor(proto, "value");
  if (desc?.set) desc.set.call(el, value);
  else el.value = value;
}

function fire(el: HTMLElement, type: string) {
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

function reveal(el: HTMLElement) {
  if (typeof el.scrollIntoView !== "function") return; // e.g. test DOMs without layout
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
}

function normalise(s: string) {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Check a file against an <input accept="..."> list such as ".pdf,.docx,application/pdf,image/*". */
export function acceptsFile(accept: string, name: string, mime: string): boolean {
  if (!accept.trim()) return true;
  const lower = name.toLowerCase();
  return accept.split(",").some((raw) => {
    const a = raw.trim().toLowerCase();
    if (!a) return false;
    if (a.startsWith(".")) return lower.endsWith(a);
    if (a.endsWith("/*")) return mime.toLowerCase().startsWith(a.slice(0, -1));
    return mime.toLowerCase() === a;
  });
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");

function validDate(y: number, m: number, d: number) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Turn common written dates into YYYY-MM-DD. Returns null when the date is unclear (e.g. 03/04/1995). */
export function toIsoDate(text: string): string | null {
  const s = text.trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/,/g, " ");
  let y = 0, m = 0, d = 0;
  let r: RegExpMatchArray | null;
  if ((r = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) [y, m, d] = [+r[1], +r[2], +r[3]];
  else if ((r = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) {
    const a = +r[1], b = +r[2];
    y = +r[3];
    if (a > 12 && b <= 12) [d, m] = [a, b];
    else if (b > 12 && a <= 12) [m, d] = [a, b];
    else if (a === b) [d, m] = [a, b];
    else return null; // could be day/month or month/day
  } else if ((r = s.match(/^(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})$/))) [d, m, y] = [+r[1], MONTHS.indexOf(r[2].slice(0, 3)) + 1, +r[3]];
  else if ((r = s.match(/^([a-z]+)\.?\s+(\d{1,2})\s+(\d{4})$/))) [m, d, y] = [MONTHS.indexOf(r[1].slice(0, 3)) + 1, +r[2], +r[3]];
  else return null;
  return m >= 1 && validDate(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** "2:30 pm", "14:30", "9am" → "14:30" / "09:00". */
export function toIsoTime(text: string): string | null {
  const r = text.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!r) return null;
  let h = +r[1];
  const min = r[2] ? +r[2] : 0;
  const ap = r[3]?.[0];
  if (ap && (h < 1 || h > 12)) return null;
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : null;
}

/** Convert text to the exact format a native date/time input needs, or explain what's wrong. */
export function formatForInput(type: string, text: string): { value: string } | { error: string } {
  const t = text.trim();
  if (type === "date") {
    const v = toIsoDate(t);
    return v ? { value: v } : { error: `"${t}" isn't a clear date. Give it as YYYY-MM-DD.` };
  }
  if (type === "month") {
    const r = t.match(/^(\d{4})-(\d{1,2})$/);
    if (r && +r[2] >= 1 && +r[2] <= 12) return { value: `${r[1]}-${pad(+r[2])}` };
    const v = toIsoDate(`1 ${t}`);
    return v ? { value: v.slice(0, 7) } : { error: `"${t}" isn't a clear month. Give it as YYYY-MM.` };
  }
  if (type === "time") {
    const v = toIsoTime(t);
    return v ? { value: v } : { error: `"${t}" isn't a clear time. Give it as HH:MM (24-hour).` };
  }
  if (type === "datetime-local") {
    const [datePart, ...rest] = t.split(/[T ]/);
    const d = toIsoDate(datePart);
    const tm = toIsoTime(rest.join(" ") || "00:00");
    return d && tm ? { value: `${d}T${tm}` } : { error: `"${t}" isn't clear. Give it as YYYY-MM-DDTHH:MM.` };
  }
  return { value: text };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Options currently shown for a custom dropdown: its own listbox if it names one, else any visible option list. */
function visibleOptions(el: HTMLElement): HTMLElement[] {
  const ids = `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`.trim().split(/\s+/).filter(Boolean);
  const roots = ids.map((id) => el.ownerDocument.getElementById(id)).filter(Boolean) as HTMLElement[];
  const found = (roots.length ? roots : [el.ownerDocument.body]).flatMap((r) =>
    Array.from(r.querySelectorAll<HTMLElement>('[role="option"]')),
  );
  return found.filter((o) => isVisible(o) && o.getAttribute("aria-disabled") !== "true");
}

function pointerClick(el: HTMLElement) {
  // Many dropdown libraries listen for mousedown rather than click.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  }
  el.click();
}

async function waitForOptions(el: HTMLElement, ms = 1500): Promise<HTMLElement[]> {
  const end = Date.now() + ms;
  let opts = visibleOptions(el);
  while (!opts.length && Date.now() < end) {
    await sleep(100);
    opts = visibleOptions(el);
  }
  return opts;
}

/** Pick an option from a custom (ARIA) dropdown: open or type, wait for the list, click the match. */
async function pickFromCustomDropdown(el: HTMLElement, wanted: string, label: string): Promise<ActionResult> {
  el.focus();
  if (el instanceof HTMLInputElement) {
    pointerClick(el);
    setNativeValue(el, wanted);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: wanted, inputType: "insertText" }));
  } else {
    pointerClick(el);
  }
  let opts = await waitForOptions(el);
  // A search box that found nothing: try the first word only ("United Kingdom" → "United").
  if (!opts.length && el instanceof HTMLInputElement && wanted.includes(" ")) {
    const first = wanted.split(" ")[0];
    setNativeValue(el, first);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: first, inputType: "insertText" }));
    opts = await waitForOptions(el, 1000);
  }
  if (!opts.length) {
    return el instanceof HTMLInputElement
      ? { ok: true, message: `Typed "${wanted}" into "${label}" but no list of choices appeared. Look again to check it was accepted.` }
      : { ok: false, message: `Opened "${label}" but no choices appeared. Look again; it may need a click on a different part.` };
  }
  const texts = opts.map((o) => ({ text: o.textContent ?? "", value: o.getAttribute("data-value") ?? o.id }));
  const i = chooseOption(texts, wanted);
  if (i < 0) {
    return { ok: false, message: `No choice like "${wanted}" in "${label}". Choices shown: ${texts.slice(0, 30).map((t) => t.text.trim()).join(", ")}` };
  }
  const chosen = opts[i];
  chosen.scrollIntoView?.({ block: "nearest" });
  pointerClick(chosen);
  await sleep(150);
  return { ok: true, message: `Chose "${chosen.textContent?.trim()}" in "${label}"` };
}

export function chooseOption(options: { text: string; value: string }[], wanted: string): number {
  const w = normalise(wanted);
  let i = options.findIndex((o) => normalise(o.text) === w || normalise(o.value) === w);
  if (i >= 0) return i;
  i = options.findIndex((o) => normalise(o.text).startsWith(w));
  if (i >= 0) return i;
  i = options.findIndex((o) => w.length > 1 && normalise(o.text).includes(w));
  if (i >= 0) return i;
  i = options.findIndex((o) => normalise(o.text).length > 1 && w.includes(normalise(o.text)));
  return i;
}

/** Replace a range in a text field so the page's own undo (Ctrl+Z) still works. */
function replaceInField(el: HTMLInputElement | HTMLTextAreaElement, start: number, end: number, text: string): boolean {
  el.focus();
  try {
    el.setSelectionRange(start, end);
    if (document.execCommand?.("insertText", false, text)) return true;
  } catch {
    /* some input types (email) have no selection API */
  }
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  setNativeValue(el, next);
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertReplacementText" }));
  return true;
}

/** Map offsets in an editable box's text to its text nodes, so one passage can be selected and replaced. */
function textNodes(root: HTMLElement): { node: Text; start: number }[] {
  const out: { node: Text; start: number }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    out.push({ node: n as Text, start: pos });
    pos += (n as Text).data.length;
  }
  return out;
}

function pointAt(nodes: { node: Text; start: number }[], offset: number, preferEnd: boolean): [Text, number] | null {
  for (let i = 0; i < nodes.length; i++) {
    const { node, start } = nodes[i];
    const end = start + node.data.length;
    if (offset < end || (offset === end && (preferEnd || i === nodes.length - 1))) return [node, offset - start];
  }
  return null;
}

function replaceInEditable(root: HTMLElement, at: { start: number; end: number }, text: string): boolean {
  const nodes = textNodes(root);
  const a = pointAt(nodes, at.start, false);
  const b = pointAt(nodes, at.end, true);
  if (!a || !b) return false;
  const range = document.createRange();
  range.setStart(a[0], a[1]);
  range.setEnd(b[0], b[1]);
  root.focus();
  const sel = getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  // Rich editors (Gmail, Notion-style editors) handle insertText themselves and keep their undo history.
  if (document.execCommand?.("insertText", false, text)) return true;
  range.deleteContents();
  if (text) range.insertNode(document.createTextNode(text));
  root.normalize();
  root.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertReplacementText" }));
  return true;
}

function isEditableBox(el: HTMLElement) {
  return el.isContentEditable || ["", "true", "plaintext-only"].includes(el.getAttribute("contenteditable") ?? "-");
}

export function applyEditsToElement(el: HTMLElement, edits: TextEdit[]): ActionResult {
  const label = labelFor(el) || "the text box";
  let done = 0;
  for (const [i, e] of edits.entries()) {
    const prefix = edits.length > 1 ? `Edit ${i + 1}: ` : "";
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const at = locate(el.value, e.find);
      if ("error" in at) return { ok: done > 0, message: `${done ? `Made ${done} correction(s), then stopped. ` : ""}${prefix}${at.error}` };
      replaceInField(el, at.start, at.end, e.replace);
    } else if (isEditableBox(el)) {
      const full = textNodes(el).map((n) => n.node.data).join("");
      const at = locate(full, e.find, true);
      if ("error" in at) return { ok: done > 0, message: `${done ? `Made ${done} correction(s), then stopped. ` : ""}${prefix}${at.error}` };
      if (!replaceInEditable(el, at, e.replace)) return { ok: false, message: `${prefix}Couldn't change that passage.` };
    } else {
      return { ok: false, message: `"${label}" is not a text box.` };
    }
    done++;
  }
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur?.();
  return { ok: true, message: `Made ${done} correction${done === 1 ? "" : "s"} in "${label}". The user can press Ctrl+Z in the box to undo.` };
}

const KEY_CODES: Record<string, [string, number]> = {
  Enter: ["Enter", 13],
  Tab: ["Tab", 9],
  Escape: ["Escape", 27],
  ArrowDown: ["ArrowDown", 40],
  ArrowUp: ["ArrowUp", 38],
  Space: ["Space", 32],
};

function focusNext(from: HTMLElement) {
  const all = Array.from(
    document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'),
  ).filter((x) => !(x as HTMLInputElement).disabled && isVisible(x) && x.tabIndex >= 0);
  const i = all.indexOf(from);
  all[i + 1]?.focus();
}

async function pressKey(el: HTMLElement, key: string, label: string, hooks: ActionHooks): Promise<ActionResult> {
  const [code, keyCode] = KEY_CODES[key] ?? [key, 0];
  const k = key === "Space" ? " " : key;
  el.focus();
  const before = location.href;
  const init = { key: k, code, keyCode, which: keyCode, bubbles: true, cancelable: true };
  const down = el.dispatchEvent(new KeyboardEvent("keydown", init));
  if (key === "Enter") el.dispatchEvent(new KeyboardEvent("keypress", init));
  el.dispatchEvent(new KeyboardEvent("keyup", init));
  // Synthetic key events don't trigger the browser's default action, so do the usual thing ourselves.
  if (down) {
    if (key === "Enter" && el instanceof HTMLInputElement && el.form) el.form.requestSubmit();
    else if ((key === "Enter" || key === "Space") && (el instanceof HTMLButtonElement || el.getAttribute("role") === "button" || el instanceof HTMLAnchorElement)) el.click();
    else if (key === "Space" && el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type)) el.click();
    else if (key === "Tab") focusNext(el);
  }
  await hooks.pace(400);
  return { ok: true, message: `Pressed ${key} in "${label}"`, navigated: location.href !== before };
}

export async function performAction(action: PageAction, hooks: ActionHooks = noHooks): Promise<ActionResult> {
  if (action.type === "clearHighlight") {
    hooks.highlight(null, "");
    return { ok: true, message: "cleared" };
  }
  if (action.type === "scroll") {
    window.scrollBy?.({ top: (action.direction === "down" ? 1 : -1) * window.innerHeight * 0.8, behavior: "smooth" });
    await hooks.pace(400);
    return { ok: true, message: `Scrolled ${action.direction}` };
  }

  if (action.type === "navigate" || action.type === "back") {
    return { ok: false, message: "Page navigation is done by the browser, not the page." };
  }

  const el = findById(action.id);
  if (!el) return { ok: false, message: `Element ${action.id} is no longer on the page. Take a fresh look.` };
  const label = labelFor(el) || action.id;

  if (action.type === "highlight") {
    reveal(el);
    hooks.highlight(el, action.label);
    return { ok: true, message: "highlighted" };
  }

  reveal(el);

  switch (action.type) {
    case "fill": {
      hooks.highlight(el, `Typing into ${label}…`);
      await hooks.pace(250);
      if (isComboInput(el)) return performAction({ type: "select", id: action.id, option: action.text }, hooks);
      if (el instanceof HTMLInputElement && ["date", "month", "time", "datetime-local"].includes(el.type)) {
        const f = formatForInput(el.type, action.text);
        if ("error" in f) return { ok: false, message: f.error };
        el.focus();
        setNativeValue(el, f.value);
        fire(el, "input");
        fire(el, "change");
        el.blur();
        return el.value === f.value
          ? { ok: true, message: `Filled "${label}" with ${f.value}` }
          : { ok: false, message: `"${label}" did not accept ${f.value}. It may have a minimum or maximum date.` };
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        let text = action.text;
        if (el.maxLength > 0 && text.length > el.maxLength) text = text.slice(0, el.maxLength);
        el.focus();
        setNativeValue(el, text);
        fire(el, "input");
        fire(el, "change");
        el.blur();
        const ok = el.value === text;
        const cut = text.length < action.text.length ? ` (cut to the ${el.maxLength}-character limit)` : "";
        return ok
          ? { ok: true, message: `Filled "${label}"${cut}` }
          : { ok: false, message: `"${label}" did not accept the value. Current value: "${el.value}"` };
      }
      if (el.isContentEditable) {
        el.focus();
        el.textContent = action.text;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: action.text, inputType: "insertText" }));
        el.blur();
        return { ok: true, message: `Filled "${label}"` };
      }
      if (el instanceof HTMLSelectElement) return performAction({ type: "select", id: action.id, option: action.text }, hooks);
      return { ok: false, message: `"${label}" is not a text field.` };
    }

    case "select": {
      hooks.highlight(el, `Choosing "${action.option}"…`);
      await hooks.pace(250);
      if (el instanceof HTMLSelectElement) {
        const opts = Array.from(el.options).map((o) => ({ text: o.textContent ?? "", value: o.value }));
        const i = chooseOption(opts, action.option);
        if (i < 0) {
          return { ok: false, message: `No option like "${action.option}" in "${label}". Options: ${opts.map((o) => o.text.trim()).join(", ")}` };
        }
        el.focus();
        setNativeValue(el, el.options[i].value);
        el.selectedIndex = i;
        fire(el, "input");
        fire(el, "change");
        el.blur();
        return { ok: true, message: `Selected "${el.options[i].textContent?.trim()}" in "${label}"` };
      }
      if (el instanceof HTMLInputElement && !isComboInput(el)) {
        // A plain text input (maybe with a <datalist>): type the value.
        return performAction({ type: "fill", id: action.id, text: action.option }, hooks);
      }
      // Custom dropdown (role=combobox, React-Select, MUI…): open or type, then click the matching choice.
      return pickFromCustomDropdown(el, action.option, label);
    }

    case "check": {
      hooks.highlight(el, action.checked ? `Ticking ${label}…` : `Unticking ${label}…`);
      await hooks.pace(200);
      const isChecked = () =>
        el instanceof HTMLInputElement ? el.checked : el.getAttribute("aria-checked") === "true";
      if (isChecked() !== action.checked) {
        // Hidden custom inputs: click their label instead.
        const target = el instanceof HTMLInputElement && el.labels?.[0] && el.getBoundingClientRect().width === 0 ? el.labels[0] : el;
        (target as HTMLElement).click();
      }
      if (el instanceof HTMLInputElement && el.checked !== action.checked && el.type === "checkbox") {
        el.checked = action.checked;
        fire(el, "input");
        fire(el, "change");
      }
      return isChecked() === action.checked
        ? { ok: true, message: `${action.checked ? "Checked" : "Unchecked"} "${label}"` }
        : { ok: false, message: `Could not change "${label}"` };
    }

    case "attach": {
      hooks.highlight(el, `Attaching ${action.name}…`);
      await hooks.pace(300);
      if (!(el instanceof HTMLInputElement) || el.type !== "file") return { ok: false, message: `"${label}" is not a file upload field.` };
      if (!acceptsFile(el.accept, action.name, action.mime)) {
        return { ok: false, message: `"${label}" only accepts ${el.accept}, and ${action.name} is ${action.mime || "another type"}.` };
      }
      const bytes = Uint8Array.from(atob(action.data), (c) => c.charCodeAt(0));
      const file = new File([bytes], action.name, { type: action.mime, lastModified: Date.now() });
      const dt = new DataTransfer();
      dt.items.add(file);
      el.files = dt.files;
      fire(el, "input");
      fire(el, "change");
      const ok = el.files?.[0]?.name === action.name;
      return ok ? { ok: true, message: `Attached ${action.name} to "${label}"` } : { ok: false, message: `The page did not accept the file in "${label}".` };
    }

    case "edit": {
      hooks.highlight(el, `Correcting ${label}…`);
      await hooks.pace(300);
      return applyEditsToElement(el, action.edits);
    }

    case "key": {
      hooks.highlight(el, `Pressing ${action.key}…`);
      await hooks.pace(200);
      return pressKey(el, action.key, label, hooks);
    }

    case "click": {
      hooks.highlight(el, `Clicking ${label}`);
      await hooks.pace(350);
      const before = location.href;
      el.click();
      await hooks.pace(400);
      return { ok: true, message: `Clicked "${label}"`, navigated: location.href !== before };
    }
  }
}
