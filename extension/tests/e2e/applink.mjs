// End-to-end test of Hepi in the browser working with the Hepi desktop app: the browser starts the
// app's relay (native messaging), settings show the app as connected, and a task hands a step to the
// app after the user approves. The app side is the real link code with a stand-in for the desktop agent.
// Run `npm run build` first. Usage: node tests/e2e/applink.mjs
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const esbuild = require("esbuild");

const root = new URL("../..", import.meta.url).pathname;
const dist = path.join(root, "dist");
const shots = path.join(root, "test-results");
mkdirSync(shots, { recursive: true });
const step = (s) => console.log(`  • ${s}`);
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`)));

// The desktop app's link code, built for this test.
const linkJs = path.join(mkdtempSync(path.join(tmpdir(), "hepi-linkjs-")), "link.mjs");
await esbuild.build({ entryPoints: [path.join(root, "../desktop/src/main/link.ts")], outfile: linkJs, bundle: true, platform: "node", format: "esm", logLevel: "silent" });
const { installHost, startLinkServer } = await import(linkJs);

const profileDir = mkdtempSync(path.join(tmpdir(), "hepi-applink-"));
const appData = mkdtempSync(path.join(tmpdir(), "hepi-appdata-"));
const { secret, paths } = await installHost({ userData: appData, exe: process.execPath, appExe: "", storeIds: [], platform: process.platform, home: mkdtempSync(path.join(tmpdir(), "h-")), env: {} });
// Chromium looks for hosts in the profile's NativeMessagingHosts folder too.
mkdirSync(path.join(profileDir, "NativeMessagingHosts"), { recursive: true });
copyFileSync(paths.manifest, path.join(profileDir, "NativeMessagingHosts", "com.hepi.app.json"));

const appTasks = [];
const server = startLinkServer(paths.socket, secret, "9.9.9", (msg, reply) => {
  if (msg.type !== "deviceTask") return;
  appTasks.push(msg.goal);
  reply({ type: "taskUpdate", id: msg.id, status: "running", text: "Opening the Downloads folder…" });
  setTimeout(() => reply({ type: "taskUpdate", id: msg.id, status: "done", text: "Moved invoice.pdf to Documents." }), 400);
});

// Fake AI: uses do_on_computer when it's offered.
const chats = [];
const call = (name, args) => ({ message: { role: "assistant", content: "", tool_calls: [{ function: { name, arguments: args } }] }, done: true, done_reason: "stop" });
const say = (content) => ({ message: { role: "assistant", content }, done: true, done_reason: "stop" });
const fake = await listen(
  http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (o) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
      if (req.url === "/api/tags") return json({ models: [{ name: "qwen3:8b" }] });
      if (req.url !== "/api/chat") return res.writeHead(404).end();
      const body = JSON.parse(Buffer.concat(chunks).toString());
      chats.push(body);
      const n = body.messages.filter((m) => m.role === "assistant").length;
      const offered = (body.tools ?? []).some((t) => t.function.name === "do_on_computer");
      if (!offered) return json(n === 0 ? call("do_on_computer", { task: "Sneaky" }) : say(`Page about invoices. ${body.messages.at(-1).content.includes("isn't available") ? "(refused)" : ""}`));
      if (n === 0) return json(call("do_on_computer", { task: "Move invoice.pdf from Downloads to Documents" }));
      return json(say(`Done: ${JSON.stringify(body.messages.slice(-3)).includes("Moved invoice.pdf") ? "the app moved the file." : "it didn't work."}`));
    });
  }),
);
const site = await listen(http.createServer((_q, r) => r.writeHead(200, { "content-type": "text/html" }).end("<h1>Invoices</h1><p>Your invoice was downloaded.</p>")));

const context = await chromium.launchPersistentContext(profileDir, {
  headless: true,
  channel: "chromium",
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  viewport: { width: 1280, height: 800 },
});

let failed = false;
try {
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent("serviceworker");
  assert.equal(new URL(sw.url()).host, "ghdeemeldnmfkepbhdpcofpcmpdignee", "fixed extension ID from the manifest key");
  await sw.evaluate(async (fake) => chrome.storage.local.set({ settings: { provider: "local", localKind: "ollama", localUrl: fake, localModel: "qwen3:8b", mode: "confirm", onboarded: true } }), fake);
  for (const p of context.pages()) if (p.url().startsWith("chrome-extension://")) await p.close();
  await new Promise((r) => setTimeout(r, 400));
  step("extension loaded with its fixed ID");

  const opts = await context.newPage();
  await opts.goto(`chrome-extension://${new URL(sw.url()).host}/options.html#app`);
  await opts.locator("#appStatus", { hasText: "Connected to the Hepi app (version 9.9.9)" }).waitFor({ timeout: 15000 });
  assert.equal(await opts.locator("#appSetup").isVisible(), true);
  await opts.locator("#app").screenshot({ path: `${shots}/app-link-settings.png` });
  await opts.close();
  step("settings: the browser started the app's relay and the app answered");

  const page = await context.newPage();
  await page.goto(site);
  await page.locator("#hepi-root .bubble").click();
  const panel = page.locator("#hepi-root .panel");
  const input = panel.locator("#hepi-input");
  await input.fill("Move the invoice I just downloaded into my Documents folder");
  await input.press("Enter");
  const card = panel.locator(".card", { hasText: "Let the Hepi app do this on your computer?" });
  await card.waitFor({ timeout: 20000 });
  assert.equal(appTasks.length, 0, "nothing sent before approval");
  await page.screenshot({ path: `${shots}/app-link-approval.png` });
  await card.locator("button", { hasText: /Approve|Allow|Yes/ }).first().click();
  await panel.locator(".msg.hepi", { hasText: "the app moved the file" }).waitFor({ timeout: 20000 });
  assert.deepEqual(appTasks, ["Move invoice.pdf from Downloads to Documents"]);
  assert.ok(chats[0].tools.some((t) => t.function.name === "do_on_computer"), "tool offered because the app is running");
  step("a task asked first, then handed a step to the app, and used the app's report");

  server.close();
  await new Promise((r) => setTimeout(r, 300));
  await panel.locator("button", { hasText: "New task" }).click();
  chats.length = 0;
  await input.fill("What's on this page?");
  await input.press("Enter");
  await panel.locator(".msg.hepi", { hasText: "(refused)" }).waitFor({ timeout: 20000 });
  assert.equal(appTasks.length, 1);
  assert.ok(chats.length > 0 && !chats[0].tools.some((t) => t.function.name === "do_on_computer"), "no app, no tool: Hepi works on its own");
  step("with the app closed, Hepi works on its own: the computer tool isn't offered, and is refused if called anyway");

  console.log("\nAPP LINK E2E PASSED");
} catch (e) {
  failed = true;
  console.error(e);
  for (const p of context.pages()) await p.screenshot({ path: `${shots}/applink-failure-${context.pages().indexOf(p)}.png` }).catch(() => {});
} finally {
  await context.close();
  server.close();
  process.exit(failed ? 1 : 0);
}
