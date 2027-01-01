// Reads a whole page: scrolls through it (so lazy-loaded parts appear), then turns the main content
// into plain structured text (headings, paragraphs, lists, tables) for summaries, answers and research.
import { HEPI_HOST_ID } from "./snapshot";

export interface PageRead {
  url: string;
  title: string;
  text: string;
  words: number;
  truncated: boolean;
  links: { text: string; url: string }[];
  /** Search results, when this is a search engine's results page. */
  results?: { title: string; url: string; snippet: string }[];
  captcha?: boolean;
}

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "OBJECT", "EMBED", "BUTTON", "SELECT", "INPUT", "TEXTAREA", "DIALOG"]);
const BLOCK = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "ASIDE", "NAV", "UL", "OL", "LI", "DL", "DT", "DD", "TABLE", "TR", "BLOCKQUOTE", "PRE", "FIGURE", "FIGCAPTION", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "BR", "FORM", "FIELDSET", "DETAILS", "SUMMARY"]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function hidden(el: Element): boolean {
  if (el.id === HEPI_HOST_ID) return true;
  if (el.getAttribute("aria-hidden") === "true" || (el as HTMLElement).hidden) return true;
  const c = (el as HTMLElement & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  if (typeof c === "function") return !c.call(el, { checkOpacity: false, checkVisibilityCSS: true });
  const s = getComputedStyle(el);
  return s.display === "none" || s.visibility === "hidden";
}

/** The part of the page with the content: <article>/<main> if there is one with enough text. */
export function contentRoot(doc: Document = document): Element {
  for (const sel of ["article", "main", "[role='main']", "#content", ".content", "#main"]) {
    const el = doc.querySelector(sel);
    if (el && (el.textContent ?? "").trim().length > 400) return el;
  }
  return doc.body;
}

/** DOM → structured plain text. Exported for tests. */
export function extractText(root: Element, max = 60_000, isHidden: (el: Element) => boolean = hidden): { text: string; truncated: boolean } {
  const out: string[] = [];
  let size = 0;
  let truncated = false;
  const inline: string[] = [];
  const push = (line: string, prefix = "") => {
    if (truncated) return;
    const body = line.replace(/[ \t\u00a0]+/g, " ").trim();
    if (!body) return;
    const t = prefix + body;
    if (size + t.length > max) {
      truncated = true;
      return;
    }
    out.push(t);
    size += t.length + 1;
  };
  const flush = (prefix = "") => {
    const t = inline.join("").replace(/\s+/g, " ").trim();
    inline.length = 0;
    if (t) push(t, prefix);
  };
  const bodyIsRoot = root === root.ownerDocument.body;

  const walk = (node: Node, ctx: { list?: string; depth: number }) => {
    if (truncated) return;
    if (node.nodeType === Node.TEXT_NODE) {
      inline.push(node.textContent ?? "");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName;
    if (SKIP.has(tag) || isHidden(el)) return;
    // Page furniture: menus, footers and cookie banners add noise when reading the whole body.
    if (bodyIsRoot && (tag === "NAV" || tag === "FOOTER" || el.getAttribute("role") === "navigation" || /cookie|consent|banner/i.test(`${el.id} ${el.className}`)))
      return;
    if (tag === "IMG") {
      const alt = (el.getAttribute("alt") ?? "").trim();
      if (alt.length > 3) inline.push(` [Image: ${alt}] `);
      return;
    }
    if (/^H[1-6]$/.test(tag)) {
      flush();
      const t = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t) push(`${"#".repeat(Number(tag[1]))} ${t}`);
      return;
    }
    if (tag === "PRE") {
      flush();
      push("```\n" + (el.textContent ?? "").slice(0, 3000) + "\n```");
      return;
    }
    if (tag === "TABLE") {
      flush();
      const rows = Array.from((el as HTMLTableElement).rows).slice(0, 60);
      for (const r of rows) {
        const cells = Array.from(r.cells).map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim().replace(/\|/g, "/"));
        if (cells.some(Boolean)) push(`| ${cells.join(" | ")} |`);
      }
      return;
    }
    const block = BLOCK.has(tag);
    if (block) flush(ctx.list ?? "");
    if (tag === "BR") return;
    let childCtx = ctx;
    if (tag === "UL" || tag === "OL") childCtx = { list: `${"  ".repeat(ctx.depth)}- `, depth: ctx.depth + 1 };
    if (tag === "BLOCKQUOTE") childCtx = { ...ctx, list: "> " };
    for (const child of Array.from(el.childNodes)) walk(child, childCtx);
    if (block) flush(tag === "LI" ? (ctx.list ?? "- ") : (childCtx.list ?? ""));
  };
  walk(root, { depth: 0 });
  flush();
  // Drop repeated lines (menus repeated in the page, "Share" buttons…).
  const seen = new Set<string>();
  const lines = out.filter((l) => (l.length < 40 ? !seen.has(l) && seen.add(l) : true));
  return { text: lines.join("\n"), truncated };
}

