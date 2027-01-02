// Local storage helpers. Everything stays in the browser on the user's computer.
import type { Recipe } from "./memory";
import type { Application } from "./applications";
import type { SiteNote } from "./notes";
import {
  DEFAULT_SETTINGS,
  EMPTY_PROFILE,
  type LogEntry,
  type Profile,
  type SavedAnswer,
  type Settings,
  type StoredDocument,
} from "./types";

const LOG_LIMIT = 500;

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...((settings as Partial<Settings>) ?? {}) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

export async function getProfile(): Promise<Profile> {
  const { profile } = await chrome.storage.local.get("profile");
  return { ...EMPTY_PROFILE, ...((profile as Partial<Profile>) ?? {}) };
}

export async function saveProfile(profile: Profile): Promise<void> {
  await chrome.storage.local.set({ profile });
}

export async function getSavedAnswers(): Promise<SavedAnswer[]> {
  const { savedAnswers } = await chrome.storage.local.get("savedAnswers");
  return (savedAnswers as SavedAnswer[] | undefined) ?? [];
}

export async function saveAnswer(question: string, answer: string): Promise<void> {
  const list = await getSavedAnswers();
  const key = question.trim().toLowerCase();
  const rest = list.filter((a) => a.question.trim().toLowerCase() !== key);
  rest.push({ id: crypto.randomUUID(), question: question.trim(), answer: answer.trim(), savedAt: Date.now() });
  await chrome.storage.local.set({ savedAnswers: rest });
}

export async function setSavedAnswers(list: SavedAnswer[]): Promise<void> {
  await chrome.storage.local.set({ savedAnswers: list });
}

export async function getSiteNotes(): Promise<SiteNote[]> {
  const { siteNotes } = await chrome.storage.local.get("siteNotes");
  return (siteNotes as SiteNote[] | undefined) ?? [];
}

export async function setSiteNotes(siteNotes: SiteNote[]): Promise<void> {
  await chrome.storage.local.set({ siteNotes });
}

export async function getApplications(): Promise<Application[]> {
  const { applications } = await chrome.storage.local.get("applications");
  return (applications as Application[] | undefined) ?? [];
}

export async function setApplications(applications: Application[]): Promise<void> {
  await chrome.storage.local.set({ applications });
}

export async function getRecipes(): Promise<Recipe[]> {
  const { recipes } = await chrome.storage.local.get("recipes");
  return (recipes as Recipe[] | undefined) ?? [];
}

export async function setRecipes(recipes: Recipe[]): Promise<void> {
  await chrome.storage.local.set({ recipes });
}

export async function getDocuments(): Promise<StoredDocument[]> {
  const { documents } = await chrome.storage.local.get("documents");
  return (documents as StoredDocument[] | undefined) ?? [];
}

export async function setDocuments(documents: StoredDocument[]): Promise<void> {
  await chrome.storage.local.set({ documents });
}

export async function getLog(): Promise<LogEntry[]> {
  const { log } = await chrome.storage.local.get("log");
  return (log as LogEntry[] | undefined) ?? [];
}

let logQueue: Promise<void> = Promise.resolve();

export function appendLog(entry: Omit<LogEntry, "at">): Promise<void> {
  // Serialise writes so concurrent appends don't overwrite each other.
  // One failed write mustn't break every later one.
  logQueue = logQueue.catch(() => {}).then(async () => {
    const log = await getLog();
    log.push({ ...entry, at: Date.now() });
    await chrome.storage.local.set({ log: log.slice(-LOG_LIMIT) });
  });
  return logQueue;
}

export async function clearLog(): Promise<void> {
  await chrome.storage.local.set({ log: [] });
}

export async function exportAll(): Promise<string> {
  const data = await chrome.storage.local.get(null);
  // Never include API keys in an export.
  if (data.settings) data.settings = { ...data.settings, apiKey: "", localApiKey: "", cloudKeys: {} };
  // Keep the export small: list documents without their file bytes.
  if (Array.isArray(data.documents)) data.documents = data.documents.map((d: StoredDocument) => ({ ...d, data: "" }));
  return JSON.stringify(data, null, 2);
}

export async function deleteAll(): Promise<void> {
  await chrome.storage.local.clear();
}
