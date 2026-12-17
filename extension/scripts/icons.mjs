// Renders the Hepi logo mark (brand/*.svg) to the extension's PNG icons using the pre-installed Chromium.
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // pre-installed globally

const brand = new URL("../../brand/", import.meta.url).pathname;
const out = new URL("../public/icons/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  // The focus dot turns into noise at 16px, so the smallest icon uses the plain mark.
  const svg = readFileSync(`${brand}${size <= 16 ? "hepi-mark-small.svg" : "hepi-mark.svg"}`, "utf8");
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px">${svg}</div></body></html>`);
  await page.screenshot({ path: `${out}${size}.png`, omitBackground: true });
}
await browser.close();
console.log("icons written");
