// Bundles the extension into dist/. Usage: node scripts/build.mjs [--watch]
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const root = new URL("..", import.meta.url).pathname;
const dist = `${root}dist`;
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(`${root}public`, dist, { recursive: true });
cpSync(`${root}src/options/options.html`, `${dist}/options.html`);
cpSync(`${root}src/options/options.css`, `${dist}/options.css`);

const common = { bundle: true, target: "chrome116", sourcemap: true, logLevel: "info", legalComments: "none" };
const builds = [
  { entryPoints: [`${root}src/background/index.ts`], outfile: `${dist}/background.js`, format: "esm" },
  { entryPoints: [`${root}src/content/index.ts`], outfile: `${dist}/content.js`, format: "iife" },
  { entryPoints: [`${root}src/options/options.ts`], outfile: `${dist}/options.js`, format: "esm" },
];
if (process.argv.includes("--watch")) {
  for (const b of builds) await (await esbuild.context({ ...common, ...b })).watch();
} else {
  await Promise.all(builds.map((b) => esbuild.build({ ...common, ...b })));
}
