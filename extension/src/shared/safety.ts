// Safety gate. Enforced in code, never left to the AI's judgement.
import type { ControlMode, PageAction, SnapshotElement } from "./types";

export type Verdict =
  | { decision: "allow" }
  | { decision: "confirm"; reason: string; important: boolean }
  | { decision: "block"; reason: string };

// Moving between steps of a form. Safe to click without approval in Confirm mode.
const STEP_NAV = /^\s*(next|continue|back|previous|prev|save (and|&) continue|save (and|&) next|proceed|next step|go back|skip|start|begin|get started|add (another|more)|show more|load more|see more|expand|close|cancel|ok|got it|dismiss|accept cookies|reject (all )?cookies|necessary cookies only)\b/i;

// Always need the user's approval, in every mode.
const IMPORTANT = /\b(submit|apply|send|pay|payment|purchase|buy|order|checkout|check out|confirm|delete|remove|erase|post|publish|sign ?up|register|create account|agree|i accept|accept (the )?terms|transfer|donate|subscribe|unsubscribe|book|reserve|finish|complete application|place)\b/i;

/** Does a button label mean a final, important action (submit, pay, delete…)? */
export function isImportantLabel(label: string): boolean {
  return IMPORTANT.test(label) && !isStepNavigation(label);
}

export function isStepNavigation(label: string): boolean {
  return STEP_NAV.test(label) && !IMPORTANT.test(label.replace(/^\s*(save (and|&) continue|save (and|&) next)/i, ""));
}

export function isImportantClick(el: SnapshotElement): boolean {
  const label = el.label ?? "";
  if (isStepNavigation(label)) return false;
  if (IMPORTANT.test(label)) return true;
  // A submit button that isn't labelled as a step ("Next") is treated as a final submit.
  if (el.submitLike) return true;
  return false;
}

export function checkAction(
  action: PageAction,
  el: SnapshotElement | undefined,
  mode: ControlMode,
  pageHost: string,
): Verdict {
  if (action.type === "highlight" || action.type === "clearHighlight") return { decision: "allow" };

  if (mode === "watch") {
    return { decision: "block", reason: "Hepi is in Watch mode, so it can only read the page, not change it." };
  }

  if (action.type === "scroll" || action.type === "back") return { decision: "allow" };

  if (action.type === "navigate") {
    let url: URL;
    try {
      url = new URL(action.url);
    } catch {
      return { decision: "block", reason: `"${action.url}" isn't a full web address. Use one starting with https://.` };
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { decision: "block", reason: "Hepi only opens normal web pages (http or https addresses)." };
    }
    if (url.host !== pageHost) return { decision: "confirm", reason: `Go to another site (${url.host})`, important: false };
    return { decision: "allow" };
  }

  if (!el) return { decision: "block", reason: `No element with id ${"id" in action ? action.id : "?"} on the current page. Use the latest snapshot.` };
  if (el.disabled) return { decision: "block", reason: `"${el.label}" is disabled on the page.` };

  if (el.sensitive && action.type !== "attach") {
    return {
      decision: "block",
      reason: `"${el.label}" is a password or payment field. Hepi never fills these. Use hand_over so the user can do it.`,
    };
  }

  if (action.type === "edit") {
    if (!["text", "textarea", "editable", "email", "url"].includes(el.kind)) {
      return { decision: "block", reason: `"${el.label}" is not a text box, so there is no text to correct.` };
    }
    if (!action.edits.length) return { decision: "block", reason: "No corrections were given." };
    // Changing words the user wrote: show them the changes first unless they chose Auto.
    if (mode === "confirm") return { decision: "confirm", reason: `Make ${action.edits.length} correction${action.edits.length === 1 ? "" : "s"} in "${truncate(el.label, 60)}"`, important: false };
    return { decision: "allow" };
  }

  if (action.type === "key") {
    if (action.key === "Enter" && el.enterSubmits) {
      return { decision: "confirm", reason: `Press Enter in "${truncate(el.label, 60)}" (this sends the form)`, important: true };
    }
    if (action.key === "Enter" || action.key === "Space") {
      // On a button, a key press is a click: same rules.
      if (el.kind === "button" || el.kind === "link") return checkAction({ type: "click", id: action.id }, el, mode, pageHost);
    }
    return { decision: "allow" };
  }

  if (action.type === "attach") {
    if (el.kind !== "file") return { decision: "block", reason: `"${el.label}" is not a file upload field.` };
    return { decision: "allow" }; // the user saved this document in Hepi for exactly this
  }

  if (action.type === "fill" || action.type === "select") {
    if (el.kind === "file") return { decision: "block", reason: "File fields can't be filled by Hepi. Use request_upload." };
    return { decision: "allow" };
  }

  if (action.type === "check") {
    // Ticking a terms/consent box is agreeing on the user's behalf.
    if (action.checked && /\b(agree|accept|consent|terms|privacy policy|declare|certify|confirm)\b/i.test(el.label)) {
      return { decision: "confirm", reason: `Agree to: "${truncate(el.label, 140)}"`, important: true };
    }
    return { decision: "allow" };
  }

  if (action.type === "click") {
    if (el.kind === "file") return { decision: "block", reason: "File pickers must be opened by the user. Use request_upload." };
    if (isImportantClick(el)) {
      return { decision: "confirm", reason: `Click "${truncate(el.label, 80)}"`, important: true };
    }
    // Links that leave the current site.
    if (el.kind === "link" && el.href) {
      try {
        const host = new URL(el.href).host;
        if (host && host !== pageHost) {
          return { decision: "confirm", reason: `Open a link to another site (${host})`, important: false };
        }
      } catch {
        /* relative or javascript: link, treat as same site */
      }
    }
    if (mode === "confirm" && !isStepNavigation(el.label) && el.kind === "button") {
      return { decision: "confirm", reason: `Click "${truncate(el.label, 80)}"`, important: false };
    }
    return { decision: "allow" };
  }

  return { decision: "allow" };
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
