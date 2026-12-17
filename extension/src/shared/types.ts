// Shared types used by the background worker, content script, panel and settings page.

export type ControlMode = "watch" | "confirm" | "auto";

export interface Profile {
  fullName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  nationality: string;
  dateOfBirth: string;
  links: string; // LinkedIn, portfolio, etc. One per line.
  cvText: string; // Plain-text CV the user pasted or extracted from a PDF.
  tone: "formal" | "friendly";
  answerLength: "short" | "medium" | "long";
  extraNotes: string; // Anything else Hepi should know.
}

export interface SavedAnswer {
  id: string;
  question: string;
  answer: string;
  savedAt: number;
}

export interface Settings {
  apiKey: string;
  model: string;
  mode: ControlMode;
  disabledSites: string[]; // hostnames where Hepi stays hidden
  apiBaseUrl: string; // blank = default Anthropic API. Used for local testing.
  guideIntervalSec: number; // minimum seconds between Guide me updates
}

export type DocumentKind = "cv" | "resume" | "cover_letter" | "certificate" | "other";

export const DOCUMENT_KINDS: { id: DocumentKind; name: string }[] = [
  { id: "cv", name: "CV" },
  { id: "resume", name: "Resume" },
  { id: "cover_letter", name: "Cover letter" },
  { id: "certificate", name: "Certificate" },
  { id: "other", name: "Other" },
];

/** A file the user uploaded in settings. Hepi reads its text and can attach it to upload fields. */
export interface StoredDocument {
  id: string;
  name: string;
  kind: DocumentKind;
  mime: string;
  size: number;
  data: string; // base64 file bytes
  text: string; // extracted text, used as context
  addedAt: number;
}

export const DEFAULT_SETTINGS: Settings = {
  apiKey: "",
  model: "claude-opus-5-5",
  mode: "confirm",
  disabledSites: [],
  apiBaseUrl: "",
  guideIntervalSec: 30,
};

export const EMPTY_PROFILE: Profile = {
  fullName: "",
  email: "",
  phone: "",
  address: "",
  city: "",
  country: "",
  nationality: "",
  dateOfBirth: "",
  links: "",
  cvText: "",
  tone: "formal",
  answerLength: "medium",
  extraNotes: "",
};

// ---------- Page snapshot ----------

export type ElementKind =
  | "text"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "date"
  | "textarea"
  | "select"
  | "radio"
  | "checkbox"
  | "file"
  | "button"
  | "link"
  | "editable"
  | "other";

export interface SnapshotElement {
  id: string; // Hepi's own reference, e.g. "e12"
  kind: ElementKind;
  label: string;
  name?: string;
  placeholder?: string;
  required?: boolean;
  value?: string;
  checked?: boolean;
  options?: string[]; // for selects
  group?: string; // for radios
  maxLength?: number;
  disabled?: boolean;
  sensitive?: boolean; // password / card fields: value never sent, never filled
  submitLike?: boolean; // button of type=submit
  href?: string;
  frameUrl?: string; // set for elements inside an embedded frame
  hint?: string; // how to fill it, e.g. "searchable dropdown" or "date"
}

export type Blocker = "captcha" | "login" | "payment";

export interface PageSnapshot {
  url: string;
  title: string;
  headings: string[];
  text: string; // visible main text, trimmed
  elements: SnapshotElement[];
  errors: string[]; // visible validation messages
  blockers: Blocker[];
  viewport?: { width: number; height: number };
  frames?: { id: string; url: string; title: string }[]; // embedded frames merged into this snapshot
}

// ---------- Actions ----------

export type PageAction =
  | { type: "fill"; id: string; text: string }
  | { type: "select"; id: string; option: string }
  | { type: "check"; id: string; checked: boolean }
  | { type: "click"; id: string }
  | { type: "scroll"; direction: "up" | "down" }
  | { type: "attach"; id: string; name: string; mime: string; data: string }
  | { type: "highlight"; id: string; label: string }
  | { type: "clearHighlight" };

export interface ActionResult {
  ok: boolean;
  message: string;
  navigated?: boolean;
}

// ---------- Panel state (background -> panel) ----------

export type StepStatus = "done" | "working" | "waiting" | "failed" | "skipped";

export interface StepItem {
  id: string;
  label: string;
  detail: string;
  status: StepStatus;
  aiWritten?: boolean;
}

export interface FilledField {
  page: string;
  label: string;
  value: string;
  aiWritten: boolean;
}

export type NeedsYou =
  | { kind: "question"; id: string; question: string }
  | { kind: "approval"; id: string; title: string; detail: string; review?: FilledField[] }
  | { kind: "upload"; id: string; what: string }
  | { kind: "handover"; id: string; reason: string };

export interface ChatLine {
  from: "user" | "hepi";
  text: string;
}

export type TaskStatus = "idle" | "running" | "waiting" | "done" | "stopped" | "error";

export interface TaskView {
  status: TaskStatus;
  goal: string;
  pageCount: number;
  steps: StepItem[];
  needsYou: NeedsYou | null;
  chat: ChatLine[];
  thinking: string; // short "what I'm doing" line
  costUsd: number;
  error?: string;
}

export const IDLE_VIEW: TaskView = {
  status: "idle",
  goal: "",
  pageCount: 0,
  steps: [],
  needsYou: null,
  chat: [],
  thinking: "",
  costUsd: 0,
};

// ---------- Guide me ----------

export interface Suggestion {
  id: string;
  text: string;
  elementId?: string; // something on the page to point at
  goal?: string; // a task Hepi can do for the user
}

export interface GuideView {
  on: boolean;
  status: "idle" | "thinking" | "paused" | "error";
  summary: string;
  prediction: string;
  suggestions: Suggestion[];
  updatedAt: number;
  costUsd: number;
  error?: string;
}

export const GUIDE_OFF: GuideView = { on: false, status: "idle", summary: "", prediction: "", suggestions: [], updatedAt: 0, costUsd: 0 };

// ---------- Messages over the port ----------

// content -> background
export type ToBackground =
  | { type: "hello"; url: string }
  | { type: "start"; goal: string }
  | { type: "stop" }
  | { type: "reply"; needId: string; answer: string; remember?: boolean }
  | { type: "approve"; needId: string; approved: boolean }
  | { type: "continue"; needId: string }
  | { type: "setMode"; mode: ControlMode }
  | { type: "response"; requestId: string; payload: unknown }
  | { type: "keepalive" }
  | { type: "openSettings"; section?: string }
  | { type: "guide"; on: boolean }
  | { type: "pageChanged" }
  | { type: "showSuggestion"; elementId: string };

// background -> content
export type ToContent =
  | { type: "view"; view: TaskView; mode: ControlMode; hasApiKey: boolean; guide: GuideView }
  | { type: "request"; requestId: string; op: "snapshot" }
  | { type: "request"; requestId: string; op: "act"; action: PageAction }
  | { type: "togglePanel" };

export interface LogEntry {
  at: number;
  site: string;
  kind: "task" | "observe" | "action" | "ai" | "user" | "safety" | "error";
  text: string;
}
