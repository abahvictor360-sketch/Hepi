// Kept the same as extension/src/shared/applications.ts.
// Job-application tracker: every application Hepi sends (and any you add yourself) in one list, with
// its status, notes and a nudge to follow up. Kept in this browser only.

export const STATUSES = ["applied", "interview", "offer", "rejected", "withdrawn"] as const;
export type AppStatus = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<AppStatus, string> = {
  applied: "Applied",
  interview: "Interview",
  offer: "Offer",
  rejected: "Not selected",
  withdrawn: "Withdrawn",
};

export interface Application {
  id: string;
  company: string;
  role: string;
  url: string;
  status: AppStatus;
  appliedAt: number;
  updatedAt: number;
  notes: string;
  /** "hepi" when Hepi sent it, "you" when added by hand. */
  source: "hepi" | "you";
}

export const MAX_APPLICATIONS = 500;
/** Days after applying, with no news, before Hepi suggests following up. */
export const FOLLOW_UP_DAYS = 7;

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** The same job, however the address is dressed up (tracking parameters, #anchors, trailing slashes). */
export function jobKey(url: string): string {
  try {
    const u = new URL(url);
    const keep = [...u.searchParams].filter(([k]) => /^(id|job|jobid|job_id|gh_jid|posting|req|reqid|vacancy|position|jk)$/i.test(k));
    return `${u.host.replace(/^www\./, "")}${u.pathname.replace(/\/(apply|application|submit|thank-?you|confirmation|success)?\/?$/i, "")}${keep.length ? "?" + keep.map(([k, v]) => `${k}=${v}`).join("&") : ""}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

export function newApplication(fields: { company?: string; role?: string; url?: string; notes?: string; source?: "hepi" | "you"; now?: number }): Application {
  const now = fields.now ?? Date.now();
  return {
    id: `a${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    company: clean(fields.company, 120),
    role: clean(fields.role, 160),
    url: /^https?:\/\//.test(fields.url ?? "") ? clean(fields.url, 600) : "",
    status: "applied",
    appliedAt: now,
    updatedAt: now,
    notes: String(fields.notes ?? "").slice(0, 2000),
    source: fields.source ?? "you",
  };
}

/**
 * Adds an application, or updates the one already there for the same job (filling in a missing
 * company or role, never overwriting what the person typed). Newest first, within the limit.
 */
export function upsert(list: Application[], a: Application): Application[] {
  const key = a.url ? jobKey(a.url) : "";
  const i = key ? list.findIndex((x) => x.url && jobKey(x.url) === key) : -1;
  if (i < 0) return [a, ...list].slice(0, MAX_APPLICATIONS);
  const old = list[i];
  const merged: Application = { ...old, company: old.company || a.company, role: old.role || a.role, updatedAt: a.updatedAt };
  return [merged, ...list.slice(0, i), ...list.slice(i + 1)];
}

export function update(list: Application[], id: string, patch: Partial<Pick<Application, "status" | "notes" | "company" | "role">>, now = Date.now()): Application[] {
  return list.map((a) =>
    a.id === id
      ? {
          ...a,
          ...(patch.status && (STATUSES as readonly string[]).includes(patch.status) ? { status: patch.status } : {}),
          ...(patch.notes !== undefined ? { notes: String(patch.notes).slice(0, 2000) } : {}),
          ...(patch.company !== undefined ? { company: clean(patch.company, 120) } : {}),
          ...(patch.role !== undefined ? { role: clean(patch.role, 160) } : {}),
          updatedAt: now,
        }
      : a,
  );
}

/** Still waiting to hear back a week or more after applying. */
export function needsFollowUp(a: Application, now = Date.now()): boolean {
  return a.status === "applied" && now - Math.max(a.appliedAt, a.updatedAt) >= FOLLOW_UP_DAYS * 86_400_000;
}

export function counts(list: Application[]): Record<AppStatus, number> & { followUp: number } {
  const c = { applied: 0, interview: 0, offer: 0, rejected: 0, withdrawn: 0, followUp: 0 };
  for (const a of list) {
    c[a.status]++;
    if (needsFollowUp(a)) c.followUp++;
  }
  return c;
}

/** A spreadsheet of the list (opens in Excel, Sheets, Numbers). */
export function toCsv(list: Application[]): string {
  const cell = (v: string) => {
    // A leading = + - @ would run as a formula in a spreadsheet: keep it as text.
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = ["Company", "Role", "Status", "Applied", "Last update", "Link", "Notes", "Added by"];
  const rows = list.map((a) =>
    [a.company, a.role, STATUS_LABEL[a.status], new Date(a.appliedAt).toISOString().slice(0, 10), new Date(a.updatedAt).toISOString().slice(0, 10), a.url, a.notes, a.source === "hepi" ? "Hepi" : "You"].map(cell).join(","),
  );
  return [head.join(","), ...rows].join("\r\n") + "\r\n";
}

/** Words that say a page is a job application, for noticing one Hepi sent without being told. */
export function looksLikeJobApplication(text: string): boolean {
  return /\b(apply|application|applicant|resume|résumé|curriculum vitae|\bcv\b|cover letter|vacanc|job|position|role|career|recruit|hiring)\b/i.test(text);
}

/** A rough company name from a page address (careers.acme.com → Acme), when nothing better is known. */
export function companyFromUrl(url: string): string {
  try {
    const parts = new URL(url).hostname.replace(/^www\./, "").split(".");
    const boards = /^(greenhouse|lever|workday|myworkdayjobs|smartrecruiters|ashbyhq|icims|taleo|jobvite|bamboohr|workable|indeed|linkedin|glassdoor|careers|jobs|apply|boards|recruiting)$/i;
    const name = parts.slice(0, -1).reverse().find((p) => !boards.test(p) && p.length > 1) ?? "";
    return name ? name[0].toUpperCase() + name.slice(1) : "";
  } catch {
    return "";
  }
}
