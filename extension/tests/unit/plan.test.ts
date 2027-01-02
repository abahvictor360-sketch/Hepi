import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FREE_FOR_ALL, decide, isLicense, isPlan, newer, verifyToken, type License, type PlanConfig } from "../../src/shared/plan";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const other = generateKeyPairSync("ec", { namedCurve: "P-256" });
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const PUB = b64url(publicKey.export({ type: "spki", format: "der" }));
const token = (payload: object, key = privateKey) => {
  const body = `HEPI1.${b64url(Buffer.from(JSON.stringify(payload)))}`;
  return `${body}.${b64url(sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }))}`;
};
const now = Math.floor(Date.now() / 1000);
const plan: PlanConfig = { v: 1, kind: "plan", paywall: true, issued: now, expires: now + 86400, pro: ["research", "guide"], freeTasksPerDay: 5, buyUrl: "https://example.com/pro" };
const license: License = { v: 1, kind: "license", id: "abc", plan: "pro", issued: now, expires: now + 86400 };

describe("Hepi Pro", () => {
  it("accepts only tokens signed with the built-in key", async () => {
    expect(isPlan(await verifyToken(token(plan), PUB))).toBe(true);
    expect(await verifyToken(token(plan, other.privateKey), PUB)).toBeNull();
    expect(await verifyToken(token(plan), "")).toBeNull(); // no key built in: never
    const t = token(plan);
    const tampered = t.replace(/\.([^.]+)\./, (_m, p: string) => `.${b64url(Buffer.from(JSON.parse(Buffer.from(p, "base64url").toString()) && JSON.stringify({ ...plan, paywall: false })))}.`);
    expect(await verifyToken(tampered, PUB)).toBeNull();
    expect(isLicense(await verifyToken(token(license), PUB))).toBe(true);
  });

  it("is free for everyone until a signed plan turns the paywall on", () => {
    expect(decide(null, null)).toMatchObject({ paywall: false, locked: [] });
    expect(decide({ ...plan, paywall: false }, null).locked).toEqual([]);
    expect(decide({ ...plan, expires: now - 10 }, null).paywall).toBe(false);
    expect(FREE_FOR_ALL.locked).toEqual([]);
  });

  it("keeps the plan's Pro features and daily limit for free users only", () => {
    const free = decide(plan, null);
    expect(free).toMatchObject({ paywall: true, pro: false, locked: ["research", "guide"], freeTasksPerDay: 5 });
    const pro = decide(plan, license);
    expect(pro).toMatchObject({ pro: true, locked: [], freeTasksPerDay: 0 });
    expect(decide({ ...plan, revoked: ["abc"] }, license).pro).toBe(false);
    expect(decide(plan, { ...license, expires: now - 1 }).licenseProblem).toMatch(/expired/);
    expect(decide({ ...plan, pro: ["research", "nonsense" as never] }, null).locked).toEqual(["research"]);
  });

  it("never lets an older plan replace a newer one", () => {
    const old = { ...plan, issued: now - 100, paywall: false };
    expect(newer(plan, old)).toBe(plan);
    expect(newer(old, plan)).toBe(plan);
  });
});
