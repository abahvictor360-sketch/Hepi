// End-to-end test of Hepi with a LOCAL model and a speech server, no Claude key:
// transcribe page audio into a box, correct existing text (with review and undo), move between pages,
// follow the user's own rules, and Guide me. A fake Ollama + speech server stands in for the real ones.
// Run `npm run build` first. Usage: node tests/e2e/local.mjs
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const root = new URL("../..", import.meta.url).pathname;
const dist = path.join(root, "dist");
const fixtures = path.join(root, "tests/fixtures");
const shots = path.join(root, "test-results");
mkdirSync(shots, { recursive: true });
const step = (s) => console.log(`  • ${s}`);

/** 2 seconds of a 440 Hz tone, 44.1 kHz stereo: Hepi must decode and convert it to 16 kHz mono. */
function toneWav() {
  const rate = 44100, secs = 2, ch = 2, n = rate * secs;
  const buf = Buffer.alloc(44 + n * ch * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * ch * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(ch, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * ch * 2, 28); buf.writeUInt16LE(ch * 2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * ch * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000);
    for (let c = 0; c < ch; c++) buf.writeInt16LE(v, 44 + (i * ch + c) * 2);
  }
  return buf;
}

function listen(server) {
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`)));
}

const site = await listen(
  http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p === "/speech.wav") return res.writeHead(200, { "content-type": "audio/wav" }).end(toneWav());
    try {
      const body = readFileSync(path.join(fixtures, p.endsWith("/") ? `${p}index.html` : p));
      res.writeHead(200, { "content-type": "text/html" }).end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  }),
);

// ---------- Fake Ollama + speech server ----------

const TRANSCRIPT = "Please describe a project you are proud of.";
const chats = [];
const speech = [];
let refusedOrigin = 0;

function elementsOf(pageText) {
  const out = [];
  for (const line of pageText.split("\n")) {
    const m = line.match(/^\s+\[((?:f\d+:)?e\d+)\] (\w+) "([^"]*)"/);
    if (m) out.push({ id: m[1], kind: m[2], label: m[3], line });
  }
  return out;
}
const lastPage = (msgs) => {
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].content?.includes("<page>")) return msgs[i].content.split("<page>").pop().split("</page>")[0];
  return "";
};
const call = (name, args) => ({ message: { role: "assistant", content: "", tool_calls: [{ function: { name, arguments: args } }] }, done: true, done_reason: "stop" });
const say = (content) => ({ message: { role: "assistant", content }, done: true, done_reason: "stop" });

function script(body) {
  const msgs = body.messages;
  if (body.format) {
    return say(JSON.stringify({ summary: "A listening exercise with an audio clip and two text boxes.", prediction: "You will probably transcribe the clip.", suggestions: [{ text: "Transcribe the interview question", element_id: "", goal: "Transcribe the audio" }] }));
  }
  const goal = msgs.find((m) => m.role === "user")?.content ?? "";
  const n = msgs.filter((m) => m.role === "assistant").length;
  const els = elementsOf(lastPage(msgs));
  const find = (kind, label) => els.find((e) => e.kind === kind && (!label || e.label.includes(label)))?.id;

  if (goal.includes("My request: Transcribe")) {
    if (n === 0) return call("transcribe_media", { element_id: find("media"), max_seconds: 60 });
    if (n === 1) {
      const t = msgs.at(-1).content.match(/<transcript[^>]*>\n([\s\S]*?)\n<\/transcript>/)?.[1] ?? "";
      return call("fill_field", { element_id: find("text", "Transcript"), text: t, ai_written: false });
    }
    if (n === 2) return call("correct_text", { element_id: find("textarea", "Your answer"), edits: [{ find: "I has build", replace: "I built", reason: "grammar" }, { find: "recieve", replace: "receive", reason: "spelling" }] });
    if (n === 3) return call("correct_text", { element_id: find("editable", "Notes"), edits: [{ find: "Remeber", replace: "Remember", reason: "spelling" }] });
    // A small model writing its tool call as text: Hepi should still understand it.
    return say('{"name": "finish", "arguments": {"summary": "Transcribed the clip and fixed 3 mistakes."}}');
  }
  if (goal.includes("My request: Open the next exercise")) {
    if (n === 0) return call("go_to_url", { url: `${site}/listen/page2.html` });
    if (n === 1) return lastPage(msgs).includes("Exercise 2") ? call("go_back", {}) : say("Page 2 did not open.");
    return call("finish", { summary: lastPage(msgs).includes("Listening exercise") ? "Went there and came back." : "Could not come back." });
  }
  return say("I don't know this test.");
}

const installed = ["qwen3:8b", "llama3.1:8b"];
const pulls = [];
const cloudChats = [];

function parseWav(buf) {
  const i = buf.indexOf("RIFF");
  if (i < 0) return null;
  return { channels: buf.readUInt16LE(i + 22), rate: buf.readUInt32LE(i + 24), seconds: buf.readUInt32LE(i + 40) / (buf.readUInt32LE(i + 28)) };
}

const fake = await listen(
  http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const json = (code, obj) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(obj));
      // A stand-in for an online AI service (OpenAI-compatible), reached as the "Other" service.
      if (req.url.startsWith("/cloud/v1/")) {
        if (req.headers.authorization !== "Bearer CK-123") return json(401, { error: { message: "Invalid API key" } });
        if (req.url === "/cloud/v1/models") return json(200, { data: [{ id: "test-cloud-model" }, { id: "text-embedding-3" }, { id: "other-model" }] });
        const body = JSON.parse(raw.toString());
        cloudChats.push(body);
        return json(200, { choices: [{ finish_reason: "stop", message: { role: "assistant", content: "CLOUD: This is a listening exercise page." } }], usage: { cost: 0.0021 } });
      }
      // Like real Ollama: refuse browser origins it doesn't know. Hepi must not send one.
      if ((req.headers.origin ?? "").startsWith("chrome-extension://")) {
        refusedOrigin++;
        return res.writeHead(403).end("forbidden");
      }
      if (req.url === "/api/tags") return json(200, { models: installed.map((name) => ({ name })) });
      if (req.url === "/api/pull") {
        const { model, stream } = JSON.parse(raw.toString());
        pulls.push({ model, stream });
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        if (model === "nope") return res.end(JSON.stringify({ status: "pulling manifest" }) + "\n" + JSON.stringify({ error: "pull model manifest: file does not exist" }) + "\n");
        const lines = [{ status: "pulling manifest" }];
        for (let i = 1; i <= 5; i++) lines.push({ status: "pulling abc", digest: "sha256:abc", total: 2.5e9, completed: i * 0.5e9 });
        lines.push({ status: "verifying sha256 digest" }, { status: "writing manifest" }, { status: "success" });
        let i = 0;
        const tick = setInterval(() => {
          res.write(JSON.stringify(lines[i++]) + "\n");
          if (i === lines.length) {
            clearInterval(tick);
            installed.push(model);
            res.end();
          }
        }, 60);
        return;
      }
      if (req.url === "/api/chat") {
        const body = JSON.parse(raw.toString());
        chats.push(body);
        return json(200, script(body));
      }
      if (req.url === "/v1/audio/transcriptions") {
        const form = raw.toString("latin1");
        speech.push({ wav: parseWav(raw), model: /name="model"\r\n\r\n([^\r]*)/.exec(form)?.[1] });
        return json(200, { text: TRANSCRIPT });
      }
      json(404, { error: "not found" });
    });
  }),
);

// ---------- Run ----------

const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), "hepi-local-")), {
  headless: true,
  channel: "chromium",
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--autoplay-policy=no-user-gesture-required"],
  viewport: { width: 1280, height: 860 },
});

let failed = false;
try {
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent("serviceworker");
  const siteHost = new URL(site).host;
  await sw.evaluate(
    async ({ fake, siteHost }) => {
      await chrome.storage.local.set({
        settings: {
          apiKey: "",
          provider: "local",
          localKind: "ollama",
          localUrl: fake,
          localModel: "qwen3:8b",
          mode: "confirm",
          disabledSites: [],
          speechEngine: "server",
          speechUrl: `${fake}/v1`,
          speechServerModel: "whisper-small",
          userRules: "Always write in British English.",
          siteRules: { [siteHost]: "Keep sentences short." },
        },
      });
    },
    { fake, siteHost },
  );
  for (const p of context.pages()) if (p.url().startsWith("chrome-extension://")) await p.close();
  await new Promise((r) => setTimeout(r, 500)); // settings → network rule for the local server
  step("extension loaded with a local model and no Claude key");

  // Settings page finds the installed models.
  const optionsUrl = `chrome-extension://${new URL(sw.url()).host}/options.html`;
  const opts = await context.newPage();
  await opts.goto(optionsUrl);
  assert.equal(await opts.locator('input[name="provider"][value="local"]').isChecked(), true);
  assert.equal(await opts.locator("#localBox").isVisible(), true);
  await opts.locator("#findModels").click();
  await opts.locator("#keyStatus", { hasText: "Found 2 models" }).waitFor({ timeout: 10000 });
  await opts.locator("#testKey").click();
  await opts.locator("#keyStatus", { hasText: "Connected to qwen3:8b" }).waitFor({ timeout: 10000 });
  assert.equal(await opts.locator("#userRules").inputValue(), "Always write in British English.");
  await opts.locator('nav a[href="#rules"]').click();
  await opts.locator("#siteRuleList", { hasText: siteHost }).waitFor();
  await opts.locator("#rules").screenshot({ path: `${shots}/local-rules.png` });
  await opts.close();
  step("settings: found local models, connection test passed, rules shown");

  const page = await context.newPage();
  await page.goto(`${site}/listen/`);
  await page.locator("#hepi-root .bubble").click();
  const panel = page.locator("#hepi-root .panel");
  await panel.locator("button", { hasText: "Transcribe audio" }).waitFor();
  await panel.locator("textarea, input").first().fill("Transcribe the audio into the Transcript box, then fix the mistakes in my answer and notes.");
  await panel.locator("textarea, input").first().press("Enter");

  // Correction review for the answer box.
  const edits = panel.locator(".card .edits");
  await edits.waitFor({ timeout: 30000 });
  assert.equal(await page.locator("#transcript").inputValue(), TRANSCRIPT, "transcript typed into the box");
  step("listened to the audio, transcribed it with the speech server and typed it in");
  const editText = await edits.innerText();
  assert.match(editText, /has build/);
  assert.match(editText, /I built/);
  assert.match(await page.locator("#answer").inputValue(), /I has build/, "nothing changed before approval");
  await page.screenshot({ path: `${shots}/local-corrections.png` });
  await panel.locator("button", { hasText: "Approve" }).click();

  await panel.locator(".card .edits", { hasText: "Remeber" }).waitFor({ timeout: 15000 });
  await panel.locator("button", { hasText: "Approve" }).click();
  await panel.locator(".msg.hepi", { hasText: "fixed 3 mistakes" }).waitFor({ timeout: 15000 });

  assert.equal(await page.locator("#answer").inputValue(), "In my last job I built a tool that helped customers receive refunds faster.");
  assert.equal(await page.locator("#notes").innerHTML(), "<p>Remember to <b>practise</b> every day.</p>", "formatting kept");
  step("corrections reviewed, approved and applied; rich-text formatting kept");

  // Undo works, because Hepi edits the way typing does.
  // The browser keeps one undo history per page, so undo goes back through Hepi's edits, newest first.
  await page.locator("#answer").focus();
  await page.keyboard.press("Control+Z");
  assert.match(await page.locator("#notes").innerText(), /Remeber/, "Ctrl+Z undid the last correction (in Notes)");
  await page.keyboard.press("Control+Z");
  assert.match(await page.locator("#answer").inputValue(), /recieve/, "Ctrl+Z again undid the answer's correction");
  step("Ctrl+Z in the box undoes Hepi's correction");

  // What the local model and speech server received.
  assert.equal(refusedOrigin, 0, "Hepi's requests to the local server carried no extension Origin");
  assert.equal(speech.length, 1);
  assert.deepEqual({ ch: speech[0].wav.channels, rate: speech[0].wav.rate }, { ch: 1, rate: 16000 });
  assert.ok(Math.abs(speech[0].wav.seconds - 2) < 0.1, `about 2 seconds of audio, got ${speech[0].wav.seconds}`);
  assert.equal(speech[0].model, "whisper-small");
  const first = chats.find((c) => c.tools);
  assert.equal(first.model, "qwen3:8b");
  assert.equal(first.options.num_ctx, 16384);
  assert.ok(first.tools.some((t) => t.function.name === "transcribe_media"));
  const firstUser = first.messages.find((m) => m.role === "user").content;
  assert.match(firstUser, /<my_rules>[\s\S]*British English[\s\S]*Keep sentences short[\s\S]*<\/my_rules>/);
  const later = chats.find((c) => c.messages.filter((m) => m.role === "assistant").length >= 2 && !c.format);
  assert.match(later.messages.find((m) => m.role === "user").content, /older view of the page was removed/);
  assert.ok(later.messages.some((m) => m.role === "tool" && m.tool_name === "transcribe_media" && m.content.includes(TRANSCRIPT)));
  step("local model got the rules, tools and trimmed history; speech server got 16 kHz mono WAV");

  // Moving between pages.
  await panel.locator("button", { hasText: "New task" }).click();
  await panel.locator("textarea, input").first().fill("Open the next exercise, then come back.");
  await panel.locator("textarea, input").first().press("Enter");
  await panel.locator(".msg.hepi", { hasText: "Went there and came back" }).waitFor({ timeout: 30000 });
  assert.equal(new URL(page.url()).pathname, "/listen/");
  step("opened another page on the same site and went back");

  // Guide me with the local model.
  await panel.locator("button", { hasText: "New task" }).click();
  await panel.locator("button.guide-btn").click();
  await panel.locator(".guide", { hasText: "listening exercise" }).waitFor({ timeout: 15000 });
  const g = chats.find((c) => c.format);
  assert.ok(g.format.properties.summary, "guide asked for the JSON schema");
  assert.ok(!g.messages.some((m) => m.images?.length), "no screenshot sent to a model that can't see");
  await page.screenshot({ path: `${shots}/local-guide.png` });
  await panel.locator("button.guide-btn").click();
  step("Guide me works with the local model");

  // One-click install of a free offline model from the catalogue.
  {
    const o = await context.newPage();
    await o.goto(optionsUrl);
    const card = (name) => o.locator("#offlineList li", { has: o.locator(".name", { hasText: new RegExp(`^${name}\\b`) }) });
    await card("Qwen3 8B").locator(".tag", { hasText: "In use" }).waitFor({ timeout: 10000 });
    assert.equal(await card("Qwen3 8B").locator(".tag", { hasText: "Recommended" }).count(), 1);
    await card("Llama 3.1 8B").getByRole("button", { name: "Use" }).waitFor();
    await card("Qwen3 4B").getByRole("button", { name: "Install" }).click();
    await card("Qwen3 4B").locator("progress").waitFor();
    await o.locator("#offlineList").screenshot({ path: `${shots}/local-installing.png` });
    await o.locator("#keyStatus", { hasText: "Hepi now uses qwen3:4b" }).waitFor({ timeout: 10000 });
    await card("Qwen3 4B").locator(".tag", { hasText: "In use" }).waitFor();
    assert.deepEqual(pulls[0], { model: "qwen3:4b", stream: true });
    let saved = await sw.evaluate(async () => (await chrome.storage.local.get("settings")).settings);
    assert.equal(saved.localModel, "qwen3:4b");
    assert.equal(saved.provider, "local");
    // Add your own model: a wrong name gets a clear message.
    await o.locator("#ownModel summary").click();
    await o.locator("#customPull").fill("nope");
    await o.locator("#pullCustom").click();
    await o.locator("#keyStatus", { hasText: 'no model called "nope"' }).waitFor({ timeout: 10000 });
    await o.locator("#customPull").fill("ollama pull phi4-mini");
    await o.locator("#pullCustom").click();
    await o.locator("#keyStatus", { hasText: "Hepi now uses phi4-mini" }).waitFor({ timeout: 10000 });
    assert.equal(await o.locator("#localModel").inputValue(), "phi4-mini");
    await o.screenshot({ path: `${shots}/local-catalog.png`, fullPage: false });
    step("installed a catalogue model with one click, then a model of my own by name");

    // Another AI service with its own key.
    await o.locator('input[name="provider"][value="cloud"]').check();
    await o.locator("#cloudBox").waitFor();
    await o.locator("#cloudService").selectOption("gemini");
    assert.equal(await o.locator("#cloudModel").inputValue(), "gemini-2.5-flash", "suggested model filled in");
    // Pasting a key from another service switches to it, with its address and a model ready.
    await o.locator("#cloudKey").fill("gsk_test123");
    assert.equal(await o.locator("#cloudService").inputValue(), "groq");
    assert.equal(await o.locator("#cloudModel").inputValue(), "openai/gpt-oss-120b");
    assert.equal(await o.locator("#cloudUrlField").isVisible(), false, "no address needed");
    await o.locator("#keyStatus", { hasText: "That's a Groq key" }).waitFor();
    await o.locator("#cloudKey").fill("");
    await o.locator("#cloudService").selectOption("gemini");
    await o.locator("#cloudKey").fill("GEMINI-KEY");
    await o.locator("#cloudService").selectOption("custom");
    assert.equal(await o.locator("#cloudKey").inputValue(), "", "each service keeps its own key");
    await o.locator("#cloudUrl").fill(`${fake}/cloud/v1`);
    await o.locator("#cloudKey").fill("CK-123");
    await o.locator("#findCloudModels").click();
    await o.locator("#keyStatus", { hasText: "Found 2 models" }).waitFor({ timeout: 10000 });
    await o.locator("#cloudModel").fill("test-cloud-model");
    await o.locator("#saveKey").click();
    await o.locator("#testKey").click();
    await o.locator("#keyStatus", { hasText: "Connected to test-cloud-model" }).waitFor({ timeout: 10000 });
    saved = await sw.evaluate(async () => (await chrome.storage.local.get("settings")).settings);
    assert.deepEqual(saved.cloudKeys, { gemini: "GEMINI-KEY", custom: "CK-123" });
    assert.equal(saved.provider, "cloud");
    const exported = await sw.evaluate(async () => {
      const d = await chrome.storage.local.get(null);
      return d;
    });
    assert.ok(exported.settings.cloudKeys.custom, "keys stored locally");
    await o.locator("#start").screenshot({ path: `${shots}/cloud-settings.png` });
    await o.close();

    const before = chats.length;
    await page.bringToFront();
    const newTask = panel.locator("button", { hasText: "New task" });
    if (await newTask.count()) await newTask.click();
    const box = panel.locator("textarea, input").first();
    await box.fill("What is this page for?");
    await box.press("Enter");
    await panel.locator(".msg.hepi", { hasText: "CLOUD: This is a listening exercise page." }).waitFor({ timeout: 15000 });
    const c = cloudChats.find((x) => x.tools);
    assert.ok(c, "the task went to the chosen service with tools");
    assert.equal(c.model, "test-cloud-model");
    assert.equal(chats.length, before, "nothing went to the local model");
    await page.screenshot({ path: `${shots}/cloud-task.png` });
    step("another AI service: per-service keys, model list, connection test and a task");
  }

  console.log("\nLOCAL E2E PASSED");
} catch (e) {
  failed = true;
  console.error(e);
  for (const p of context.pages()) await p.screenshot({ path: `${shots}/local-failure-${context.pages().indexOf(p)}.png` }).catch(() => {});
} finally {
  await context.close();
  process.exit(failed ? 1 : 0);
}
