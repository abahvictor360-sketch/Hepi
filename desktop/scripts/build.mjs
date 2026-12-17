// Builds Hepi Desktop into dist/: main (ESM), preload (CommonJS, needed by Electron's sandbox), panel (browser).
import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("dist/renderer", { recursive: true });
mkdirSync("dist/assets", { recursive: true });
cpSync("src/renderer/index.html", "dist/renderer/index.html");
cpSync("src/renderer/styles.css", "dist/renderer/styles.css");
cpSync("../extension/public/icons/128.png", "dist/assets/icon.png");
cpSync("../extension/public/icons/32.png", "dist/assets/tray.png");

const common = { bundle: true, sourcemap: true, logLevel: "info", target: "es2022" };
await Promise.all([
  build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "dist/main.js", platform: "node", format: "esm", external: ["electron"],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } }),
  build({ ...common, entryPoints: ["src/preload.ts"], outfile: "dist/preload.cjs", platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["src/renderer/app.ts"], outfile: "dist/renderer/app.js", platform: "browser", format: "iife" }),
]);
