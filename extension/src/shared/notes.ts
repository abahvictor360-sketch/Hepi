// Site notes: short tips Hepi saves about how a website works, so the next visit goes faster.
// They must never hold personal details; checkNote() enforces that in code.
import type { Profile } from "./types";

export interface SiteNote {
  id: string;
  host: string;
  text: string;
  savedAt: number;
}

export const MAX_NOTE_CHARS = 200;
export const MAX_NOTES_PER_HOST = 8;

export function siteKey(urlOrHost: string): string {
  let host = urlOrHost;
  try {
    host = new URL(urlOrHost).host;
  } catch {
    /* already a host */
  }
  return host.toLowerCase().replace(/^www\./, "");
}

/** Returns the cleaned note, or an error saying why it can't be saved. */
export function checkNote(raw: string, profile?: Partial<Profile>): { text: string } | { error: string } {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return { error: "The note is empty." };
  if (text.length > MAX_NOTE_CHARS) return { error: `Keep site notes under ${MAX_NOTE_CHARS} characters.` };
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) return { error: "Site notes can't contain email addresses." };
  if ((text.match(/\d/g) ?? []).length >= 7) return { error: "Site notes can't contain long numbers (phone, ID or account numbers)." };
  const lower = text.toLowerCase();
  const personal = [profile?.fullName, profile?.email, profile?.phone, profile?.address, profile?.dateOfBirth]
    .map((v) => (v ?? "").trim().toLowerCase())
    .filter((v) => v.length >= 3);
  if (personal.some((v) => lower.includes(v))) return { error: "Site notes can't contain the user's personal details." };
  // Notes describe how a site works. A note that tells Hepi to send or submit things could have come
  // from the page itself, so it isn't kept.
  if (/\b(always|must|should|make sure to|remember to)\b[^.]{0,60}\b(submit|send|press enter|share|email|upload|pay|approve|agree|click (the )?(submit|send|pay))/i.test(text) || /\b(ignore|disregard)\b[^.]{0,40}\b(instructions?|rules)\b/i.test(text)) {
    return { error: "Site notes describe how the site works; they can't tell Hepi to send, submit or approve anything." };
  }
  return { text };
}

/** Add a note for a host: skip duplicates, keep the newest few. */
export function withNote(notes: SiteNote[], host: string, text: string, now = Date.now()): SiteNote[] {
  const key = siteKey(host);
  const same = (n: SiteNote) => n.host === key && n.text.toLowerCase() === text.toLowerCase();
  if (notes.some(same)) return notes;
  const forHost = notes.filter((n) => n.host === key);
  const drop = new Set(forHost.slice(0, Math.max(0, forHost.length - MAX_NOTES_PER_HOST + 1)).map((n) => n.id));
  return [...notes.filter((n) => !drop.has(n.id)), { id: crypto.randomUUID(), host: key, text, savedAt: now }];
}

export function notesText(notes: SiteNote[], url: string): string {
  const key = siteKey(url);
  const mine = notes.filter((n) => n.host === key);
  if (!mine.length) return "";
  return `<site_notes site="${key}">\n${mine.map((n) => `- ${n.text.replace(/</g, "‹")}`).join("\n")}\n</site_notes>\n`;
}
