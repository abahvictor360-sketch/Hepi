// Bundles the extension into dist/. Usage: node scripts/build.mjs [--watch]
import * as esbuild from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const root = new URL("..", import.meta.url).pathname;
const dist = `${root}dist`;
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(`${root}public`, dist, { recursive: true });
cpSync(`${root}src/options/options.html`, `${dist}/options.html`);
cpSync(`${root}src/options/options.css`, `${dist}/options.css`);
cpSync(`${root}src/offscreen/offscreen.html`, `${dist}/offscreen.html`);
cpSync(`${root}src/mic/mic.html`, `${dist}/mic.html`);
// The speech model's runtime (WebAssembly) ships inside Hepi: extensions may not load code from the internet.
cpSync(`${root}node_modules/pdfjs-dist/build/pdf.worker.min.mjs`, `${dist}/pdf.worker.min.mjs`);
mkdirSync(`${dist}/ort`, { recursive: true });
for (const f of ["ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
  cpSync(`${root}node_modules/onnxruntime-web/dist/${f}`, `${dist}/ort/${f}`);
}

// HEPI_TEST=1 makes a build for the automated tests only: its panel can be inspected from the page.
// A marker file stops it from being packaged.
const test = process.env.HEPI_TEST === "1";
if (test) writeFileSync(`${dist}/.test-build`, "Test build: don't publish. Run npm run build.\n");
// Hepi Pro: the public key and plan address come from ../licensing (empty key = the paywall can't turn on).
const readPlanFile = (name) => (existsSync(`../licensing/${name}`) ? readFileSync(`../licensing/${name}`, "utf8").trim() : "");
const planKey = process.env.HEPI_PLAN_PUBLIC_KEY ?? readPlanFile("public-key.txt");
const planUrl = process.env.HEPI_PLAN_URL ?? readPlanFile("plan-url.txt");
const common = {
  bundle: true, target: "chrome116", sourcemap: true, logLevel: "info", legalComments: "none",
  define: { __HEPI_TEST__: JSON.stringify(test), __HEPI_PLAN_KEY__: JSON.stringify(planKey), __HEPI_PLAN_URL__: JSON.stringify(planUrl) },
};
const builds = [
  { entryPoints: [`${root}src/background/index.ts`], outfile: `${dist}/background.js`, format: "esm" },
  { entryPoints: [`${root}src/content/index.ts`], outfile: `${dist}/content.js`, format: "iife" },
  { entryPoints: [`${root}src/options/options.ts`], outfile: `${dist}/options.js`, format: "esm" },
  { entryPoints: [`${root}src/mic/mic.ts`], outfile: `${dist}/mic.js`, format: "esm", sourcemap: false },
  { entryPoints: [`${root}src/offscreen/offscreen.ts`], outfile: `${dist}/offscreen.js`, format: "esm", sourcemap: false },
];
if (process.argv.includes("--watch")) {
  for (const b of builds) await (await esbuild.context({ ...common, ...b })).watch();
} else {
  await Promise.all(builds.map((b) => esbuild.build({ ...common, ...b })));
}
