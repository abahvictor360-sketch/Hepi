// Renders the Hepi icon (teal circle with "H") to PNGs using the pre-installed Chromium.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // pre-installed globally
import { mkdirSync } from "node:fs";
const out = new URL("../public/icons/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">
    <svg width="${size}" height="${size}" viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg">
      <circle cx="64" cy="64" r="62" fill="#0F766E"/>
      <path d="M42 34v60M86 34v60M42 64h44" stroke="#fff" stroke-width="14" stroke-linecap="round"/>
    </svg></body></html>`);
  await page.screenshot({ path: `${out}${size}.png`, omitBackground: true });
}
await browser.close();
console.log("icons written");
