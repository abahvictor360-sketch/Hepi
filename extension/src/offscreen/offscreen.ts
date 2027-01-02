// Hidden extension page that turns speech into text.
// Runs Whisper inside the browser (downloaded once, then works offline), or sends audio to a speech server the user chose.
import { isPrivateHost } from "../shared/net";
import { base64ToBytes, encodeWav, int16ToFloat, mixToMono, SPEECH_RATE, tidyTranscript } from "../shared/audio";
import type { AudioSource } from "../shared/types";

export interface TranscribeRequest {
  target: "offscreen";
  type: "transcribe";
  jobId: string;
  source: AudioSource;
  engine: "browser" | "server";
  model: string;
  language: string;
  serverUrl: string;
  serverModel: string;
  maxSeconds: number;
}

export type MicRequest =
  | { target: "offscreen"; type: "micStart"; maxSeconds: number }
  | { target: "offscreen"; type: "micStop"; cancel?: boolean; req: TranscribeRequest };

export type MicReply = { ok: true } | { ok: false; error: string; needsPermission?: boolean };

export type TranscribeReply = { ok: true; text: string; seconds: number } | { ok: false; error: string; retryByRecording?: boolean };

const progress = (jobId: string, text: string) => void chrome.runtime.sendMessage({ type: "speechProgress", jobId, text }).catch(() => {});

async function toSamples(src: AudioSource, maxSeconds: number): Promise<Float32Array> {
  let samples: Float32Array;
  if (src.kind === "pcm") {
    const bytes = base64ToBytes(src.data);
    samples = int16ToFloat(new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2)));
  } else {
    let buf: ArrayBuffer;
    if (src.kind === "url") {
      // Only ordinary web addresses, never the person's own network, and without their cookies: the
      // address comes from the page. Anything else is recorded while it plays instead.
      let u: URL;
      try {
        u = new URL(src.url);
      } catch {
        throw Object.assign(new Error("That audio address isn't valid."), { retry: true });
      }
      if (!/^https?:$/.test(u.protocol) || isPrivateHost(u.hostname)) throw Object.assign(new Error("Hepi records this audio instead of downloading it."), { retry: true });
      const res = await fetch(u.href, { credentials: "omit" });
      if (!res.ok) throw Object.assign(new Error(`The site refused to send the audio (${res.status}).`), { retry: true });
      buf = await res.arrayBuffer();
    } else {
      const b = base64ToBytes(src.data);
      buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    }
    // decodeAudioData converts to the context's rate (16 kHz), whatever the file's format.
    const ctx = new OfflineAudioContext(1, 1, SPEECH_RATE);
    let audio: AudioBuffer;
    try {
      audio = await ctx.decodeAudioData(buf);
    } catch {
      throw Object.assign(new Error("Couldn't read this audio format."), { retry: true });
    }
    samples = mixToMono(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)));
  }
  const max = Math.max(1, maxSeconds) * SPEECH_RATE;
  return samples.length > max ? samples.subarray(0, max) : samples;
}

// ---------- Whisper in the browser ----------

type Transcriber = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string } | { text: string }[]>;
const loaded = new Map<string, Promise<Transcriber>>();

async function whisper(model: string, jobId: string): Promise<Transcriber> {
  let p = loaded.get(model);
  if (!p) {
    p = (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      // Use the runtime files shipped inside Hepi, never code from the internet.
      const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean } };
      if (onnx.wasm) {
        onnx.wasm.wasmPaths = chrome.runtime.getURL("ort/");
        onnx.wasm.numThreads = 1;
      }
      env.useWasmCache = false;
      env.allowLocalModels = false;
      const files = new Map<string, number>();
      const device = "gpu" in navigator && (await (navigator as Navigator & { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null)) ? "webgpu" : "wasm";
      const t = await pipeline("automatic-speech-recognition", model, {
        device,
        dtype: device === "webgpu" ? "fp32" : "q8",
        progress_callback: (e: { status: string; file?: string; progress?: number }) => {
          if (e.status === "progress" && e.file) {
            files.set(e.file, e.progress ?? 0);
            const avg = [...files.values()].reduce((a, b) => a + b, 0) / files.size;
            progress(jobId, `Downloading the speech model (first time only)… ${Math.round(avg)}%`);
          }
        },
      });
      return t as unknown as Transcriber;
    })();
    loaded.set(model, p);
    p.catch(() => loaded.delete(model));
  }
  return p;
}

async function transcribeInBrowser(samples: Float32Array, req: TranscribeRequest): Promise<string> {
  progress(req.jobId, "Getting the speech model ready…");
  const t = await whisper(req.model, req.jobId);
  progress(req.jobId, `Transcribing ${Math.round(samples.length / SPEECH_RATE)} seconds of audio…`);
  const out = await t(samples, {
    chunk_length_s: 30,
    stride_length_s: 5,
    task: "transcribe",
    ...(req.language ? { language: req.language } : {}),
  });
  return Array.isArray(out) ? out.map((o) => o.text).join(" ") : out.text;
}

