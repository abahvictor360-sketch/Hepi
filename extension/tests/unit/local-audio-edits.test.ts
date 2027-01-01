import { beforeEach, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import {
  baseUrl,
  fromLocalReply,
  rescueToolCalls,
  toOllamaBody,
  toOpenAIBody,
  toPlainMessages,
  isReady,
} from "../../src/background/providers";
import { TOOLS, rulesText } from "../../src/background/ai";
import { applyEditsToElement, performAction } from "../../src/content/actions";
import { isCaptchaMedia, readText, takeSnapshot } from "../../src/content/snapshot";
import { applyEdits, cleanEdits, locate } from "../../src/shared/edits";
import { base64ToBytes, bytesToBase64, encodeWav, floatTo16, int16ToFloat, loudness, mixToMono, resample, tidyTranscript } from "../../src/shared/audio";
import { checkAction } from "../../src/shared/safety";
import { DEFAULT_SETTINGS, type SnapshotElement } from "../../src/shared/types";

type Msg = Anthropic.Beta.BetaMessageParam;

const history: Msg[] = [
  { role: "user", content: [{ type: "text", text: "<profile>x</profile>\n<page>\nOLD PAGE\n</page>\n\nMy request: fill it" }] },
  {
    role: "assistant",
    content: [
      { type: "thinking", thinking: "hmm", signature: "sig" },
      { type: "text", text: "Filling." },
      { type: "tool_use", id: "t1", name: "fill_field", input: { element_id: "e1", text: "Ada", ai_written: false } },
    ],
  },
  {
    role: "user",
    content: [
      { type: "tool_result", tool_use_id: "t1", content: "Filled" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "IMG" } },
      { type: "text", text: "<page>\nNEW PAGE\n</page>" },
    ],
  },
];

