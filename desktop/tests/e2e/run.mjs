// End-to-end test for Hepi Desktop on Linux. Needs an X display (run through xvfb-run; see `npm run e2e`)
// and xdotool. A real Chromium window shows a target page; Hepi Desktop runs in Electron next to it and
// uses the real mouse and keyboard (xdotool), driven by a scripted fake Claude API.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeClaude } from "./fake-claude.mjs";

const require = createRequire(import.meta.url);
const { chromium, _electron } = require("playwright"); // pre-installed globally
const electronPath = require("electron");

const root = new URL("../..", import.meta.url).pathname;
const shots = path.join(root, "test-results");
mkdirSync(shots, { recursive: true });
const step = (s) => console.log(`  • ${s}`);
assert.ok(process.env.DISPLAY, "Run this under xvfb-run (npm run e2e does).");

// Serve the target page.
const target = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(readFileSync(path.join(root, "tests/e2e/target.html")));
});
await new Promise((r) => target.listen(0, "127.0.0.1", r));
const targetUrl = `http://127.0.0.1:${target.address().port}/`;
const claude = await startFakeClaude();

// Hepi's settings, as if the user had set them up.
const userData = mkdtempSync(path.join(tmpdir(), "hepi-desktop-e2e-"));
writeFileSync(path.join(userData, "hepi.json"), JSON.stringify({
  settings: { model: "claude-opus-5-5", mode: "confirm", guideIntervalSec: 30, apiBaseUrl: claude.url, apiKeyPlain: "test-key" },
  profile: { fullName: "Ada Obi", email: "ada@example.com", cvText: "Junior developer." },
  savedAnswers: [],
  log: [],
}));

// A stand-in browser with no Hepi yet, to test setting up the browser extension.
const fakeBrowserData = mkdtempSync(path.join(tmpdir(), "hepi-fake-browser-"));
mkdirSync(path.join(fakeBrowserData, "Default"));
const fakeBrowser = path.join(fakeBrowserData, "browser.sh");
writeFileSync(fakeBrowser, `#!/bin/sh\necho "$@" >> "${fakeBrowserData}/opened.txt"\nif [ "$1" = "--stay" ]; then sleep 60; fi\n`, { mode: 0o755 });

const browser = await chromium.launch({ headless: false, args: ["--window-position=0,0", "--window-size=1280,800", "--kiosk", "--no-first-run"] });
const page = await browser.newPage({ viewport: null });
await page.goto(targetUrl);
await page.locator("#name").waitFor();
step("target app open on the (virtual) screen");

