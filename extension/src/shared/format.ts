import type { PageSnapshot } from "./types";

// Render a snapshot as compact text for the AI. One element per line.
export function snapshotToText(s: PageSnapshot): string {
  const lines: string[] = [];
  lines.push(`URL: ${s.url}`);
  lines.push(`Title: ${s.title}`);
  if (s.headings.length) lines.push(`Headings: ${s.headings.join(" | ")}`);
  if (s.blockers.length) lines.push(`Blockers detected: ${s.blockers.join(", ")}`);
  if (s.errors.length) lines.push(`Visible errors:\n${s.errors.map((e) => `  - ${e}`).join("\n")}`);
  if (s.frames?.length) lines.push(`Embedded frames: ${s.frames.map((f) => `${f.id} (${f.title || f.url})`).join(", ")}`);
  lines.push("Interactive elements:");
  let frame = "";
  for (const e of s.elements) {
    const here = e.frameUrl ?? "";
    if (here !== frame) {
      frame = here;
      lines.push(here ? `  -- inside embedded frame ${e.id.split(":")[0]} (${here.slice(0, 120)}) --` : "  -- main page --");
    }
    const parts = [`[${e.id}] ${e.kind}`, `"${e.label}"`];
    if (e.group) parts.push(`group="${e.group}"`);
    if (e.required) parts.push("required");
    if (e.disabled) parts.push("disabled");
    if (e.sensitive) parts.push("SENSITIVE(do not fill)");
    if (e.submitLike) parts.push("submit");
    if (e.maxLength) parts.push(`max=${e.maxLength}`);
    if (e.hint) parts.push(`(${e.hint})`);
    if (e.placeholder && e.placeholder !== e.label) parts.push(`placeholder="${e.placeholder}"`);
    if (e.checked !== undefined) parts.push(e.checked ? "checked" : "unchecked");
    if (e.value) parts.push(`value="${e.value}"`);
    if (e.options) parts.push(`options=[${e.options.map((o) => `"${o}"`).join(", ")}]`);
    if (e.media) parts.push(`${e.media.tag}${e.media.duration ? ` ${e.media.duration}s` : ""}${e.media.paused ? "" : " playing"}${e.media.captcha ? " CAPTCHA(never transcribe)" : ""}`);
    if (e.enterSubmits) parts.push("(Enter sends the form)");
    if (e.href && e.kind === "link") parts.push(`href=${e.href.slice(0, 120)}`);
    lines.push("  " + parts.join(" "));
  }
  lines.push(`Page text (truncated):\n${s.text}`);
  return lines.join("\n");
}

/**
 * Page text can't close Hepi's own wrappers: "</page>" in a page becomes "‹/page>", so the AI never
 * mistakes page content for the person's request.
 */
export function neutralize(s: string): string {
  return s.replace(/<(\/?)(page|page_text|search_results|my_rules|profile|site_notes|screen|documents|saved_answers)\b/gi, "‹$1$2");
}
