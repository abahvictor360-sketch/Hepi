// Local storage for Hepi Desktop: one JSON file in the app's user-data folder.
// The API key is encrypted with the operating system's keychain when available.
import { STATUSES, newApplication, upsert, type Application } from "../shared/applications";
import { app, safeStorage } from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ControlMode, Profile, PublicSettings, SavedAnswer } from "../shared/types";
import { EMPTY_PROFILE } from "../shared/types";

export interface Settings {
  /** The person said "Not now" to setting up Hepi for their browser. */
  browserSetupDismissed: boolean;
  /** The day the follow-up notification was last shown (once a day at most). */
  followUpNoticeDay?: string;
  apiKey: string;
  model: string;
  mode: ControlMode;
  guideIntervalSec: number;
  apiBaseUrl: string;
  /** Hepi asks before a single task spends more than this (US dollars). */
  taskBudgetUsd: number;
}

export interface LogEntry {
  at: number;
  kind: string;
  text: string;
}

interface FileShape {
  settings: Omit<Settings, "apiKey"> & { apiKeyEnc?: string; apiKeyPlain?: string };
  profile: Profile;
  savedAnswers: SavedAnswer[];
  log: LogEntry[];
  /** Job applications (see shared/applications.ts). */
  applications: Application[];
}

const DEFAULTS: FileShape = {
  settings: { model: "claude-opus-5-5", mode: "confirm", guideIntervalSec: 30, apiBaseUrl: "", browserSetupDismissed: false, taskBudgetUsd: 1 },
  profile: EMPTY_PROFILE,
  savedAnswers: [],
  log: [],
  applications: [],
};

export class Store {
  private data: FileShape;
  private file: string;

  constructor(dir = app.getPath("userData")) {
    mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, "hepi.json");
    let loaded: Partial<FileShape> = {};
    if (existsSync(this.file)) {
      try {
        loaded = JSON.parse(readFileSync(this.file, "utf8"));
      } catch {
        renameSync(this.file, `${this.file}.broken-${Date.now()}`); // keep it for the user, start fresh
      }
    }
    this.data = {
      settings: { ...DEFAULTS.settings, ...loaded.settings },
      profile: { ...EMPTY_PROFILE, ...loaded.profile },
      savedAnswers: loaded.savedAnswers ?? [],
      log: loaded.log ?? [],
      applications: Array.isArray(loaded.applications) ? loaded.applications : [],
    };
  }

  private save() {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    renameSync(tmp, this.file);
  }

  get settings(): Settings {
    const s = this.data.settings;
    let apiKey = s.apiKeyPlain ?? "";
    if (s.apiKeyEnc) {
      try {
        apiKey = safeStorage.decryptString(Buffer.from(s.apiKeyEnc, "base64"));
      } catch {
        apiKey = "";
      }
    }
    const { apiKeyEnc: _e, apiKeyPlain: _p, ...rest } = s;
    return { ...rest, apiKey };
  }

  publicSettings(): PublicSettings {
    const s = this.settings;
    return {
      hasApiKey: Boolean(s.apiKey),
      keyStoredSecurely: Boolean(this.data.settings.apiKeyEnc),
      model: s.model,
      mode: s.mode,
      guideIntervalSec: s.guideIntervalSec,
      taskBudgetUsd: s.taskBudgetUsd ?? 1,
    };
  }

  saveSettings(patch: Partial<Settings>) {
    const { apiKey, ...rest } = patch;
    Object.assign(this.data.settings, rest);
    if (apiKey !== undefined) {
      delete this.data.settings.apiKeyEnc;
      delete this.data.settings.apiKeyPlain;
      if (apiKey) {
        if (safeStorage.isEncryptionAvailable()) this.data.settings.apiKeyEnc = safeStorage.encryptString(apiKey).toString("base64");
        else this.data.settings.apiKeyPlain = apiKey; // e.g. Linux without a keyring; the panel says so
      }
    }
    this.save();
  }

  get profile(): Profile {
    return this.data.profile;
  }

  saveProfile(p: Partial<Profile>) {
    this.data.profile = { ...this.data.profile, ...p };
    this.save();
  }

  get applications(): Application[] {
    return this.data.applications;
  }

  setApplications(list: Application[]) {
    this.data.applications = list;
    this.save();
  }

  get savedAnswers(): SavedAnswer[] {
    return this.data.savedAnswers;
  }

  saveAnswer(question: string, answer: string) {
    const key = question.trim().toLowerCase();
    this.data.savedAnswers = this.data.savedAnswers.filter((a) => a.question.trim().toLowerCase() !== key);
    this.data.savedAnswers.push({ id: crypto.randomUUID(), question: question.trim(), answer: answer.trim(), savedAt: Date.now() });
    this.save();
  }

  /** Bring in the profile and saved answers from a Hepi browser-extension export file. */
  importExtensionExport(json: string): { profile: boolean; answers: number; applications: number } {
    const data = JSON.parse(json);
    let profile = false;
    if (data.profile && typeof data.profile === "object") {
      const p: Partial<Profile> = {};
      for (const k of Object.keys(EMPTY_PROFILE) as (keyof Profile)[]) if (typeof data.profile[k] === "string") (p as Record<string, string>)[k] = data.profile[k];
      this.data.profile = { ...this.data.profile, ...p };
      profile = true;
    }
    let answers = 0;
    if (Array.isArray(data.savedAnswers)) {
      for (const a of data.savedAnswers) {
        if (typeof a?.question === "string" && typeof a?.answer === "string") {
          const key = a.question.trim().toLowerCase();
          this.data.savedAnswers = this.data.savedAnswers.filter((x) => x.question.trim().toLowerCase() !== key);
          this.data.savedAnswers.push({ id: crypto.randomUUID(), question: a.question.trim(), answer: a.answer.trim(), savedAt: Date.now() });
          answers++;
        }
      }
    }
    // Applications tracked by Hepi in the browser come along too (the same job stays one entry).
    let applications = 0;
    if (Array.isArray(data.applications)) {
      for (const a of data.applications) {
        if (!a || (typeof a.company !== "string" && typeof a.role !== "string")) continue;
        let one = newApplication({ company: a.company, role: a.role, url: typeof a.url === "string" ? a.url : "", notes: typeof a.notes === "string" ? a.notes : "", source: a.source === "hepi" ? "hepi" : "you", now: Number(a.appliedAt) || Date.now() });
        if (STATUSES.includes(a.status)) one = { ...one, status: a.status };
        this.data.applications = upsert(this.data.applications, one);
        applications++;
      }
    }
    if (!profile && !answers && !applications) throw new Error("That file doesn't look like a Hepi export.");
    this.save();
    return { profile, answers, applications };
  }

  log(kind: string, text: string) {
    this.data.log.push({ at: Date.now(), kind, text: text.slice(0, 500) });
    if (this.data.log.length > 500) this.data.log.splice(0, this.data.log.length - 500);
    this.save();
  }

  get logEntries(): LogEntry[] {
    return this.data.log;
  }

  deleteAll() {
    this.data = structuredClone(DEFAULTS);
    this.save();
  }
}