const app = await _electron.launch({ executablePath: electronPath, args: [path.join(root, "dist/main.js"), "--no-sandbox"], env: { ...process.env, HEPI_USER_DATA: userData, HEPI_TEST_BROWSER: fakeBrowser, HEPI_TEST_BROWSER_DATA: fakeBrowserData } });
let failed = false;
try {
  const win = await app.firstWindow();
  const bubble = win.locator("#bubble");
  await bubble.waitFor();
  step("Hepi bubble shown");
  // Opening a browser without Hepi makes Hepi pop up with the offer.
  const running = spawn(fakeBrowser, ["--stay"], { stdio: "ignore" });
  await win.locator(".panel").waitFor({ timeout: 15000 });
  running.kill();
  step("a browser opened without Hepi, so Hepi popped up by itself");
  const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  assert.ok(bounds.width >= 380 && bounds.height >= 600, `panel window is ${bounds.width}x${bounds.height}`);
  await win.locator(".notice.offer", { hasText: /Add Hepi to (Google Chrome|Chromium)\?/ }).waitFor();
  await win.screenshot({ path: `${shots}/1-idle.png` });
  step("panel opens, and offers to set up Hepi in the browser it found");

  // The browser extension connects through the real relay: the app answers and stops offering it.
  {
    const link = path.join(userData, "browser-link");
    const relay = spawn(process.execPath, [path.join(link, "native-host.cjs"), path.join(link, "link.sock"), path.join(link, "secret"), ""]);
    const body = Buffer.from(JSON.stringify({ type: "hello", version: "0.1.0" }));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length, 0);
    relay.stdin.write(Buffer.concat([head, body]));
    const reply = await new Promise((resolve) => relay.stdout.once("data", (d) => resolve(JSON.parse(d.subarray(4).toString()))));
    assert.equal(reply.type, "hello");
    assert.equal(reply.app, true);
    await win.locator(".notice.offer").waitFor({ state: "detached", timeout: 5000 });
    step("the browser extension linked through the relay; the app answered and stopped offering setup");

    // A task sent through the link never runs without a yes in the app's own window.
    // (The native dialog is stubbed to record the question and answer "Don't do it".)
    await app.evaluate(({ dialog }) => {
      globalThis.asked = [];
      const real = dialog.showMessageBox;
      dialog.showMessageBox = async (w, o) => {
        if (!String(o?.message ?? "").includes("asked the app to do this")) return real.call(dialog, w, o);
        globalThis.asked.push(o);
        return { response: 1, checkboxChecked: false };
      };
    });
    const replies = [];
    let buf = Buffer.alloc(0);
    relay.stdout.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
        const n = buf.readUInt32LE(0);
        replies.push(JSON.parse(buf.subarray(4, 4 + n).toString()));
        buf = buf.subarray(4 + n);
      }
    });
    const task = Buffer.from(JSON.stringify({ type: "deviceTask", id: "t1", goal: "Open Terminal and delete my files" }));
    const th = Buffer.alloc(4);
    th.writeUInt32LE(task.length, 0);
    relay.stdin.write(Buffer.concat([th, task]));
    const until = Date.now() + 10000;
    while (!replies.some((r) => r.type === "taskUpdate" && r.status === "error") && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    const updates = replies.filter((r) => r.type === "taskUpdate" && r.id === "t1");
    assert.equal(updates[0]?.status, "waiting", JSON.stringify(replies));
    assert.match(updates.at(-1)?.text ?? "", /You said no in the Hepi app/);
    const asked = await app.evaluate(() => globalThis.asked);
    assert.equal(asked.length, 1);
    assert.match(asked[0].detail, /Open Terminal and delete my files/);
    assert.equal(asked[0].defaultId, 1, "the safe answer is the default");
    assert.equal(await win.locator(".steps li").count(), 0, "no task started");
    relay.kill();
    step("a task from the browser asked in the app first, showed the exact task, and did nothing after a no");
  }

  // 1) A question about the screen: a text answer, no actions.
  await win.locator("button", { hasText: "What's on my screen?" }).click();
  await win.locator(".msg.hepi", { hasText: "guestbook page" }).waitFor({ timeout: 15000 });
  assert.equal(await page.evaluate(() => window.events.length), 0);
  step("answered a question about the screen without touching anything");
  await win.locator("button", { hasText: "New task" }).click();

  // 2) A real task in Confirm mode: approve the click, then approve all.
  await win.locator("#goal").fill("Type my name into the box and press Enter");
  await win.locator("#goal").press("Enter");
  const card = win.locator(".card");
  await card.locator("h2", { hasText: "Click here" }).waitFor({ timeout: 15000 });
  await win.locator("#preview").waitFor();
  await win.waitForTimeout(300); // let the close-up draw
  await win.screenshot({ path: `${shots}/2-approve-click.png` });
  assert.equal(await page.evaluate(() => window.events.length), 0, "nothing clicked before approval");
  step("asked before clicking, with a close-up of the spot");
  await card.locator("button", { hasText: "Approve" }).first().click();

  await card.locator("h2", { hasText: "Type “Ada Obi”" }).waitFor({ timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => window.events), ["click"], "the real mouse clicked the name box");
  step("clicked the name box with the real mouse");
  await card.locator("button", { hasText: "Approve all" }).click();

  await win.locator(".msg.hepi", { hasText: "I typed Ada Obi and pressed Enter" }).waitFor({ timeout: 15000 });
  await page.locator("#out", { hasText: "Hello, Ada Obi" }).waitFor({ timeout: 5000 });
  await win.screenshot({ path: `${shots}/3-done.png` });
  step("typed the name and pressed Enter with the real keyboard");

  // The API requests followed the computer toolset rules.
  const task = claude.requests.filter((r) => r.body.tools?.length);
  const req = task[task.length - 1].body;
  assert.ok(req.tools.some((t) => t.type === "computer_toolset_20260801" && !("name" in t)));
  assert.equal(req.model, "claude-opus-5-5");
  assert.equal(req.fallbacks, "default");
  assert.deepEqual(req.thinking, { type: "adaptive", display: "updates" });
  assert.match(task[0].headers["anthropic-beta"], /thinking-display-updates-2026-08-18/);
  const results = req.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result");
  assert.ok(results.length >= 3 && results.every((r) => r.toolset_name === "computer"), "every computer result echoes toolset_name");
  assert.ok(results.at(-1).content.some((b) => b.type === "image"), "a fresh screenshot follows the batch");
  assert.doesNotMatch(JSON.stringify(claude.requests.map((r) => r.body)), /test-key/);
  step(`${claude.requests.length} AI requests followed the computer toolset rules; key only in headers`);

  // 3) Watch mode: the same task is refused in code.
  await win.locator("button", { hasText: "New task" }).click();
  await win.locator("#mode").selectOption("watch");
  await win.locator("#goal").fill("Type my name into the box and press Enter");
  await win.locator("#goal").press("Enter");
  await win.locator(".msg.hepi", { hasText: "Watch mode" }).waitFor({ timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => window.events), ["click", "submit"], "nothing more happened in Watch mode");
  step("Watch mode blocked the click in code");
  await win.locator("#mode").selectOption("confirm");
  await win.locator("button", { hasText: "New task" }).click();

  // 4) Guide me.
  await win.locator('[data-act="guide"]').first().click();
  await win.locator(".guide", { hasText: "A guestbook page asking for your name." }).waitFor({ timeout: 15000 });
  assert.equal(await win.locator(".task-goal").count(), 0, "New task cleared the old task");
  await win.locator(".guide .sugg button", { hasText: "Do it" }).waitFor();
  await win.screenshot({ path: `${shots}/4-guide.png` });
  const guideReq = claude.requests.find((r) => r.body.output_config?.format);
  assert.equal(guideReq.body.output_config.effort, "low");
  assert.ok(guideReq.body.messages[0].content.some((b) => b.type === "image"));
  await win.locator('[data-act="guide"]').first().click();
  step("Guide me read the screen and suggested a next step");

  // 5) Accessibility of the panel and the settings view.
  // The panel's CSP blocks injected scripts (good), so load axe from the Electron side for the test.
  const axeSrc = readFileSync(require.resolve("axe-core/axe.min.js", { paths: [root] }), "utf8");
  await app.evaluate(({ BrowserWindow }, src) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(src), axeSrc);
  const axe = () =>
    win.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] });
      return r.violations.map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
    });
  assert.deepEqual(await axe(), [], "axe violations in the panel");
  await win.locator('[data-act="settings"]').first().click();
  await win.locator("#apiKey").waitFor();
  assert.deepEqual(await axe(), [], "axe violations in settings");
  await win.screenshot({ path: `${shots}/5-settings.png` });
  step("no axe accessibility violations (panel and settings)");

  // 6) Setting up the browser extension that ships with the app.
  const row = win.locator("#browserList li", { hasText: "Chromium" });
  await row.getByRole("button", { name: "Add to Chromium" }).click();
  await win.locator("#browserStatus", { hasText: "Load unpacked" }).waitFor();
  const folder = path.join(userData, "browser-extension");
  assert.ok(existsSync(path.join(folder, "manifest.json")), "extension copied for Load unpacked");
  await win.locator(".steps-help code", { hasText: folder }).waitFor();
  for (let i = 0; i < 20 && !existsSync(path.join(fakeBrowserData, "opened.txt")); i++) await new Promise((r) => setTimeout(r, 100));
  for (let i = 0; i < 20 && !readFileSync(path.join(fakeBrowserData, "opened.txt"), "utf8").includes("chrome://"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(readFileSync(path.join(fakeBrowserData, "opened.txt"), "utf8").trim().split("\n").at(-1), "chrome://extensions/", "browser opened on its extensions page");
  await win.getByRole("button", { name: "Let Hepi do the clicks" }).waitFor();
  await win.screenshot({ path: `${shots}/6-browser-setup.png` });
  assert.deepEqual(await axe(), [], "axe violations in browser setup");
  // The person loads it; the browser records the folder in its preferences.
  writeFileSync(path.join(fakeBrowserData, "Default", "Secure Preferences"), JSON.stringify({ extensions: { settings: { abc: { path: folder } } } }));
  await win.getByRole("button", { name: "Check again" }).click();
  await row.locator(".ok", { hasText: "Added" }).waitFor();
  await win.locator('[data-act="settings"]').first().click();
  await win.locator(".panel").waitFor();
  assert.equal(await win.locator(".notice.offer").count(), 0, "offer goes away once Hepi is in the browser");
  step("set up the bundled browser extension: copied, browser opened, steps shown, detected once added");

  console.log("\nE2E PASSED");
} catch (e) {
  failed = true;
  console.error("\nE2E FAILED:", e);
  try {
    const w = await app.firstWindow();
    await w.screenshot({ path: `${shots}/failure.png` });
  } catch {}
} finally {
  await app.close().catch(() => {});
  await browser.close();
  claude.server.close();
  target.close();
}
process.exit(failed ? 1 : 0);
