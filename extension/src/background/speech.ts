// Turning page audio into text, via the offscreen document.
import type { AudioSource, Settings } from "../shared/types";
import type { TranscribeReply, TranscribeRequest } from "../offscreen/offscreen";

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
      reasons: ["WORKERS" as chrome.offscreen.Reason, "BLOBS" as chrome.offscreen.Reason],
      justification: "Transcribe audio from the page with a speech model that runs on this computer.",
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
