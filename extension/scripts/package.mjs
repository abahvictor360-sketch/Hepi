// Zips the built extension (dist/) into release/hepi-<version>.zip, ready to load or upload to a store.
// Source maps are left out to keep the download small. Run `npm run build` first.
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";

const root = new URL("..", import.meta.url).pathname;
const dist = path.join(root, "dist");
const manifest = JSON.parse(readFileSync(path.join(dist, "manifest.json"), "utf8"));

const files = {};
function add(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) add(full);
    else if (!name.endsWith(".map")) files[path.relative(dist, full).split(path.sep).join("/")] = readFileSync(full);
  }
}
add(dist);

const out = path.join(root, "release", `hepi-${manifest.version}.zip`);
mkdirSync(path.dirname(out), { recursive: true });
const zip = zipSync(files, { level: 9 });
writeFileSync(out, zip);
console.log(`${path.relative(root, out)}: ${Object.keys(files).length} files, ${(zip.length / 1024).toFixed(0)} KB`);
