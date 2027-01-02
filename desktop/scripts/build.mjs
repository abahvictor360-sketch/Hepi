// Builds Hepi Desktop into dist/: main (ESM), preload (CommonJS, needed by Electron's sandbox), panel (browser).
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";

mkdirSync("dist/renderer", { recursive: true });
mkdirSync("dist/assets", { recursive: true });
cpSync("src/renderer/index.html", "dist/renderer/index.html");
cpSync("src/renderer/styles.css", "dist/renderer/styles.css");
cpSync("../extension/public/icons/128.png", "dist/assets/icon.png");
cpSync("../extension/public/icons/32.png", "dist/assets/tray.png");

// Hepi Pro: the public key and plan address come from ../licensing (empty key = no paywall possible).
const planFile = (name) => (existsSync(`../licensing/${name}`) ? readFileSync(`../licensing/${name}`, "utf8").trim() : "");
const define = {
  __HEPI_PLAN_KEY__: JSON.stringify(process.env.HEPI_PLAN_PUBLIC_KEY ?? planFile("public-key.txt")),
  __HEPI_PLAN_URL__: JSON.stringify(process.env.HEPI_PLAN_URL ?? planFile("plan-url.txt")),
};
const common = { bundle: true, sourcemap: true, logLevel: "info", target: "es2022", define };
await Promise.all([
  build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "dist/main.js", platform: "node", format: "esm", external: ["electron"],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } }),
  build({ ...common, entryPoints: ["src/preload.ts"], outfile: "dist/preload.cjs", platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["src/renderer/app.ts"], outfile: "dist/renderer/app.js", platform: "browser", format: "iife" }),
]);
