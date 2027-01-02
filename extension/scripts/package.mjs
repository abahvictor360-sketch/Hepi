// Zips the built extension (dist/) into release/hepi-<version>.zip, ready to load or upload to a store.
// Source maps are left out to keep the download small. Run `npm run build` first.
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";

const root = new URL("..", import.meta.url).pathname;
const dist = path.join(root, "dist");
if (existsSync(path.join(dist, ".test-build"))) {
  console.error("dist/ is a test build (from npm run e2e). Run npm run build first, then package.");
  process.exit(1);
}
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

function write(name, f) {
  const out = path.join(root, "release", name);
  mkdirSync(path.dirname(out), { recursive: true });
  const zip = zipSync(f, { level: 9 });
  writeFileSync(out, zip);
  console.log(`${path.relative(root, out)}: ${Object.keys(f).length} files, ${(zip.length / 1024).toFixed(0)} KB`);
}
// For "Load unpacked" and the desktop app: keeps the fixed ID from "key".
write(`hepi-${manifest.version}.zip`, files);
// For the Chrome Web Store and Edge Add-ons: the stores give the extension their own ID and refuse "key".
const { key: _key, ...storeManifest } = manifest;
write(`hepi-${manifest.version}-store.zip`, { ...files, "manifest.json": new TextEncoder().encode(JSON.stringify(storeManifest, null, 2)) });
