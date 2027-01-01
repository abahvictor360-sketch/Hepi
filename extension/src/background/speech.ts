// Turning page audio into text, via the offscreen document.
import type { AudioSource, Settings } from "../shared/types";
import type { MicReply, MicRequest, TranscribeReply, TranscribeRequest } from "../offscreen/offscreen";

const OFFSCREEN_URL = "offscreen.html";
const IDLE_CLOSE_MS = 5 * 60_000; // keep the speech model loaded for a while, then free the memory
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let creating: Promise<void> | null = null;

async function ensureOffscreen() {
  clearTimeout(closeTimer);
  const contexts = await chrome.runtime.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType] });
  if (contexts?.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ["WORKERS" as chrome.offscreen.Reason, "BLOBS" as chrome.offscreen.Reason, "USER_MEDIA" as chrome.offscreen.Reason],
      justification: "Transcribe audio from the page, and the user's voice when they press the microphone, with a speech model that runs on this computer.",
    })
    .finally(() => (creating = null));
  await creating;
}

function scheduleClose() {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => void chrome.offscreen.closeDocument().catch(() => {}), IDLE_CLOSE_MS);
}

const listeners = new Map<string, (text: string) => void>();
let listening = false;
function listenForProgress() {
  if (listening) return;
  listening = true;
  chrome.runtime.onMessage.addListener((msg: { type?: string; jobId?: string; text?: string }) => {
    if (msg?.type === "speechProgress" && msg.jobId) listeners.get(msg.jobId)?.(String(msg.text ?? ""));
  });
}

function requestFor(s: Settings, jobId: string, source: AudioSource, maxSeconds: number): TranscribeRequest {
  return {
    target: "offscreen",
    type: "transcribe",
    jobId,
    source,
    engine: s.speechEngine,
    model: s.speechModel,
    language: s.speechLanguage,
    serverUrl: s.speechUrl,
    serverModel: s.speechServerModel,
    maxSeconds,
  };
}

export const DICTATION_MAX_SECONDS = 120;

/** Starts recording the microphone for dictation. */
export async function micStart(): Promise<MicReply> {
  await ensureOffscreen();
  const msg: MicRequest = { target: "offscreen", type: "micStart", maxSeconds: DICTATION_MAX_SECONDS };
  const reply = (await chrome.runtime.sendMessage(msg)) as MicReply | undefined;
  if (reply && !reply.ok && reply.needsPermission) {
    // The prompt only appears on a page the person can see.
    await chrome.tabs.create({ url: chrome.runtime.getURL("mic.html") });
  }
  return reply ?? { ok: false, error: "The speech engine didn't answer." };
}

/** Stops recording and turns what was said into text (or throws it away with cancel). */
export async function micStop(s: Settings, cancel: boolean, onProgress: (text: string) => void): Promise<TranscribeReply> {
  listenForProgress();
  const jobId = crypto.randomUUID();
  listeners.set(jobId, onProgress);
  try {
    const msg: MicRequest = { target: "offscreen", type: "micStop", cancel, req: requestFor(s, jobId, { kind: "url", url: "" }, DICTATION_MAX_SECONDS) };
    const reply = (await chrome.runtime.sendMessage(msg)) as TranscribeReply | undefined;
    return reply ?? { ok: false, error: "The speech engine didn't answer." };
  } finally {
    listeners.delete(jobId);
    scheduleClose();
  }
}

export async function transcribe(
  source: AudioSource,
  s: Settings,
  onProgress: (text: string) => void,
  maxSeconds = 600,
): Promise<TranscribeReply> {
  listenForProgress();
  await ensureOffscreen();
  const jobId = crypto.randomUUID();
  listeners.set(jobId, onProgress);
  try {
    const req: TranscribeRequest = {
      target: "offscreen",
      type: "transcribe",
      jobId,
      source,
      engine: s.speechEngine,
      model: s.speechModel,
      language: s.speechLanguage,
      serverUrl: s.speechUrl,
      serverModel: s.speechServerModel,
      maxSeconds,
    };
    const reply = (await chrome.runtime.sendMessage(req)) as TranscribeReply | undefined;
    return reply ?? { ok: false, error: "The speech engine didn't answer." };
  } finally {
    listeners.delete(jobId);
    scheduleClose();
  }
}
