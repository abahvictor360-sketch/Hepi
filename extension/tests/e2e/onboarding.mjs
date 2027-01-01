// End-to-end: a fresh install opens the guided setup; each step passes axe; keyboard and Back work;
// pasting a key is enough; finishing saves everything and switches to one-section-at-a-time settings.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = new URL("../..", import.meta.url).pathname;
const dist = path.join(root, "dist");
const shots = path.join(root, "test-results");
mkdirSync(shots, { recursive: true });
const axePath = require.resolve("axe-core", { paths: [root] });
const step = (s) => console.log(`  • ${s}`);

const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), "hepi-onb-")), {
  headless: true,
  bypassCSP: true,
  channel: "chromium",
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  viewport: { width: 1100, height: 860 },
});

let failed = false;
try {
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent("serviceworker");
  const url = `chrome-extension://${new URL(sw.url()).host}/options.html`;
  const p = await context.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(url);
  await p.addScriptTag({ path: axePath });
  const axe = async (label) => {
    for (const scheme of ["light", "dark"]) {
      await p.emulateMedia({ colorScheme: scheme });
      await p.waitForTimeout(350);
      const v = await p.evaluate(async () =>
        // eslint-disable-next-line no-undef
        (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] })).violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(" ")).join(", ")}`),
      );
      assert.deepEqual(v, [], `axe violations on "${label}" (${scheme})`);
    }
    await p.emulateMedia({ colorScheme: "light" });
  };
  const visible = () => p.locator("main > section:not([hidden])");
  const next = () => visible().locator('[data-step="next"]');

  await p.locator("#welcome h2", { hasText: "Hi, I'm Hepi" }).waitFor();
  assert.equal(await p.locator("#tourStep").textContent(), "Step 1 of 7");
  assert.equal(await p.locator("nav").isVisible(), false, "the side menu is hidden during setup");
  assert.equal(await p.locator("h1").textContent(), "Set up Hepi");
  await axe("welcome");
  await p.screenshot({ path: `${shots}/onboarding-1-welcome.png` });
  step("a fresh install opens the guided setup at step 1 of 7");

  await next().click();
  await p.locator("#start-h").waitFor();
  assert.equal(await p.evaluate(() => document.activeElement?.id), "start-h", "focus moves to the new step's heading");
  // Back goes back, Next comes forward again.
  await visible().locator('[data-step="back"]').click();
  await p.locator("#welcome-h").waitFor();
  await next().press("Enter");
  await p.locator("#start-h").waitFor();
  // Just paste a key.
  await p.locator('input[name="provider"][value="cloud"]').check();
  await p.locator("#cloudKey").fill("gsk_onboarding_test");
  assert.equal(await p.locator("#cloudService").inputValue(), "groq");
  await axe("choose your AI");
  await p.screenshot({ path: `${shots}/onboarding-2-ai.png` });
  await next().click();
  step("Back and Next (mouse and keyboard) move between steps; a pasted key picks its service");

  await p.locator("#profile-h").waitFor();
  assert.equal(await p.locator("#tourStep").textContent(), "Step 3 of 7");
  await p.locator("#fullName").fill("Ada Obi");
  await p.locator("#email").fill("ada@example.com");
  await axe("profile");
  await next().click();
  await p.locator("#toast", { hasText: "Saved" }).waitFor();
  await p.locator("#documents-h").waitFor();
  await visible().locator("button", { hasText: "Skip this step" }).click();
  await p.locator("#rules-h").waitFor();
  await p.locator("#userRules").fill("Always write in British English.");
  await next().click();
  await p.locator("#control-h").waitFor();
  await next().click();
  await p.locator("#done-h", { hasText: "You're all set" }).waitFor();
  assert.equal(await p.locator("#tourStep").textContent(), "Step 7 of 7");
  await axe("done");
  await p.screenshot({ path: `${shots}/onboarding-7-done.png` });
  await next().click();
  step("profile and rules saved on Next; a step can be skipped; the last step says how to use Hepi");

  await p.locator("nav").waitFor();
  await p.locator("#start-h").waitFor();
  const s = await sw.evaluate(async () => (await chrome.storage.local.get(["settings", "profile"])));
  assert.equal(s.settings.onboarded, true);
  assert.equal(s.settings.provider, "cloud");
  assert.equal(s.settings.cloudService, "groq");
  assert.equal(s.settings.cloudKeys.groq, "gsk_onboarding_test");
  assert.equal(s.settings.userRules, "Always write in British English.");
  assert.equal(s.profile.fullName, "Ada Obi");
  // Settings now show one section at a time.
  assert.equal(await p.locator("#profile").isVisible(), false);
  await p.locator('nav a[href="#profile"]').click();
  await p.locator("#profile-h").waitFor();
  assert.equal(await p.locator('nav a[href="#profile"]').getAttribute("aria-current"), "page");
  assert.equal(await p.locator("#start").isVisible(), false);
  await visible().locator('[data-step="next"]').click();
  await p.locator("#documents-h").waitFor();
  await axe("settings, one section at a time");
  await p.screenshot({ path: `${shots}/onboarding-settings.png` });
  // Reopening settings doesn't start the setup again.
  await p.goto(url);
  await p.locator("#start-h").waitFor();
  assert.equal(await p.locator("#tourProgress").isVisible(), false);
  // The Setup guide button runs it again.
  await p.locator("#startTour").click();
  await p.locator("#welcome-h").waitFor();
  assert.deepEqual(errors, []);
  step("finishing saves everything; settings show one section at a time; the setup guide can be rerun");

  console.log("\nONBOARDING E2E PASSED");
} catch (e) {
  failed = true;
  console.error(e);
  for (const pg of context.pages()) await pg.screenshot({ path: `${shots}/onboarding-failure.png` }).catch(() => {});
} finally {
  await context.close();
  process.exit(failed ? 1 : 0);
}
