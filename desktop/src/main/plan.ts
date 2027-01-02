// Hepi Pro in the desktop app: same rules as the extension (see shared/plan.ts and licensing/).
// With no public key built in (the default) nothing is fetched and everything is free.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FEATURES, FREE_FOR_ALL, buyLine, dayKey, decide, isLicense, isPlan, newer, proMessage, verifyToken, type Feature, type License, type PlanConfig, type PlanState } from "../shared/plan";

declare const __HEPI_PLAN_KEY__: string;
declare const __HEPI_PLAN_URL__: string;
// Plain `node` runs (the unit tests) have no build step: no key, so no paywall.
const KEY = typeof __HEPI_PLAN_KEY__ === "string" ? __HEPI_PLAN_KEY__ : "";
const PLAN_URL = typeof __HEPI_PLAN_URL__ === "string" ? __HEPI_PLAN_URL__ : "";
const REFRESH_MS = 12 * 60 * 60 * 1000;

interface Stored {
  planToken?: string;
  planCheckedAt?: number;
  licenseToken?: string;
  usage?: { day: string; tasks: number };
}

export class Plan {
  private file: string;
  constructor(dir: string, private key = KEY, private url = PLAN_URL) {
    this.file = path.join(dir, "plan.json");
  }

  get possible() {
    return Boolean(this.key && this.url);
  }

  private read(): Stored {
    try {
      return existsSync(this.file) ? (JSON.parse(readFileSync(this.file, "utf8")) as Stored) : {};
    } catch {
      return {};
    }
  }

  private write(patch: Partial<Stored>) {
    writeFileSync(this.file, JSON.stringify({ ...this.read(), ...patch }), { mode: 0o600 });
  }

  async refresh(force = false) {
    if (!this.possible) return;
    const s = this.read();
    if (!force && s.planCheckedAt && Date.now() - s.planCheckedAt < REFRESH_MS) return;
    this.write({ planCheckedAt: Date.now() });
    try {
      const res = await fetch(this.url, { cache: "no-store" });
      if (!res.ok) return;
      const token = (await res.text()).trim().slice(0, 8000);
      const incoming = await verifyToken<PlanConfig>(token, this.key);
      if (!isPlan(incoming)) return;
      const current = s.planToken ? await verifyToken<PlanConfig>(s.planToken, this.key) : null;
      if (newer(isPlan(current) ? current : null, incoming) === incoming) this.write({ planToken: token });
    } catch {
      /* offline or no plan file: keep what we have */
    }
  }

  async state(): Promise<PlanState> {
    if (!this.possible) return FREE_FOR_ALL;
    void this.refresh();
    const s = this.read();
    const plan = s.planToken ? await verifyToken<PlanConfig>(s.planToken, this.key) : null;
    const license = s.licenseToken ? await verifyToken<License>(s.licenseToken, this.key) : null;
    return decide(isPlan(plan) ? plan : null, isLicense(license) ? license : null);
  }

  async activate(token: string): Promise<string | null> {
    const t = token.trim().replace(/\s+/g, "");
    if (!this.possible) return "This copy of Hepi doesn't use licence keys: everything is already included.";
    const license = await verifyToken<License>(t, this.key);
    if (!isLicense(license)) return "That licence key isn't valid. Check you copied all of it.";
    if (license.expires > 0 && license.expires < Date.now() / 1000) return "That licence key has expired.";
    this.write({ licenseToken: t });
    await this.refresh(true);
    return null;
  }

  removeLicense() {
    this.write({ licenseToken: undefined });
  }

  async locked(feature: Feature, st?: PlanState): Promise<string | null> {
    const s = st ?? (await this.state());
    return s.locked.includes(feature) ? proMessage(s, FEATURES[feature]) : null;
  }

  /** Counts an AI task against the free daily allowance; the message when it's used up. */
  async useTask(st?: PlanState): Promise<string | null> {
    const s = st ?? (await this.state());
    if (!s.paywall || s.pro || !s.freeTasksPerDay) return null;
    const today = dayKey();
    const u = this.read().usage;
    const used = u?.day === today ? u.tasks : 0;
    if (used >= s.freeTasksPerDay) return `You've used today's ${s.freeTasksPerDay} free tasks. The count starts again tomorrow. Hepi Pro has unlimited tasks.${buyLine(s)}`;
    this.write({ usage: { day: today, tasks: used + 1 } });
    return null;
  }

  usedToday(): number {
    const u = this.read().usage;
    return u?.day === dayKey() ? u.tasks : 0;
  }
}
