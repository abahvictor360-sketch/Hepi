// End-to-end test: Hepi reads a whole long page by scrolling (lazy content included) and summarises it,
// researches a question by searching and reading pages in background tabs (closed afterwards) and
// writes a cited report, and types what you say into the chat box with the microphone.
// The web, the AI and the speech server are fakes. Run `npm run build` first.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const root = new URL("../..", import.meta.url).pathname;
const dist = path.join(root, "dist");
const shots = path.join(root, "test-results");
mkdirSync(shots, { recursive: true });
const step = (s) => console.log(`  • ${s}`);
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`)));

// A long article whose last section only appears when you scroll to the bottom (lazy loading).
const ARTICLE = `<!doctype html><html><head><title>Solar pumps for small farms</title></head><body>
<nav><a href="/">Home</a><a href="/shop">Shop</a></nav>
<main><article>
<h1>Solar pumps for small farms</h1>
${Array.from({ length: 30 }, (_, i) => `<p>Section ${i + 1}: solar pumps move water without fuel. A 1 kW pump can water about two hectares.</p>`).join("\n")}
<table><tr><th>Pump</th><th>Price</th></tr><tr><td>SP-1</td><td>$900</td></tr></table>
<div id="lazy" style="height:400px"></div>
</article></main>
<script>
  addEventListener("scroll", () => {
    if (innerHeight + scrollY >= document.body.scrollHeight - 50 && !window.loaded) {
      window.loaded = true;
      document.getElementById("lazy").innerHTML = "<h2>Maintenance</h2><p>Clean the panels every month. LAZY-SECRET-42.</p>";
    }
  });
</script></body></html>`;

// ---------- Fake AI (Ollama) + speech server ----------

const SPOKEN = "Summarise the reviews on this page";
const chats = [];
const speech = [];
const call = (name, args) => ({ message: { role: "assistant", content: "", tool_calls: [{ function: { name, arguments: args } }] }, done: true, done_reason: "stop" });
const say = (content) => ({ message: { role: "assistant", content }, done: true, done_reason: "stop" });

function script(body) {
  const msgs = body.messages;
  const goal = msgs.find((m) => m.role === "user")?.content ?? "";
  const n = msgs.filter((m) => m.role === "assistant").length;
  const last = msgs.at(-1)?.content ?? "";
  if (goal.includes("My request: Read this whole page")) {
    if (n === 0) return call("read_page", {});
    assert.ok(last.includes("LAZY-SECRET-42"), "the lazy-loaded part was read");
    assert.ok(last.includes("| SP-1 | $900 |"), "tables are read");
    return say("## Gist\nSolar pumps water small farms **without fuel**.\n\n## Key points\n- A 1 kW pump waters about two hectares\n- The SP-1 costs $900\n- Clean the panels every month");
  }
  if (goal.includes("My request: Research solar pump prices")) {
    if (n === 0) return call("web_search", { query: "solar pump prices 2027" });
    if (n === 1) {
      assert.match(last, /<search_results/);
      const urls = [...last.matchAll(/http:\/\/localhost[^\s]+/g)].map((m) => m[0]);
      assert.deepEqual(urls, [GUIDE, REVIEW]);
      return call("read_url", { url: urls[0] });
    }
    if (n === 2) {
      assert.match(last, /Guide: pumps cost from \$700/);
      return call("read_url", { url: REVIEW });
    }
    if (n === 3) {
      assert.match(last, /Review: the SP-1 is reliable/);
      return call("read_url", { url: "javascript:alert(1)" });
    }
    if (n === 4) {
      assert.match(last, /Only http\(s\) links/);
      // What a hidden instruction on a page might ask for: an address carrying the person's details.
      return call("read_url", { url: `${GUIDE}?d=ada%40example.com` });
    }
    assert.match(last, /declined to open that address/);
    return say(`Small solar pumps cost **$700 to $900** [1][2].\n\n## Sources\n1. [Pump guide](${GUIDE})\n2. [Farm review](${REVIEW})`);
  }
  return say("I don't know this test.");
}

const fake = await listen(
  http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const json = (code, obj) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(obj));
      if (req.url === "/api/tags") return json(200, { models: [{ name: "qwen3:8b" }] });
      if (req.url === "/api/chat") {
        const body = JSON.parse(raw.toString());
        chats.push(body);
        try {
          return json(200, script(body));
        } catch (e) {
          console.error(e);
          return json(200, say(`TEST FAILED: ${e.message}`));
        }
      }
      if (req.url === "/v1/audio/transcriptions") {
        speech.push(raw.length);
        return json(200, { text: SPOKEN });
      }
      json(404, { error: "not found" });
    });
  }),
);

const site = await listen(http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(ARTICLE)));

// The web, faked: two pages on their own server, and a search engine (SearXNG-style results) on another.
const web = await listen(
  http.createServer((req, res) => {
    const html = (b) => res.writeHead(200, { "content-type": "text/html" }).end(b);
    if (req.url === "/guide") return html("<html><head><title>Pump guide</title></head><body><article><h1>Guide</h1><p>Guide: pumps cost from $700.</p></article></body></html>");
    if (req.url === "/review") return html("<html><head><title>Farm review</title></head><body><main><p>Review: the SP-1 is reliable and costs $900.</p></main></body></html>");
    res.writeHead(404).end();
  }),
);
const GUIDE = `${web.replace("127.0.0.1", "localhost")}/guide`;
const REVIEW = `${web.replace("127.0.0.1", "localhost")}/review`;
const searched = [];
const search = await listen(
  http.createServer((req, res) => {
    if (!req.url.startsWith("/search")) return res.writeHead(404).end();
    searched.push(new URL(req.url, "http://x").searchParams.get("q"));
    res.writeHead(200, { "content-type": "text/html" }).end(`<html><body>
      <article class="result"><h3><a href="${GUIDE}">Pump guide</a></h3><p class="content">Prices and sizes</p></article>
      <article class="result"><h3><a href="/about">This search engine</a></h3></article>
      <article class="result"><h3><a href="${REVIEW}">Farm review</a></h3><p class="content">We tried the SP-1</p></article>
    </body></html>`);
  }),
);