describe("local model translation", () => {
  it("turns Claude history into plain messages, dropping thinking and old pages", () => {
    const m = toPlainMessages("SYS", history, { vision: false, trimPages: true });
    expect(m.map((x) => x.role)).toEqual(["system", "user", "assistant", "tool", "user"]);
    expect(m[1].text).not.toContain("OLD PAGE");
    expect(m[1].text).toContain("older view of the page was removed");
    expect(m[4].text).toContain("NEW PAGE");
    expect(m[2].toolCalls).toEqual([{ id: "t1", name: "fill_field", args: { element_id: "e1", text: "Ada", ai_written: false } }]);
    expect(m[2].text).toBe("Filling.");
    expect(m[3]).toMatchObject({ role: "tool", text: "Filled", toolCallId: "t1", toolName: "fill_field" });
    expect(m[4].images).toEqual([]); // no vision
    expect(toPlainMessages("SYS", history, { vision: true, trimPages: false })[4].images).toEqual(["IMG"]);
  });

  it("builds Ollama and OpenAI request bodies", () => {
    const m = toPlainMessages("SYS", history, { vision: true, trimPages: true });
    const o = toOllamaBody("qwen3:8b", m, TOOLS.slice(0, 1));
    expect(o).toMatchObject({ model: "qwen3:8b", stream: false, options: { num_ctx: 16384 } });
    expect(o.messages[2].tool_calls![0]).toEqual({ function: { name: "fill_field", arguments: { element_id: "e1", text: "Ada", ai_written: false } } });
    expect(o.messages[4].images).toEqual(["IMG"]);
    expect(o.tools![0].function.name).toBe("fill_field");

    const a = toOpenAIBody("local", m, TOOLS.slice(0, 1), 1000, { type: "object" }) as any;
    expect(a.messages[2].tool_calls[0]).toEqual({ id: "t1", type: "function", function: { name: "fill_field", arguments: JSON.stringify({ element_id: "e1", text: "Ada", ai_written: false }) } });
    expect(a.messages[3]).toEqual({ role: "tool", tool_call_id: "t1", content: "Filled" });
    expect(a.messages[4].content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,IMG" } });
    expect(a.response_format.type).toBe("json_schema");
  });

  it("reads replies, including tool calls written as text by small models", () => {
    const names = new Set(["fill_field", "finish"]);
    const blocks = fromLocalReply("<think>private</think>Sure.", [{ name: "finish", args: '{"summary":"ok"}' }], names);
    expect(blocks[0]).toEqual({ type: "text", text: "Sure." });
    expect(blocks[1]).toMatchObject({ type: "tool_use", name: "finish", input: { summary: "ok" } });

    const r = rescueToolCalls('I will do it.\n<tool_call>{"name":"fill_field","arguments":{"element_id":"e2","text":"x"}}</tool_call>', names);
    expect(r.calls).toEqual([{ name: "fill_field", args: { element_id: "e2", text: "x" } }]);
    expect(r.rest).toBe("I will do it.");
    expect(rescueToolCalls('```json\n{"name":"nope","arguments":{}}\n```', names).calls).toEqual([]);
    const bare = fromLocalReply('{"name":"finish","arguments":{"summary":"done"}}', [], names);
    expect(bare).toHaveLength(1);
    expect(bare[0]).toMatchObject({ type: "tool_use", name: "finish" });
  });

  it("normalises addresses and readiness", () => {
    expect(baseUrl("ollama", "http://localhost:11434/v1/")).toBe("http://localhost:11434");
    expect(baseUrl("openai", "http://localhost:1234/v1/")).toBe("http://localhost:1234/v1");
    expect(isReady(DEFAULT_SETTINGS)).toBe(false);
    expect(isReady({ ...DEFAULT_SETTINGS, provider: "local", localModel: "qwen3" })).toBe(true);
    expect(isReady({ ...DEFAULT_SETTINGS, apiKey: "k" })).toBe(true);
  });
});

describe("my rules", () => {
  it("includes general and per-site rules", () => {
    const t = rulesText("Write in British English.", { "jobs.example.com": "Use my work email." }, "https://www.jobs.example.com/apply");
    expect(t).toContain("British English");
    expect(t).toContain("On www.jobs.example.com:\nUse my work email.");
    expect(rulesText("", {}, "https://a.com")).toBe("");
    expect(rulesText("", { "b.com": "x" }, "https://a.com")).toBe("");
  });
});

describe("text corrections", () => {
  it("finds exact, unique passages, tolerating spacing", () => {
    expect(locate("I has went home", "has went")).toEqual({ start: 2, end: 10 });
    expect("error" in locate("the cat and the dog", "the")).toBe(true);
    expect("error" in locate("abc", "xyz")).toBe(true);
    expect(locate("line one\nline  two", "one line two")).toEqual({ start: 5, end: 18 });
  });
  it("applies edits in order and reports failures", () => {
    expect(applyEdits("I has went to teh shop", [{ find: "has went", replace: "went" }, { find: "teh", replace: "the" }])).toEqual({ text: "I went to the shop" });
    const bad = applyEdits("a b", [{ find: "a", replace: "A" }, { find: "zzz", replace: "" }]);
    expect("error" in bad && bad.error).toMatch(/^Edit 2:/);
    expect(cleanEdits([{ find: "x", replace: "x" }, { find: "", replace: "y" }, { find: "a", replace: "b", reason: "typo" }])).toEqual([{ find: "a", replace: "b", reason: "typo" }]);
  });
  it("corrects a textarea and keeps the rest", () => {
    document.body.innerHTML = `<label for="t">Cover letter</label><textarea id="t">Dear sir, I has went to school. Regards</textarea>`;
    const el = document.getElementById("t") as HTMLTextAreaElement;
    const r = applyEditsToElement(el, [{ find: "I has went", replace: "I went" }, { find: "Dear sir", replace: "Dear Sir" }]);
    expect(r.ok).toBe(true);
    expect(el.value).toBe("Dear Sir, I went to school. Regards");
  });
  it("corrects rich text without losing formatting", () => {
    document.body.innerHTML = `<div contenteditable="true" aria-label="Message"><p>Helo <b>wrold</b>, how are you</p><p>Thnaks</p></div>`;
    const el = document.querySelector("[contenteditable]") as HTMLElement;
    const r = applyEditsToElement(el, [{ find: "Helo", replace: "Hello" }, { find: "wrold", replace: "world" }, { find: "Thnaks", replace: "Thanks" }]);
    expect(r.ok).toBe(true);
    expect(el.innerHTML).toBe("<p>Hello <b>world</b>, how are you</p><p>Thanks</p>");
  });
  it("reads full text exactly, but never passwords", () => {
    const long = "word ".repeat(600);
    document.body.innerHTML = `<textarea id="t">${long}</textarea><input type="password" id="p" value="secret" />`;
    const snap = takeSnapshot();
    const t = snap.elements.find((e) => e.kind === "textarea")!;
    expect(t.value!.length).toBeLessThan(long.length);
    expect(readText(t.id).text).toBe(long);
    const p = snap.elements.find((e) => e.sensitive)!;
    expect(readText(p.id).ok).toBe(false);
  });
});

describe("keys", () => {
  it("submits a form on Enter and moves focus on Tab", async () => {
    document.body.innerHTML = `<form id="f"><input id="q" aria-label="Search" /><input id="n" aria-label="Next box" /><button>Search</button></form>`;
    let submitted = 0;
    document.getElementById("f")!.addEventListener("submit", (e) => {
      e.preventDefault();
      submitted++;
    });
    const snap = takeSnapshot();
    const q = snap.elements.find((e) => e.label === "Search" && e.kind === "text")!;
    expect(q.enterSubmits).toBeUndefined(); // "Search" isn't an important action
    await performAction({ type: "key", id: q.id, key: "Enter" });
    expect(submitted).toBe(1);
    await performAction({ type: "key", id: q.id, key: "Tab" });
    expect(document.activeElement?.id).toBe("n");
  });
  it("marks fields where Enter would send an application", () => {
    document.body.innerHTML = `<form><input aria-label="Name" /><button type="submit">Submit application</button></form>`;
    const name = takeSnapshot().elements.find((e) => e.label === "Name")!;
    expect(name.enterSubmits).toBe(true);
    expect(checkAction({ type: "key", id: name.id, key: "Enter" }, name, "auto", "a.com")).toMatchObject({ decision: "confirm", important: true });
    expect(checkAction({ type: "key", id: name.id, key: "Tab" }, name, "auto", "a.com").decision).toBe("allow");
  });
});

describe("safety for new actions", () => {
  const box: SnapshotElement = { id: "e1", kind: "textarea", label: "Message" };
  it("asks before correcting in Confirm mode, allows in Auto, blocks in Watch", () => {
    const edit = { type: "edit" as const, id: "e1", edits: [{ find: "a", replace: "b" }] };
    expect(checkAction(edit, box, "confirm", "a.com").decision).toBe("confirm");
    expect(checkAction(edit, box, "auto", "a.com").decision).toBe("allow");
    expect(checkAction(edit, box, "watch", "a.com").decision).toBe("block");
    expect(checkAction(edit, { ...box, kind: "button" }, "auto", "a.com").decision).toBe("block");
    expect(checkAction(edit, { ...box, sensitive: true }, "auto", "a.com").decision).toBe("block");
  });
  it("checks web addresses", () => {
    expect(checkAction({ type: "navigate", url: "https://a.com/next" }, undefined, "auto", "a.com").decision).toBe("allow");
    expect(checkAction({ type: "navigate", url: "https://b.com/" }, undefined, "auto", "a.com").decision).toBe("confirm");
    expect(checkAction({ type: "navigate", url: "javascript:alert(1)" }, undefined, "auto", "a.com").decision).toBe("block");
    expect(checkAction({ type: "navigate", url: "file:///etc/passwd" }, undefined, "auto", "a.com").decision).toBe("block");
    expect(checkAction({ type: "back" }, undefined, "watch", "a.com").decision).toBe("block");
  });
});

describe("media", () => {
  beforeEach(() => (document.body.innerHTML = ""));
  it("lists audio and video, including hidden players with a source", () => {
    document.body.innerHTML = `<figure><audio src="/talk.mp3" hidden></audio><figcaption>Interview question 1</figcaption></figure><video src="/v.mp4" aria-label="Lesson"></video><audio></audio>`;
    const media = takeSnapshot().elements.filter((e) => e.kind === "media");
    expect(media).toHaveLength(2);
    expect(media[0]).toMatchObject({ label: "Interview question 1", media: { tag: "audio" } });
    expect(media[0].media!.src).toContain("/talk.mp3");
    expect(media[1]).toMatchObject({ label: "Lesson", media: { tag: "video" } });
  });
  it("flags CAPTCHA audio", () => {
    document.body.innerHTML = `<div class="rc-audiochallenge"><audio id="a" src="/payload.mp3"></audio></div>
      <div><p>Type the words you hear</p><audio id="b" src="/x.mp3"></audio></div>
      <section><p>Listen to the interview and answer.</p><audio id="c" src="/talk.mp3"></audio></section>`;
    // "rc-audiochallenge" alone isn't a captcha word; the surrounding hint and explicit class names are what count.
    expect(isCaptchaMedia(document.getElementById("b")!)).toBe(true);
    expect(isCaptchaMedia(document.getElementById("c")!)).toBe(false);
    document.body.innerHTML = `<div id="recaptcha-audio"><audio id="d" src="/a.mp3"></audio></div>`;
    expect(isCaptchaMedia(document.getElementById("d")!)).toBe(true);
    const el = takeSnapshot().elements.find((e) => e.kind === "media")!;
    expect(el.media!.captcha).toBe(true);
  });
});

describe("audio helpers", () => {
  it("converts samples and bytes both ways", () => {
    const f = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const back = int16ToFloat(floatTo16(f));
    back.forEach((v, i) => expect(v).toBeCloseTo(f[i], 3));
    const bytes = new Uint8Array(70000).map((_, i) => i % 256);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });
  it("mixes, resamples and measures loudness", () => {
    expect(Array.from(mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])]))).toEqual([0.5, 0.5]);
    expect(resample(new Float32Array(48000), 48000).length).toBe(16000);
    expect(loudness(new Float32Array(100))).toBe(0);
    expect(loudness(new Float32Array([1, -1]))).toBe(1);
  });
  it("writes a valid 16 kHz mono WAV", () => {
    const wav = encodeWav(new Float32Array(16000));
    const v = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint32(40, true)).toBe(32000);
    expect(wav.length).toBe(44 + 32000);
  });
  it("tidies transcripts", () => {
    expect(tidyTranscript(" [BLANK_AUDIO]  Hello   world \n  again ")).toBe("Hello world\nagain");
  });
});
