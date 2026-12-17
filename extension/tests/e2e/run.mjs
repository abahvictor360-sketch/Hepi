// End-to-end test: loads the built extension in Chromium and fills a 3-page job application
// against a scripted fake Claude API. Run `npm run build` first. Usage: node tests/e2e/run.mjs
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeClaude } from "./fake-claude.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright"); // pre-installed globally

const root = new URL("../..", import.meta.url).pathname;
const dist = path.join(root, "dist");
const fixtures = path.join(root, "tests/fixtures");
const shots = path.join(root, "test-results");
mkdirSync(shots, { recursive: true });

function serveFixtures() {
  const server = http.createServer((req, res) => {
    const p = path.join(fixtures, decodeURIComponent(new URL(req.url, "http://x").pathname));
    try {
      const body = readFileSync(p);
      res.writeHead(200, { "content-type": p.endsWith(".css") ? "text/css" : "text/html" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

const step = (s) => console.log(`  • ${s}`);

const site = await serveFixtures();
const claude = await startFakeClaude();
const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), "hepi-e2e-")), {
  headless: true,
  channel: "chromium", // full Chromium (new headless) supports extensions
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  viewport: { width: 1280, height: 860 },
  bypassCSP: true, // test only: lets the axe accessibility checker run on the settings page
});

let failed = false;
try {
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent("serviceworker");
  step("extension loaded");

  await sw.evaluate(
    async ({ api }) => {
      await chrome.storage.local.set({
        settings: { apiKey: "test-key", model: "claude-opus-5-5", mode: "confirm", disabledSites: [], apiBaseUrl: api },
        profile: {
          fullName: "Ada Obi",
          email: "ada@example.com",
          phone: "+234 801 234 5678",
          address: "",
          city: "Lagos",
          country: "Nigeria",
          nationality: "",
          dateOfBirth: "",
          links: "",
          cvText: "Junior developer. 2 years building JavaScript tools. Customer support experience.",
          tone: "friendly",
          answerLength: "short",
          extraNotes: "",
        },
      });
    },
    { api: claude.url },
  );
  // Close the welcome/options tab opened on install.
  for (const p of context.pages()) if (p.url().startsWith("chrome-extension://")) await p.close();

  const page = await context.newPage();
  await page.goto(`${site.url}/job/page1.html`);
  const bubble = page.locator("#hepi-root .bubble");
  await bubble.waitFor();
  step("Hepi bubble shown on the page");

  await bubble.click();
  const panel = page.locator("#hepi-root .panel");
  await panel.locator("text=Fill this form").waitFor();
  await page.screenshot({ path: `${shots}/1-idle.png` });
  step("panel opens with quick actions");

  await panel.locator("button", { hasText: "Fill this form" }).click();

  // Page 2: question card for salary.
  const answer = panel.locator("#hepi-answer");
  await answer.waitFor({ timeout: 20000 });
  assert.equal(new URL(page.url()).pathname, "/job/page2.html");
  const q = new URL(page.url()).searchParams;
  assert.equal(q.get("name"), "Ada Obi");
  assert.equal(q.get("email"), "ada@example.com");
  assert.equal(q.get("country"), "Nigeria");
  step("page 1 filled from profile and Next clicked");
  await page.screenshot({ path: `${shots}/2-question.png` });
  await answer.fill("₦450,000 per month");
  await panel.locator("button", { hasText: "Answer" }).click();
  step("answered Hepi's question");

  // Upload request: skip it.
  await panel.locator("text=Please attach: your CV (PDF)").waitFor({ timeout: 10000 });
  await page.screenshot({ path: `${shots}/3-upload.png` });
  await panel.locator(".card button", { hasText: "Skip" }).click();
  step("skipped the CV upload");

  // Page 3: approval to tick the terms box.
  await panel.locator(".card", { hasText: "Agree to" }).waitFor({ timeout: 20000 });
  assert.equal(new URL(page.url()).pathname, "/job/page3.html");
  const q2 = new URL(page.url()).searchParams;
  assert.equal(q2.get("years"), "1-3");
  assert.equal(q2.get("relocate"), "yes");
  assert.equal(q2.get("salary"), "₦450,000 per month");
  assert.match(q2.get("why") ?? "", /JavaScript/);
  step("page 2 filled, including an AI-written answer");
  await panel.locator("button", { hasText: "Approve" }).click();
  step("approved ticking the terms box");

  // Final submit: approval with a review of everything filled.
  const review = panel.locator(".card .review");
  await review.waitFor({ timeout: 10000 });
  const reviewText = await review.innerText();
  assert.match(reviewText, /Ada Obi/);
  assert.match(reviewText, /Written by Hepi/);
  assert.equal(new URL(page.url()).pathname, "/job/page3.html", "must not submit before approval");
  await page.screenshot({ path: `${shots}/4-review.png` });
  step("review shown before submitting, nothing submitted yet");
  await panel.locator("button", { hasText: "Approve" }).click();

  await page.waitForURL(/done\.html/, { timeout: 10000 });
  await panel.locator(".msg.hepi", { hasText: "Your application was submitted" }).waitFor({ timeout: 10000 });
  await page.screenshot({ path: `${shots}/5-done.png` });
  step("submitted after approval and Hepi finished");

  // Saved answer + log stored locally.
  const stored = await sw.evaluate(() => chrome.storage.local.get(["savedAnswers", "log"]));
  assert.equal(stored.savedAnswers?.[0]?.answer, "₦450,000 per month");
  assert.ok(stored.log.length > 5);
  step("answer remembered and activity logged");

  // Requests: correct headers, model and safety settings.
  const first = claude.requests[0];
  assert.equal(first.body.model, "claude-opus-5-5");
  assert.equal(first.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.ok(first.headers["x-api-key"] === "test-key" || first.headers.authorization === "Bearer test-key");
  assert.deepEqual(first.body.fallbacks, "default");
  const firstText = first.body.messages[0].content[0].text;
  assert.match(firstText, /<profile>/);
  assert.doesNotMatch(JSON.stringify(claude.requests.map((r) => r.body)), /test-key/);
  step(`${claude.requests.length} AI requests, profile sent, key only in header`);

  // Stop with Esc: start a question task and stop it at once.
  await panel.locator("button", { hasText: "New task" }).click();
  await panel.locator("text=What's on this page?").waitFor();

  // Dark mode screenshot of the panel.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/6-dark.png` });

  // Accessibility scan of the panel (axe-core, WCAG 2.2 AA).
  const axePath = require.resolve("axe-core", { paths: [root] });
  await page.addScriptTag({ path: axePath });
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500); // let colour transitions finish
    const results = await page.evaluate(async () => {
      // eslint-disable-next-line no-undef
      const r = await axe.run({ include: [["#hepi-root"]] }, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"] });
      return r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.map((n) => `${n.target.join(" ")} ${n.any.map((a) => a.message).join(" ")}`).join(" | ")}`);
    });
    assert.deepEqual(results, [], `axe violations in ${scheme} mode`);
  }
  step("no axe accessibility violations in the panel (light and dark)");

  // Settings page renders and passes axe too.
  const opts = await context.newPage();
  await opts.goto(`chrome-extension://${new URL(sw.url()).host}/options.html`);
  await opts.locator("#fullName").waitFor();
  assert.equal(await opts.locator("#fullName").inputValue(), "Ada Obi");
  await opts.addScriptTag({ path: axePath });
  const optViolations = await opts.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] });
    return r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.map((n) => `${n.target.join(" ")} ${n.any.map((a) => a.message).join(" ")}`).join(" | ")}`);
  });
  assert.deepEqual(optViolations, [], "axe violations on the settings page");
  await opts.screenshot({ path: `${shots}/7-settings.png`, fullPage: false });
  step("settings page shows the profile and passes axe");

  console.log("\nE2E PASSED");
} catch (e) {
  failed = true;
  console.error("\nE2E FAILED:", e);
  try {
    const p = context.pages().find((x) => x.url().startsWith("http"));
    if (p) await p.screenshot({ path: `${shots}/failure.png` });
  } catch {}
} finally {
  await context.close();
  claude.server.close();
  site.server.close();
}
process.exit(failed ? 1 : 0);
