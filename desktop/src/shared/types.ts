// Types shared by the main process (brain) and the panel (renderer).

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
  links: string;
  cvText: string;
  tone: "formal" | "friendly";
  answerLength: "short" | "medium" | "long";
  extraNotes: string;
}

export const EMPTY_PROFILE: Profile = {
  fullName: "", email: "", phone: "", address: "", city: "", country: "", nationality: "", dateOfBirth: "",
  links: "", cvText: "", tone: "formal", answerLength: "medium", extraNotes: "",
};

export interface SavedAnswer {
  id: string;
  question: string;
  answer: string;
  savedAt: number;
}

/** Settings as the panel sees them. The API key itself never goes to the panel. */
export interface PublicSettings {
  hasApiKey: boolean;
  keyStoredSecurely: boolean;
  model: string;
  mode: ControlMode;
  guideIntervalSec: number;
  /** Hepi asks before one task spends more than this (US dollars; 0 = no limit). */
  taskBudgetUsd: number;
}

export type StepStatus = "working" | "done" | "failed" | "skipped" | "waiting";
export interface Step {
  id: number;
  title: string;
  detail?: string;
  status: StepStatus;
}

export type Need =
  | { kind: "question"; id: string; question: string }
  | {
      kind: "approval";
      id: string;
      title: string;
      detail: string;
      /** Screenshot to show, and the point Hepi will act on (fractions of the screen, 0..1). */
      shot?: string;
      point?: [number, number];
      canApproveAll: boolean;
    };

export interface ChatLine {
  from: "user" | "hepi";
  text: string;
}

export interface TaskView {
  status: "idle" | "running" | "waiting" | "done" | "stopped" | "error";
  goal: string;
  steps: Step[];
  chat: ChatLine[];
  need?: Need;
  thinking?: string;
  summary?: string;
  error?: string;
  costUsd: number;
}

export const IDLE_VIEW: TaskView = { status: "idle", goal: "", steps: [], chat: [], costUsd: 0 };

export interface GuideView {
  on: boolean;
  status: "idle" | "thinking" | "paused" | "error";
  summary: string;
  prediction: string;
  suggestions: { id: string; text: string; goal?: string }[];
  updatedAt: number;
  costUsd: number;
  error?: string;
}

export const GUIDE_OFF: GuideView = { on: false, status: "idle", summary: "", prediction: "", suggestions: [], updatedAt: 0, costUsd: 0 };

export interface AppState {
  view: TaskView;
  guide: GuideView;
  settings: PublicSettings;
  /** Empty when Hepi can control this computer; otherwise why not (e.g. a missing helper). */
  controlNote: string;
  platform: string;
  /** A browser on this computer doesn't have Hepi yet; offer to set it up (name of the browser, or ""). */
  browserOffer: string;
}

/** A browser on this computer and whether Hepi is in it. */
export interface BrowserEntry {
  id: string;
  name: string;
  added: boolean;
  route: "store" | "folder";
}

export interface BrowserSetupResult {
  ok: boolean;
  message: string;
  /** For the folder route: where the extension was put, to choose in "Load unpacked". */
  folder?: string;
}

/** Messages from the panel to the brain. */
export type ToMain =
  | { type: "start"; goal: string }
  | { type: "stop" }
  | { type: "reset" }
  | { type: "reply"; id: string; answer?: string; approved?: boolean; approveAll?: boolean; remember?: boolean }
  | { type: "setMode"; mode: ControlMode }
  | { type: "guide"; on: boolean }
  | { type: "expand"; open: boolean }
  | { type: "moveBy"; dx: number; dy: number }
  | { type: "snap" };