// ---------- Speech server (OpenAI-compatible /audio/transcriptions) ----------

async function transcribeOnServer(samples: Float32Array, req: TranscribeRequest): Promise<string> {
  progress(req.jobId, "Sending the audio to your speech server…");
  const form = new FormData();
  form.append("file", new Blob([encodeWav(samples) as BlobPart], { type: "audio/wav" }), "audio.wav");
  form.append("model", req.serverModel || "whisper-1");
  if (req.language) form.append("language", req.language);
  form.append("response_format", "json");
  const url = `${req.serverUrl.replace(/\/+$/, "")}/audio/transcriptions`;
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", body: form });
  } catch {
    throw new Error(`Couldn't reach your speech server at ${new URL(url).origin}. Is it running?`);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`Speech server error (${res.status}): ${text.slice(0, 200)}`);
  try {
    return String(JSON.parse(text).text ?? "");
  } catch {
    return text; // some servers answer with plain text
  }
}

chrome.runtime.onMessage.addListener((msg: TranscribeRequest, _sender, reply: (r: TranscribeReply) => void) => {
  if (msg?.target !== "offscreen" || msg.type !== "transcribe") return;
  (async () => {
    try {
      const samples = await toSamples(msg.source, msg.maxSeconds);
      const raw = msg.engine === "server" ? await transcribeOnServer(samples, msg) : await transcribeInBrowser(samples, msg);
      reply({ ok: true, text: tidyTranscript(raw), seconds: Math.round(samples.length / SPEECH_RATE) });
    } catch (e) {
      const err = e as Error & { retry?: boolean };
      let message = err.message || String(e);
      if (/fetch|network|Failed to fetch/i.test(message) && msg.engine === "browser") {
        message = "Couldn't download the speech model. Connect to the internet once; after that it works offline.";
      }
      reply({ ok: false, error: message, retryByRecording: err.retry });
    }
  })();
  return true; // reply later
});

// ---------- Dictation: recording the microphone ----------

let rec: { recorder: MediaRecorder; stream: MediaStream; chunks: Blob[]; timer: ReturnType<typeof setTimeout> } | null = null;

async function micStart(maxSeconds: number): Promise<MicReply> {
  if (rec) return { ok: true };
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    const name = (e as DOMException).name;
    if (name === "NotFoundError") return { ok: false, error: "No microphone was found." };
    return { ok: false, error: "Hepi needs permission to use the microphone.", needsPermission: true };
  }
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.start(250);
  // Stop by itself after the limit; the panel shows a countdown.
  const timer = setTimeout(() => void chrome.runtime.sendMessage({ type: "micLimit" }).catch(() => {}), maxSeconds * 1000);
  rec = { recorder, stream, chunks, timer };
  return { ok: true };
}

async function micStop(cancel: boolean, req: TranscribeRequest): Promise<TranscribeReply> {
  const r = rec;
  rec = null;
  if (!r) return { ok: false, error: "Hepi wasn't listening." };
  clearTimeout(r.timer);
  // The recorder stops by itself if the microphone goes away (unplugged, permission taken back);
  // stop() on a stopped recorder never fires onstop, so don't wait for it then.
  if (r.recorder.state !== "inactive") {
    await new Promise<void>((resolve) => {
      r.recorder.onstop = () => resolve();
      r.recorder.stop();
    });
  }
  r.stream.getTracks().forEach((t) => t.stop());
  if (cancel) return { ok: true, text: "", seconds: 0 };
  const blob = new Blob(r.chunks, { type: r.recorder.mimeType || "audio/webm" });
  if (blob.size < 1000) return { ok: true, text: "", seconds: 0 };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const samples = await toSamples({ kind: "bytes", data: btoa(bin), mime: blob.type }, req.maxSeconds);
  const raw = req.engine === "server" ? await transcribeOnServer(samples, req) : await transcribeInBrowser(samples, req);
  return { ok: true, text: tidyTranscript(raw), seconds: Math.round(samples.length / SPEECH_RATE) };
}

chrome.runtime.onMessage.addListener((msg: MicRequest, _sender, reply: (r: MicReply | TranscribeReply) => void) => {
  if (msg?.target !== "offscreen" || (msg.type !== "micStart" && msg.type !== "micStop")) return;
  (msg.type === "micStart" ? micStart(msg.maxSeconds) : micStop(Boolean(msg.cancel), msg.req))
    .then(reply)
    .catch((e: Error) => reply({ ok: false, error: e.message || String(e) }));
  return true;
});
