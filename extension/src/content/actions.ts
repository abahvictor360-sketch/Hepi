// Performs actions on the page the way real input would arrive, so frameworks notice the change.
import type { ActionResult, PageAction } from "../shared/types";
import { findById, labelFor } from "./snapshot";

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
      if (el instanceof HTMLInputElement) {
        // A text input with a datalist or autocomplete: type the value.
        return performAction({ type: "fill", id: action.id, text: action.option }, hooks);
      }
      // Custom dropdown (role=combobox): open it, then the AI can click the option on the next look.
      el.click();
      await hooks.pace(300);
      return { ok: true, message: `Opened "${label}". Look again and click the option "${action.option}".` };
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
