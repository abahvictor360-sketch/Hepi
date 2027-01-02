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

  // Upload a CV in settings ("My documents").
  const optionsUrl = `chrome-extension://${new URL(sw.url()).host}/options.html`;
  {
    const opts = await context.newPage();
    await opts.goto(`${optionsUrl}#documents`);
    await opts.locator("#docKind").selectOption("cv");
    await opts.locator("#docFile").setInputFiles(path.join(fixtures, "cv.txt"));
    await opts.locator("#docStatus", { hasText: "Added cv.txt" }).waitFor();
    await opts.locator("#docList li", { hasText: "cv.txt" }).waitFor();
    const docs = await sw.evaluate(() => chrome.storage.local.get("documents"));
    assert.equal(docs.documents.length, 1);
    assert.match(docs.documents[0].text, /JavaScript tools/);
    await opts.close();
    step("CV uploaded in settings and its text read");
  }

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
  await panel.locator("button", { hasText: "How well do I fit?" }).waitFor();
  await panel.locator("button", { hasText: "Write a cover letter" }).waitFor();
  step("job page: fit check, cover letter and save buttons shown");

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

  // Confirm mode: attaching a saved document asks first (a page can read a file as soon as it's attached).
  const attach = panel.locator(".card", { hasText: "Attach your document" });
  await attach.waitFor({ timeout: 20000 });
  await attach.locator("button", { hasText: "Approve" }).click();
  step("approved attaching the saved CV");


  // Page 3: approval to tick the terms box.
  await panel.locator(".card", { hasText: "Agree to" }).waitFor({ timeout: 20000 });
  assert.equal(new URL(page.url()).pathname, "/job/page3.html");
  const q2 = new URL(page.url()).searchParams;
  assert.equal(q2.get("years"), "1-3");
  assert.equal(q2.get("relocate"), "yes");
  assert.equal(q2.get("salary"), "₦450,000 per month");
  assert.match(q2.get("why") ?? "", /JavaScript/);
  assert.equal(q2.get("cv"), "cv.txt", "saved CV attached to the upload field");
  step("page 2 filled, CV attached from My documents, AI-written answer included");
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

  // Guide me: watch the page and suggest what to do.
  await panel.locator("button.guide-btn").click();
  await panel.locator(".guide", { hasText: "Your application was received" }).waitFor({ timeout: 15000 });
  await panel.locator(".guide .sugg", { hasText: "confirmation" }).waitFor();
  assert.equal(await panel.locator("button.guide-btn").getAttribute("aria-pressed"), "true");
  const guideReq = claude.requests.find((r) => r.body.output_config?.format);
  assert.ok(guideReq, "guide request sent");
  assert.match(JSON.stringify(guideReq.body.messages), /Application received/);
  await page.screenshot({ path: `${shots}/5b-guide.png` });
  await panel.locator("button.guide-btn").click();
  await panel.locator(".guide").waitFor({ state: "detached" });
  step("Guide me summarised the page and suggested next steps, then turned off");

  // Saved answer + log stored locally.
  const stored = await sw.evaluate(() => chrome.storage.local.get(["savedAnswers", "log", "siteNotes", "applications"]));
  // The fake AI didn't call record_application: Hepi tracked the approved send itself.
  assert.equal(stored.applications?.length, 1, "the sent application is in the tracker");
  assert.equal(stored.applications[0].source, "hepi");
  assert.equal(stored.applications[0].status, "applied");
  assert.equal(new URL(stored.applications[0].url).host, new URL(site.url).host);
  step("the sent application was added to the tracker");
  assert.equal(stored.siteNotes?.length, 1);
  assert.equal(stored.siteNotes[0].host, new URL(site.url).host);
  assert.match(stored.siteNotes[0].text, /searchable dropdown/);
  assert.equal(stored.savedAnswers?.[0]?.answer, "₦450,000 per month");
  assert.ok(stored.log.length > 5);
  step("answer remembered, site note saved and activity logged");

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

  // Save a job from the panel, then a week passes with no news: the follow-up reminder.
  await panel.locator("button", { hasText: "Save this job" }).click();
  await panel.locator("button", { hasText: "Saved to your list" }).waitFor();
  let apps = (await sw.evaluate(() => chrome.storage.local.get("applications"))).applications;
  assert.equal(apps.length, 2);
  assert.equal(apps[0].status, "saved");
  await sw.evaluate(() =>
    chrome.storage.local.get("applications").then(({ applications }) =>
      chrome.storage.local.set({ applications: applications.map((a) => (a.status === "applied" ? { ...a, appliedAt: a.appliedAt - 9 * 86400000, updatedAt: a.updatedAt - 9 * 86400000 } : a)) }),
    ),
  );
  await panel.locator(".followup", { hasText: "no news for a week" }).waitFor();
  assert.equal(await sw.evaluate(() => chrome.action.getBadgeText({})), "1");
  await panel.locator(".followup").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/5c-jobs.png` });
  step("job saved from the panel; follow-up reminder in the panel and on the toolbar icon");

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

  // Tailor the CV to the job on screen, review it, save it as a PDF and attach it to the form.
  {
    const jobPage = await context.newPage();
    await jobPage.goto(`${site.url}/job/page2.html`);
    await jobPage.locator("#hepi-root .bubble").click();
    const p2 = jobPage.locator("#hepi-root .panel");
    await p2.locator("button", { hasText: "Tailor my CV to this job" }).click();
    const card = p2.locator(".card", { hasText: "Your CV, tailored for Junior Developer at Example Jobs" });
    await card.waitFor({ timeout: 15000 });
    assert.match(await card.locator(".preview").innerText(), /EXPERIENCE[\s\S]*Built small scripts/);
    assert.match(await card.innerText(), /Check every line is true/);
    await jobPage.screenshot({ path: `${shots}/5d-cv.png` });
    await card.locator("button", { hasText: "Save this CV" }).click();
    const attachCard = p2.locator(".card", { hasText: "Attach" });
    await attachCard.waitFor({ timeout: 10000 });
    await attachCard.locator("button", { hasText: "Approve" }).click();
    await p2.locator(".msg.hepi", { hasText: "Your tailored CV is attached" }).waitFor({ timeout: 10000 });
    const docs = (await sw.evaluate(() => chrome.storage.local.get("documents"))).documents;
    const cv = docs.find((d) => d.mime === "application/pdf" && /Junior Developer at Example Jobs/.test(d.name));
    assert.ok(cv, "tailored CV saved to documents");
    assert.match(cv.text, /Ada Obi/);
    const attached = await jobPage.evaluate(() => {
      const f = [...document.querySelectorAll("input[type=file]")].find((i) => i.files?.length);
      return f ? f.files[0].name : "";
    });
    assert.equal(attached, cv.name);
    await jobPage.close();
    step("CV tailored to the job, reviewed, saved as a PDF and attached to the form");
  }

  // A form embedded from another site (cross-origin iframe). The first time, Hepi repeats the job
  // application from memory (same site, same request): no AI call at all. Then, with memory off, the
  // AI does it and gets the site note saved earlier.
  async function fillEmbedded() {
    const embedPage = await context.newPage();
    const frameSrc = `${site.url.replace("127.0.0.1", "localhost")}/job/page1.html`;
    await embedPage.goto(`${site.url}/embed.html?src=${encodeURIComponent(frameSrc)}`);
    const eb = embedPage.locator("#hepi-root .bubble");
    await eb.waitFor();
    await embedPage.frameLocator("#apply").locator("#name").waitFor();
    await embedPage.waitForTimeout(500); // let the frame's Hepi script connect
    await eb.click();
    const ep = embedPage.locator("#hepi-root .panel");
    await ep.locator("button", { hasText: "Fill this form" }).click();
    const frame = () => embedPage.frames().find((f) => f.url().startsWith("http://localhost"));
    const deadline = Date.now() + 20000;
    while (!frame()?.url().includes("page2.html") && Date.now() < deadline) await embedPage.waitForTimeout(200);
    const fu = new URL(frame().url());
    assert.equal(fu.pathname, "/job/page2.html", "embedded form moved to step 2");
    assert.equal(fu.searchParams.get("name"), "Ada Obi");
    assert.equal(fu.searchParams.get("country"), "Nigeria");
    assert.equal(new URL(embedPage.url()).pathname, "/embed.html", "outer page stays put");
    return { embedPage, ep };
  }
  {
    const before = claude.requests.length;
    const { embedPage, ep } = await fillEmbedded();
    assert.equal(claude.requests.slice(before).filter((r) => !r.body.output_config?.format).length, 0, "page 1 repeated from memory without asking the AI");
    await ep.getByRole("button", { name: /^Stop Hepi/ }).click().catch(() => {});
    await embedPage.close();
    step("repeated the job form from memory (embedded from another site) with no AI call");
  }
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({ settings: { ...(settings ?? {}), memory: false } });
  });
  {
    const { embedPage, ep } = await fillEmbedded();
    await embedPage.screenshot({ path: `${shots}/8-embedded.png` });
    const lastTask = [...claude.requests].reverse().find((r) => !r.body.output_config?.format);
    assert.match(lastTask.body.messages[0].content[0].text, /<site_notes site="127\.0\.0\.1:\d+">\n- Country is a searchable dropdown/);
    await ep.getByRole("button", { name: /^Stop Hepi/ }).click();
    await embedPage.close();
    step("filled a form embedded from another site, using the site note saved earlier");
  }

  // Settings page renders and passes axe too.
  const opts = await context.newPage();
  await opts.goto(`${optionsUrl}#profile`);
  await opts.locator("#fullName").waitFor();
  assert.equal(await opts.locator("#fullName").inputValue(), "Ada Obi");
  await opts.locator('nav a[href="#notes"]').click();
  await opts.locator("#noteList li", { hasText: "searchable dropdown" }).waitFor();
  // The application tracker: listed, status can change, spreadsheet export works.
  await opts.locator('nav a[href="#applications"]').click();
  const appRow = opts.locator("#appList li").first();
  await appRow.waitFor();
  await appRow.locator("select").selectOption("interview");
  await opts.locator("#appSummary", { hasText: "1 interview" }).waitFor();
  await opts.locator("#appCompany").fill("Globex");
  await opts.locator("#appRole").fill("Support Engineer");
  await opts.locator("#appForm button[type=submit]").click();
  await opts.locator("#appList li", { hasText: "Support Engineer at Globex" }).waitFor();
  const download = opts.waitForEvent("download");
  await opts.locator("#exportApps").click();
  const csv = readFileSync(await (await download).path(), "utf8");
  assert.match(csv, /^Company,Role,Status/);
  assert.match(csv, /Globex,Support Engineer,Applied/);
  assert.match(csv, /Interview/);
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