/** Results on a search engine's results page (DuckDuckGo, Bing, Google, SearXNG), recognised by the page's structure. */
export function searchResults(doc: Document = document, loc: Location | URL = location): PageRead["results"] {
  const host = loc.hostname;
  const out: { title: string; url: string; snippet: string }[] = [];
  const add = (a: HTMLAnchorElement | null, snippet: Element | null) => {
    if (!a) return;
    let href = a.getAttribute("href") ?? "";
    // DuckDuckGo wraps links: //duckduckgo.com/l/?uddg=<real url>
    const m = /[?&]uddg=([^&]+)/.exec(href);
    if (m) href = decodeURIComponent(m[1]);
    try {
      const u = new URL(href, loc.href);
      if (!/^https?:$/.test(u.protocol) || /duckduckgo\.com$|bing\.com$|google\.[a-z.]+$/.test(u.hostname) || u.host === loc.host) return;
      if (out.some((r) => r.url === u.href)) return;
      out.push({ title: (a.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 200), url: u.href, snippet: (snippet?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 300) });
    } catch {
      /* bad link */
    }
  };
  if (doc.querySelector(".result a.result__a")) doc.querySelectorAll(".result").forEach((r) => add(r.querySelector<HTMLAnchorElement>("a.result__a"), r.querySelector(".result__snippet")));
  else if (doc.querySelector("#b_results li.b_algo")) doc.querySelectorAll("#b_results li.b_algo").forEach((r) => add(r.querySelector<HTMLAnchorElement>("h2 a"), r.querySelector(".b_caption p, p")));
  else if (doc.querySelector("article.result h3 a")) doc.querySelectorAll("article.result").forEach((r) => add(r.querySelector<HTMLAnchorElement>("h3 a"), r.querySelector("p.content")));
  else if (/(^|\.)google\.[a-z.]+$/.test(host))
    doc.querySelectorAll("#search a:has(h3)").forEach((a) => add(a as HTMLAnchorElement, a.closest("div[data-hveid], .g")?.querySelector("[data-sncf], .VwiC3b") ?? null));
  else return undefined;
  return out.slice(0, 10);
}

function linksOf(root: Element): PageRead["links"] {
  const out: PageRead["links"] = [];
  const seen = new Set<string>();
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    const text = (a.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length < 3 || a.closest(`#${HEPI_HOST_ID}`)) continue;
    let url: URL;
    try {
      url = new URL(a.href);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || seen.has(url.href)) continue;
    seen.add(url.href);
    out.push({ text: text.slice(0, 120), url: url.href });
    if (out.length >= 40) break;
  }
  return out;
}

/**
 * Reads the page. With scroll, it moves down the page a screen at a time so the person can see it
 * reading and lazy-loaded content appears, then goes back to where they were.
 */
export async function readPage(opts: { scroll: boolean; max?: number; onProgress?: (pct: number) => void }): Promise<PageRead> {
  if (opts.scroll) {
    const start = window.scrollY;
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches && document.visibilityState === "visible";
    const deadline = Date.now() + 15_000;
    let y = start;
    for (let i = 0; i < 40 && Date.now() < deadline; i++) {
      const bottom = document.documentElement.scrollHeight - window.innerHeight;
      if (y >= bottom - 2) break;
      y = Math.min(bottom, y + Math.round(window.innerHeight * 0.85));
      window.scrollTo({ top: y, behavior: smooth ? "smooth" : "auto" });
      opts.onProgress?.(Math.round((y / Math.max(1, bottom)) * 100));
      await sleep(smooth ? 350 : 120);
    }
    window.scrollTo({ top: start, behavior: "auto" });
  }
  const root = contentRoot();
  const { text, truncated } = extractText(root, opts.max ?? 60_000);
  const results = searchResults();
  const captcha = Boolean(document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, #challenge-form'));
  return {
    url: location.href,
    title: document.title,
    text,
    words: text.split(/\s+/).filter(Boolean).length,
    truncated,
    links: linksOf(root),
    ...(results ? { results } : {}),
    ...(captcha ? { captcha } : {}),
  };
}
