// Hepi Pro in the extension: reads the signed plan file now and then, keeps the licence key, and
// answers "can the person use this?". With no public key built in (the default), none of this does
// anything and nothing is fetched. See shared/plan.ts and licensing/README.md.
import { FREE_FOR_ALL, buyLine, dayKey, decide, isLicense, isPlan, newer, proMessage, verifyToken, type Feature, type License, type PlanConfig, type PlanState, FEATURES } from "../shared/plan";

const KEY = __HEPI_PLAN_KEY__;
const PLAN_URL = __HEPI_PLAN_URL__;
const REFRESH_MS = 12 * 60 * 60 * 1000;

interface Stored {
  planToken?: string;
  planCheckedAt?: number;
  licenseToken?: string;
  usage?: { day: string; tasks: number };
}

const get = async (): Promise<Stored> => (await chrome.storage.local.get(["planToken", "planCheckedAt", "licenseToken", "usage"])) as Stored;

/** Whether this build can have a paywall at all (a public key was built in). */
export const paywallPossible = () => Boolean(KEY && PLAN_URL);

/** Reads the plan file (at most twice a day unless forced). Never throws: no plan means free. */
export async function refreshPlan(force = false): Promise<void> {
  if (!paywallPossible()) return;
  const s = await get();
  if (!force && s.planCheckedAt && Date.now() - s.planCheckedAt < REFRESH_MS) return;
  await chrome.storage.local.set({ planCheckedAt: Date.now() });
  try {
    // No cookies and nothing about the person: just the file.
    const res = await fetch(PLAN_URL, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) return;
    const token = (await res.text()).trim().slice(0, 8000);
    const incoming = await verifyToken<PlanConfig>(token, KEY);
    if (!isPlan(incoming)) return;
    const current = s.planToken ? await verifyToken<PlanConfig>(s.planToken, KEY) : null;
    if (newer(isPlan(current) ? current : null, incoming) === incoming) await chrome.storage.local.set({ planToken: token });
  } catch {
    /* offline or no plan file yet: keep what we have */
  }
}

/** What the person can use right now. */
export async function planState(): Promise<PlanState> {
  if (!paywallPossible()) return FREE_FOR_ALL;
  void refreshPlan();
  const s = await get();
  const plan = s.planToken ? await verifyToken<PlanConfig>(s.planToken, KEY) : null;
  const license = s.licenseToken ? await verifyToken<License>(s.licenseToken, KEY) : null;
  return decide(isPlan(plan) ? plan : null, isLicense(license) ? license : null);
}

/** Saves a licence key if it's genuine. Returns an error message, or null when it worked. */
export async function activateLicense(token: string): Promise<string | null> {
  const t = token.trim().replace(/\s+/g, "");
  if (!paywallPossible()) return "This copy of Hepi doesn't use licence keys: everything is already included.";
  const license = await verifyToken<License>(t, KEY);
  if (!isLicense(license)) return "That licence key isn't valid. Check you copied all of it.";
  if (license.expires > 0 && license.expires < Date.now() / 1000) return "That licence key has expired.";
  await chrome.storage.local.set({ licenseToken: t });
  await refreshPlan(true);
  return null;
}

export async function removeLicense(): Promise<void> {
  await chrome.storage.local.remove("licenseToken");
}

/** null if the feature can be used, else the message to show. */
export async function lockedMessage(feature: Feature, state?: PlanState): Promise<string | null> {
  const st = state ?? (await planState());
  return st.locked.includes(feature) ? proMessage(st, FEATURES[feature]) : null;
}

/**
 * Counts a task that uses the AI against the free daily allowance. Returns the message to show when
 * the allowance is used up (the task then doesn't start), or null.
 */
export async function useTask(state: PlanState): Promise<string | null> {
  if (!state.paywall || state.pro || !state.freeTasksPerDay) return null;
  const { usage } = await get();
  const today = dayKey();
  const used = usage?.day === today ? usage.tasks : 0;
  if (used >= state.freeTasksPerDay) {
    return `You've used today's ${state.freeTasksPerDay} free tasks. The count starts again tomorrow, and tasks repeated from memory stay free. Hepi Pro has unlimited tasks.${buyLine(state)}`;
  }
  await chrome.storage.local.set({ usage: { day: today, tasks: used + 1 } });
  return null;
}

export async function tasksUsedToday(): Promise<number> {
  const { usage } = await get();
  return usage?.day === dayKey() ? usage.tasks : 0;
}
