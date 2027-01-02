import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Plan } from "../../src/main/plan";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const PUB = b64url(publicKey.export({ type: "spki", format: "der" }));
const token = (payload: object) => {
  const body = `HEPI1.${b64url(Buffer.from(JSON.stringify(payload)))}`;
  return `${body}.${b64url(sign("sha256", Buffer.from(body), { key: privateKey, dsaEncoding: "ieee-p1363" }))}`;
};
const now = Math.floor(Date.now() / 1000);
const plan = { v: 1, kind: "plan", paywall: true, issued: now, expires: 0, pro: ["guide"], freeTasksPerDay: 2, buyUrl: "https://example.com/pro" };

afterEach(() => vi.unstubAllGlobals());

describe("Hepi Pro on the desktop", () => {
  it("is free and fetches nothing without a built-in key", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const p = new Plan(mkdtempSync(path.join(tmpdir(), "hepi-")), "", "https://example.com/plan.txt");
    expect((await p.state()).paywall).toBe(false);
    expect(await p.useTask()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("turns on from a signed plan file, counts free tasks and unlocks with a licence key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(token(plan))));
    const dir = mkdtempSync(path.join(tmpdir(), "hepi-"));
    const p = new Plan(dir, PUB, "https://example.com/plan.txt");
    await p.refresh(true);
    const st = await p.state();
    expect(st).toMatchObject({ paywall: true, pro: false, locked: ["guide"] });
    expect(await p.locked("guide")).toMatch(/Hepi Pro/);
    expect(await p.useTask()).toBeNull();
    expect(await p.useTask()).toBeNull();
    expect(await p.useTask()).toMatch(/free tasks/);
    expect(await p.activate("HEPI1.nonsense.x")).toMatch(/isn't valid/);
    expect(await p.activate(token({ v: 1, kind: "license", id: "a1", plan: "pro", issued: now, expires: 0 }))).toBeNull();
    expect((await p.state()).pro).toBe(true);
    expect(await p.useTask()).toBeNull();
  });

  it("ignores a plan file that isn't signed with the key", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hepi-"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(`HEPI1.${b64url(Buffer.from(JSON.stringify(plan)))}.AAAA`)));
    const p = new Plan(dir, PUB, "https://example.com/plan.txt");
    await p.refresh(true);
    expect((await p.state()).paywall).toBe(false);
    writeFileSync(path.join(dir, "plan.json"), "not json");
    expect((await p.state()).paywall).toBe(false);
  });
});
