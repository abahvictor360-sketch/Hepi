// Hepi Pro: a paywall that is OFF until the developer turns it on, with no server needed until then.
//
// How it turns on: the developer signs a small "plan" file with their private key (see licensing/)
// and puts it at the plan address. Hepi reads it now and then; only a file signed with the matching
// key counts, so nobody else can switch the paywall on or off. Licence keys are signed the same way
// and checked offline. This file is shared word for word by the extension and the desktop app (keep
// extension/src/shared/plan.ts the same); the Android app has the same rules in core/Plan.kt.
//
// Safe defaults: no key built in, no plan file, a plan that doesn't verify, or an expired plan all
// mean "everything is free". A fetch failure keeps the last good plan until it expires.

/** Features a plan can keep for Pro. Anything not listed in the plan stays free. */
export const FEATURES = {
  research: "Deep research across many web pages",
  guide: "Guide me (Hepi watches and suggests as you go)",
  memory: "Repeating tasks from memory",
  computer: "Handing tasks to the Hepi desktop app",
  local: "Offline models on your own computer",
  voice: "Microphone and transcription",
} as const;
export type Feature = keyof typeof FEATURES;

export interface PlanConfig {
  v: 1;
  kind: "plan";
  /** true turns the paywall on. */
  paywall: boolean;
  /** When this plan was signed (seconds). A newer plan replaces an older one, never the reverse. */
  issued: number;
  /** After this (seconds) the plan no longer counts until a newer one is read: 0 = never. */
  expires: number;
  /** Features only Pro can use while the paywall is on. */
  pro: Feature[];
  /** Free users: tasks that use the AI per day (0 = no limit). Repeats from memory don't count. */
  freeTasksPerDay: number;
  /** Where to buy Pro (a web page). */
  buyUrl: string;
  /** A short line shown with the offer. */
  message?: string;
  /** Licence ids that no longer count (refunds, leaked keys). */
  revoked?: string[];
}

export interface License {
  v: 1;
  kind: "license";
  id: string;
  plan: "pro";
  /** Seconds; 0 = never expires. */
  expires: number;
  issued: number;
  /** Optional name shown in settings, e.g. the buyer's first name or order number. */
  label?: string;
}

export interface PlanState {
  paywall: boolean;
  pro: boolean;
  locked: Feature[];
  freeTasksPerDay: number;
  buyUrl: string;
  message: string;
  license?: { id: string; label?: string; expires: number };
  /** Why a licence key didn't count, for settings. */
  licenseProblem?: string;
}

export const FREE_FOR_ALL: PlanState = { paywall: false, pro: false, locked: [], freeTasksPerDay: 0, buyUrl: "", message: "" };

const PREFIX = "HEPI1";

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/**
 * Checks a signed token ("HEPI1.<payload>.<signature>") against the built-in public key (SPKI,
 * base64) and returns its contents, or null if it isn't genuine.
 */
export async function verifyToken<T>(token: string, publicKeyB64: string): Promise<T | null> {
  if (!publicKeyB64) return null;
  const parts = token.trim().replace(/\s+/g, "").split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;
  try {
    const key = await crypto.subtle.importKey("spki", b64urlToBytes(publicKeyB64), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64urlToBytes(parts[2]), signed);
    if (!ok) return null;
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1]))) as T;
  } catch {
    return null;
  }
}

export function isPlan(x: unknown): x is PlanConfig {
  const p = x as PlanConfig;
  return Boolean(p) && p.v === 1 && p.kind === "plan" && typeof p.paywall === "boolean" && Number.isFinite(p.issued) && Array.isArray(p.pro);
}

export function isLicense(x: unknown): x is License {
  const l = x as License;
  return Boolean(l) && l.v === 1 && l.kind === "license" && l.plan === "pro" && typeof l.id === "string" && Number.isFinite(l.expires);
}

/** What the person can use, from the verified plan and licence (either may be missing). */
export function decide(plan: PlanConfig | null, license: License | null, now = Date.now() / 1000): PlanState {
  if (!plan || !plan.paywall || (plan.expires > 0 && plan.expires < now)) {
    return { ...FREE_FOR_ALL, license: license ? { id: license.id, label: license.label, expires: license.expires } : undefined };
  }
  let licenseProblem: string | undefined;
  let pro = false;
  if (license) {
    if (license.expires > 0 && license.expires < now) licenseProblem = "This licence key has expired.";
    else if (plan.revoked?.includes(license.id)) licenseProblem = "This licence key is no longer valid. Contact support if you think that's a mistake.";
    else pro = true;
  }
  const known = Object.keys(FEATURES) as Feature[];
  return {
    paywall: true,
    pro,
    locked: pro ? [] : plan.pro.filter((f) => known.includes(f)),
    freeTasksPerDay: pro ? 0 : Math.max(0, Math.floor(plan.freeTasksPerDay || 0)),
    buyUrl: /^https:\/\//.test(plan.buyUrl) ? plan.buyUrl : "",
    message: (plan.message ?? "").slice(0, 200),
    license: license ? { id: license.id, label: license.label, expires: license.expires } : undefined,
    licenseProblem,
  };
}

/** The plain message shown when something is kept for Pro. */
export function proMessage(state: PlanState, what: string): string {
  return `${what} is part of Hepi Pro.${buyLine(state)}`;
}

/** How to get Pro, as a sentence to add to a message. */
export function buyLine(state: PlanState): string {
  return state.buyUrl ? ` Get it at ${state.buyUrl}, then enter your licence key in Hepi's settings.` : " Enter a licence key in Hepi's settings to unlock it.";
}

/** Which plan file wins: a genuine, newer one. */
export function newer(current: PlanConfig | null, incoming: PlanConfig | null): PlanConfig | null {
  if (!incoming) return current;
  if (!current) return incoming;
  return incoming.issued >= current.issued ? incoming : current;
}

/** Today's date in the person's time zone, for the daily task count. */
export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
