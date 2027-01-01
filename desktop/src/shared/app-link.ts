// Keep in step with extension/src/shared/app-link.ts (a test checks they match).
// The link between Hepi in the browser and the Hepi desktop app (Chrome "native messaging").
// Shared names, so both sides agree.

/** The name the desktop app registers with the browser. */
export const NATIVE_HOST = "com.hepi.app";

/** The extension's fixed ID when loaded from the folder (from "key" in the manifest). Store IDs are added by the app. */
export const UNPACKED_EXTENSION_ID = "ghdeemeldnmfkepbhdpcofpcmpdignee";

/** Messages from the extension to the app. */
export type ToApp =
  | { type: "hello"; version: string }
  | { type: "launch" }
  | { type: "deviceTask"; id: string; goal: string }
  | { type: "stopTask"; id: string }
  | { type: "getSetup" };

/** Messages from the app to the extension. */
export type FromApp =
  | { type: "hello"; app: true; version: string; features: string[] }
  | { type: "appClosed" }
  | { type: "taskUpdate"; id: string; status: "running" | "waiting" | "done" | "stopped" | "error"; text: string }
  | { type: "setup"; ok: boolean; profile?: Record<string, string>; claudeKey?: string; message?: string }
  | { type: "error"; message: string };