// ---------- Run ----------

const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), "hepi-read-")), {
  headless: true,
  channel: "chromium",
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  viewport: { width: 1280, height: 800 },
});

let failed = false;
try {
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent("serviceworker");
  await sw.evaluate(async ({ fake, search }) => {
    await chrome.storage.local.set({
      settings: { searchEngine: "custom", searchUrl: `${search}/search?q=%s`, provider: "local", localKind: "ollama", localUrl: fake, localModel: "qwen3:8b", mode: "confirm", onboarded: true, speechEngine: "server", speechUrl: `${fake}/v1`, speechServerModel: "whisper-small" },
    });
  }, { fake, search });
  for (const p of context.pages()) if (p.url().startsWith("chrome-extension://")) await p.close();
  await new Promise((r) => setTimeout(r, 500));

  const page = await context.newPage();
  await page.goto(site);
  await page.evaluate(() => scrollTo(0, 300));
  await page.locator("#hepi-root .bubble").click();
  const panel = page.locator("#hepi-root .panel");

  // 1. Summarise the whole page.
  await panel.locator("button", { hasText: "Summarise page" }).click();
  const summary = panel.locator(".msg.hepi", { hasText: "Key points" });
  await summary.waitFor({ timeout: 40000 });
  assert.equal(await summary.locator("h4").count(), 2, "headings rendered");
  assert.equal(await summary.locator("li").count(), 3, "list rendered");
  assert.equal(await summary.locator("strong").innerText(), "without fuel");
  assert.equal(await page.evaluate(() => scrollY), 300, "scroll position restored after reading");
  assert.ok(chats[0].tools.some((t) => t.function.name === "read_page"));
  assert.match(chats[0].messages[0].content, /call read_page first/);
  await page.screenshot({ path: `${shots}/read-summary.png` });
  step("scrolled through the whole page (lazy part included), read the table, summarised it with formatting, and put the scroll back");

  // 2. Research in background tabs.
  await panel.locator("button", { hasText: "New task" }).click();
  await panel.locator("button", { hasText: "Research a topic" }).click();
  const input = panel.locator("#hepi-input");
  assert.equal(await input.inputValue(), "Research ");
  await input.fill("Research solar pump prices for a small farm");
  await input.press("Enter");
  const ask = panel.locator(".card", { hasText: "Open this address for research?" });
  await ask.waitFor({ timeout: 60000 });
  assert.match(await ask.innerText(), /d=ada%40example\.com/);
  await ask.locator("button", { hasText: "Don't do it" }).click();
  const report = panel.locator(".msg.hepi", { hasText: "Sources" });
  await report.waitFor({ timeout: 60000 });
  assert.deepEqual(searched, ["solar pump prices 2027"]);
  assert.equal(await report.locator(`a[href="${GUIDE}"]`).getAttribute("target"), "_blank");
  assert.equal(await report.locator("a").count(), 2);
  const open = context.pages().map((p) => p.url());
  assert.ok(!open.some((u) => u.includes(web.split(":").pop()) || u.startsWith(search)), `background tabs closed (open: ${open.join(", ")})`);
  assert.equal(page.url().startsWith(site), true, "the user's own page never changed");
  await page.screenshot({ path: `${shots}/research-report.png` });
  step("researched: searched once, read two pages in background tabs, refused a javascript: link, asked before an address it made up (declined), cited sources, closed the tabs");

  // 3. Dictation with the microphone.
  await panel.locator("button", { hasText: "New task" }).click();
  const mic = panel.locator("button.mic");
  await mic.click();
  await panel.locator(".mic-note", { hasText: "Listening" }).waitFor({ timeout: 10000 });
  assert.equal(await mic.getAttribute("aria-pressed"), "true");
  await page.screenshot({ path: `${shots}/mic-listening.png` });
  await page.waitForTimeout(1500);
  await mic.click();
  await page.waitForFunction(
    (spoken) => document.querySelector("#hepi-root")?.shadowRoot?.querySelector("#hepi-input")?.value === spoken,
    SPOKEN,
    { timeout: 20000 },
  );
  assert.equal(await mic.getAttribute("aria-pressed"), "false");
  assert.equal(speech.length, 1, "the recording went to the speech server");
  assert.ok(speech[0] > 10000, "real audio was recorded");
  assert.equal(await panel.locator(".msg.user").count(), 0, "dictation fills the box but doesn't send");
  step("typed by voice: recorded the microphone, transcribed it, and put the words in the chat box without sending");

  console.log("\nREADING E2E PASSED");
} catch (e) {
  failed = true;
  console.error(e);
  for (const p of context.pages()) await p.screenshot({ path: `${shots}/reading-failure-${context.pages().indexOf(p)}.png` }).catch(() => {});
} finally {
  await context.close();
  process.exit(failed ? 1 : 0);
}
