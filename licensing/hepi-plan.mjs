#!/usr/bin/env node
// Hepi Pro tools for the developer: make the signing key, sign the plan file that turns the paywall on
// or off, and make licence keys for people who pay. Needs only Node (18 or newer).
//
//   node licensing/hepi-plan.mjs keys                 make a key pair (once)
//   node licensing/hepi-plan.mjs plan plan.json       sign a plan file -> prints the text to upload
//   node licensing/hepi-plan.mjs license --days 365 --label "Order 1042"
//                                                     make a licence key for one buyer
//   node licensing/hepi-plan.mjs check <token>        show what a plan or licence token says
//
// The private key lives outside this repository (default ~/.hepi-plan/private.pem, or set
// HEPI_PLAN_KEY to another path). Never commit it or put it in an app: anyone who has it can make
// licence keys and switch the paywall. The public key goes in licensing/public-key.txt, which the
// three apps build in.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_FILE = path.join(here, "public-key.txt");
const PRIVATE_FILE = process.env.HEPI_PLAN_KEY || path.join(homedir(), ".hepi-plan", "private.pem");
const PREFIX = "HEPI1";
const FEATURES = ["research", "guide", "memory", "computer", "local", "voice"];

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

function privateKey() {
  if (!existsSync(PRIVATE_FILE)) fail(`No private key at ${PRIVATE_FILE}. Run "node licensing/hepi-plan.mjs keys" first, or set HEPI_PLAN_KEY.`);
  return createPrivateKey(readFileSync(PRIVATE_FILE));
}

function publicKeyB64() {
  const k = existsSync(PUBLIC_FILE) ? readFileSync(PUBLIC_FILE, "utf8").trim() : "";
  if (!k) fail(`${PUBLIC_FILE} is empty. Run "keys" first.`);
  return k;
}

/** "HEPI1.<payload>.<signature>": ECDSA P-256 with SHA-256, signature as raw r||s (64 bytes). */
function makeToken(payload) {
  const body = `${PREFIX}.${b64url(JSON.stringify(payload))}`;
  const sig = sign("sha256", Buffer.from(body), { key: privateKey(), dsaEncoding: "ieee-p1363" });
  return `${body}.${b64url(sig)}`;
}

function readToken(token) {
  const [p, body, sig] = token.trim().split(".");
  if (p !== PREFIX || !body || !sig) fail("That isn't a Hepi token.");
  const key = createPublicKey({ key: fromB64url(publicKeyB64()), format: "der", type: "spki" });
  const ok = verify("sha256", Buffer.from(`${p}.${body}`), { key, dsaEncoding: "ieee-p1363" }, fromB64url(sig));
  return { ok, payload: JSON.parse(fromB64url(body).toString("utf8")) };
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const now = () => Math.floor(Date.now() / 1000);
const [, , cmd, file] = process.argv;

if (cmd === "keys") {
  if (existsSync(PRIVATE_FILE) && !process.argv.includes("--force")) fail(`A private key already exists at ${PRIVATE_FILE}. Keep using it (the apps already trust it), or pass --force to replace it, which makes every licence key you sold stop working.`);
  const { privateKey: priv, publicKey: pub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  mkdirSync(path.dirname(PRIVATE_FILE), { recursive: true, mode: 0o700 });
  writeFileSync(PRIVATE_FILE, priv.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  writeFileSync(PUBLIC_FILE, b64url(pub.export({ type: "spki", format: "der" })) + "\n");
  console.log(`Private key: ${PRIVATE_FILE} (back it up somewhere safe; never share or commit it)`);
  console.log(`Public key written to ${PUBLIC_FILE}. Rebuild and release the apps so they trust it.`);
} else if (cmd === "plan") {
  if (!file) fail("Give the plan file: node licensing/hepi-plan.mjs plan plan.json");
  const p = JSON.parse(readFileSync(file, "utf8"));
  const bad = (p.pro ?? []).filter((f) => !FEATURES.includes(f));
  if (bad.length) fail(`Unknown feature(s): ${bad.join(", ")}. Known: ${FEATURES.join(", ")}.`);
  if (p.paywall && !/^https:\/\//.test(p.buyUrl ?? "")) fail("buyUrl must be an https:// address when the paywall is on.");
  const days = Number(p.validDays ?? 45);
  const plan = {
    v: 1,
    kind: "plan",
    paywall: Boolean(p.paywall),
    issued: now(),
    expires: days > 0 ? now() + days * 86400 : 0,
    pro: p.pro ?? [],
    freeTasksPerDay: Number(p.freeTasksPerDay ?? 0),
    buyUrl: p.buyUrl ?? "",
    message: p.message ?? "",
    revoked: p.revoked ?? [],
  };
  const token = makeToken(plan);
  const out = arg("out", "plan.txt");
  writeFileSync(out, token + "\n");
  console.log(`Signed. Upload ${out} to your plan address (licensing/plan-url.txt), served as text with the header Access-Control-Allow-Origin: *.`);
  console.log(`It counts until ${plan.expires ? new Date(plan.expires * 1000).toISOString().slice(0, 10) : "forever"}: sign and upload a fresh one before then.`);
} else if (cmd === "license") {
  const days = Number(arg("days", "365"));
  const license = { v: 1, kind: "license", id: arg("id", b64url(randomBytes(9))), plan: "pro", issued: now(), expires: days > 0 ? now() + days * 86400 : 0 };
  const label = arg("label");
  if (label) license.label = String(label).slice(0, 60);
  console.log(makeToken(license));
  console.error(`Licence ${license.id}${license.expires ? `, valid until ${new Date(license.expires * 1000).toISOString().slice(0, 10)}` : ", never expires"}. Keep the id: add it to "revoked" in your plan to cancel it.`);
} else if (cmd === "check") {
  if (!file) fail("Give the token to check.");
  const { ok, payload } = readToken(file);
  console.log(ok ? "Genuine (signed with your key)." : "NOT genuine: not signed with your key.");
  console.log(JSON.stringify(payload, null, 2));
} else {
  console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 11).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
}
