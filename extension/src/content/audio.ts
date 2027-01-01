// Getting the sound out of an <audio> or <video> on the page, so Hepi can transcribe it.
// 1. Download the file the page uses (with the page's own access), or
// 2. hand the address to the extension to download, or
// 3. play it and record what it sounds like (for streams that can't be downloaded).
import { bytesToBase64, floatTo16, loudness, SPEECH_RATE } from "../shared/audio";
import type { AudioGrab } from "../shared/types";
import { findById, isCaptchaMedia, labelFor } from "./snapshot";

const MAX_BYTES = 40 * 1024 * 1024;

export async function grabAudio(
  id: string,
  maxSeconds: number,
  record: boolean,
  onProgress: (label: string) => void,
): Promise<AudioGrab> {
  const el = findById(id);
  if (!(el instanceof HTMLMediaElement)) return { ok: false, message: `Element ${id} is not an audio or video player.` };
  if (isCaptchaMedia(el)) {
    return { ok: false, message: "This audio belongs to a CAPTCHA. Hepi never solves CAPTCHAs: use hand_over so the user can do it." };
  }
  const src = el.currentSrc || el.src || el.querySelector("source")?.src || "";

  if (!record && src && !src.startsWith("blob:") && !src.startsWith("mediastream:")) {
    const bytes = await download(src);
    if (bytes) return { ok: true, message: "Downloaded the audio.", source: { kind: "bytes", data: bytesToBase64(bytes), mime: "" } };
    if (/^https?:/.test(src)) return { ok: true, message: "The extension will download the audio.", source: { kind: "url", url: src } };
  }
  if (!record && src.startsWith("blob:")) {
    const bytes = await download(src); // a whole file the page loaded (fails for live streams)
    if (bytes) return { ok: true, message: "Read the audio.", source: { kind: "bytes", data: bytesToBase64(bytes), mime: "" } };
  }
  return recordWhilePlaying(el, maxSeconds, onProgress);
}

async function download(src: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(src, { credentials: "include" });
    if (!res.ok) return null;
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > MAX_BYTES) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength > 0 && buf.byteLength <= MAX_BYTES ? buf : null;
  } catch {
    return null; // blocked by the site (CORS) or a stream
  }
}

type Capturable = HTMLMediaElement & { captureStream?: () => MediaStream };

async function recordWhilePlaying(el: Capturable, maxSeconds: number, onProgress: (label: string) => void): Promise<AudioGrab> {
  const label = labelFor(el) || "the audio";
  if (typeof el.captureStream !== "function") return { ok: false, message: "This browser can't record this player." };
  const wasTime = el.currentTime;
  const wasPaused = el.paused;
  let stream: MediaStream;
  try {
    stream = el.captureStream();
  } catch {
    return { ok: false, message: "The site doesn't allow recording this player." };
  }
  const ctx = new AudioContext({ sampleRate: SPEECH_RATE });
  const chunks: Float32Array[] = [];
  let processor: ScriptProcessorNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  const connect = () => {
    if (source || !stream.getAudioTracks().length) return;
    source = ctx.createMediaStreamSource(stream);
    processor = ctx.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    source.connect(processor);
    processor.connect(ctx.destination); // outputs silence; needed to keep it running
  };
  stream.addEventListener("addtrack", connect);

  const limit = Math.max(5, Math.min(maxSeconds, 600));
  try {
    if (el.ended || (el.duration && el.currentTime >= el.duration - 0.5)) el.currentTime = 0;
    else if (wasPaused) el.currentTime = 0;
    await el.play();
  } catch {
    await ctx.close();
    return { ok: false, message: `The browser wouldn't play "${label}". Press play on it once, then try again.` };
  }
  connect();
  const started = performance.now();
  await new Promise<void>((resolve) => {
    const tick = setInterval(() => {
      const secs = (performance.now() - started) / 1000;
      onProgress(`Listening… ${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, "0")}`);
      if (el.ended || el.paused || secs >= limit) {
        clearInterval(tick);
        resolve();
      }
    }, 250);
  });
  (processor as ScriptProcessorNode | null)?.disconnect();
  (source as unknown as MediaStreamAudioSourceNode | null)?.disconnect();
  await ctx.close();
  if (wasPaused) {
    el.pause();
    el.currentTime = wasTime;
  }

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) {
    all.set(c, pos);
    pos += c.length;
  }
  if (total < SPEECH_RATE / 2 || loudness(all) < 1e-4) {
    return { ok: false, message: `Couldn't hear anything from "${label}". The site may block recording, or the player is muted.` };
  }
  const pcm = floatTo16(all);
  return {
    ok: true,
    message: `Recorded ${Math.round(total / SPEECH_RATE)} seconds of "${label}".`,
    source: { kind: "pcm", data: bytesToBase64(new Uint8Array(pcm.buffer)), sampleRate: SPEECH_RATE },
  };
}
