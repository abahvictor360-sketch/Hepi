// Model providers. Hepi speaks the Claude message format internally; a local model (Ollama, LM Studio,
// llama.cpp, Jan, vLLM…) is reached through a translator, so the agent loop works the same with either.
import Anthropic from "@anthropic-ai/sdk";
import { cloudService, modelFor, shortName, type CloudService } from "../shared/catalog";
import type { Settings } from "../shared/types";
import { costOf, makeClient, supportsFallbacks } from "./ai";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type Tool = Anthropic.Beta.BetaTool;

/** What the agent and Guide me get back, whichever model answered. */
export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "thinking" | "redacted_thinking"; [k: string]: unknown };

export interface ChatRequest {
  system: string;
  messages: MessageParam[];
  tools?: Tool[];
  maxTokens: number;
  effort: "low" | "medium";
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface ChatResponse {
  content: Block[];
  stopReason: string | null;
  costUsd: number;
}

export interface ModelClient {
  readonly local: boolean;
  /** Can the model read screenshots? */
  readonly vision: boolean;
  readonly label: string;
  create(req: ChatRequest): Promise<ChatResponse>;
}

export class LocalModelError extends Error {}

/** Is Hepi set up enough to run a task? */
export function isReady(s: Settings): boolean {
  if (s.provider === "local") return Boolean(s.localUrl.trim() && s.localModel.trim());
  if (s.provider === "cloud") {
    const svc = cloudService(s.cloudService);
    return Boolean(modelFor(svc.id, s.cloudModel) && (svc.id === "custom" ? s.cloudUrl.trim() : s.cloudKeys?.[svc.id]?.trim()));
  }
  return Boolean(s.apiKey);
}

export function makeModelClient(s: Settings): ModelClient {
  if (s.provider === "local") {
    if (!s.localModel.trim()) throw new LocalModelError("Choose a local model in Hepi settings first (AI model → Local model).");
    return new LocalClient(s);
  }
  if (s.provider === "cloud") {
    const svc = cloudService(s.cloudService);
    if (svc.id === "custom" && !s.cloudUrl.trim()) throw new LocalModelError("Enter the address of your AI service in Hepi settings.");
    if (svc.id !== "custom" && !s.cloudKeys?.[svc.id]?.trim()) throw new LocalModelError(`Add your ${shortName(svc)} key in Hepi settings.`);
    // Only the key is needed: each service comes with its address and a suggested model.
    const model = modelFor(svc.id, s.cloudModel);
    if (!model) throw new LocalModelError(`Choose a ${shortName(svc)} model in Hepi settings.`);
    return new CloudClient({ ...s, cloudModel: model }, svc);
  }
  if (!s.apiKey) throw new LocalModelError("Add your Claude API key in Hepi settings, or choose a free local model there.");
  return new ClaudeClient(s);
}

// ---------- Claude ----------

class ClaudeClient implements ModelClient {
  readonly local = false;
  readonly vision = true;
  readonly label: string;
  private client: Anthropic;
  constructor(private s: Settings) {
    this.client = makeClient(s);
    this.label = s.model;
  }
  async create(req: ChatRequest): Promise<ChatResponse> {
    const model = this.s.model;
    const res = await this.client.beta.messages.create(
      {
        model,
        max_tokens: req.maxTokens,
        system: req.system,
        ...(req.tools ? { tools: req.tools } : {}),
        messages: req.messages,
        ...(req.tools ? { cache_control: { type: "ephemeral" as const } } : {}),
        output_config: {
          effort: req.effort,
          ...(req.jsonSchema ? { format: { type: "json_schema" as const, schema: req.jsonSchema } } : {}),
        },
        ...(supportsFallbacks(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      },
      { signal: req.signal },
    );
    return { content: res.content as unknown as Block[], stopReason: res.stop_reason, costUsd: costOf(model, res.usage) };
  }
}

// ---------- Local models ----------

/** A provider-neutral chat message, the common ground of the Ollama and OpenAI formats. */
export interface PlainMessage {
  role: "system" | "user" | "assistant" | "tool";
  text: string;
  images: string[]; // base64 JPEG/PNG
  toolCalls?: { id: string; name: string; args: Record<string, unknown> }[];
  toolCallId?: string;
  toolName?: string;
}

const OLD_PAGE = "(An older view of the page was removed to save space. Use the latest one.)";

/** Claude-format history → plain messages. Older page snapshots are dropped: local models have small context windows. */
export function toPlainMessages(system: string, messages: MessageParam[], opts: { vision: boolean; trimPages: boolean }): PlainMessage[] {
  const out: PlainMessage[] = [{ role: "system", text: system, images: [] }];
  const names = new Map<string, string>(); // tool_use id → tool name
  for (const m of messages) {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content } as const] : (m.content ?? []);
    if (m.role === "assistant") {
      const text: string[] = [];
      const calls: NonNullable<PlainMessage["toolCalls"]> = [];
      for (const b of blocks) {
        if (b.type === "text") text.push(b.text);
        else if (b.type === "tool_use") {
          names.set(b.id, b.name);
          calls.push({ id: b.id, name: b.name, args: (b.input ?? {}) as Record<string, unknown> });
        }
        // thinking blocks are Claude-only; skip
      }
      out.push({ role: "assistant", text: text.join("\n"), images: [], ...(calls.length ? { toolCalls: calls } : {}) });
      continue;
    }
    // user turn: tool results become "tool" messages, the rest one user message
    const text: string[] = [];
    const images: string[] = [];
    for (const b of blocks) {
      if (b.type === "tool_result") {
        const c = b.content;
        const t = typeof c === "string" ? c : (c ?? []).map((x) => (x.type === "text" ? x.text : "")).join("\n");
        out.push({ role: "tool", text: (b.is_error ? "Error: " : "") + t, images: [], toolCallId: b.tool_use_id, toolName: names.get(b.tool_use_id) });
      } else if (b.type === "text") text.push(b.text);
      else if (b.type === "image" && opts.vision && b.source.type === "base64") images.push(b.source.data);
    }
    if (text.length || images.length) out.push({ role: "user", text: text.join("\n"), images });
  }
  if (opts.trimPages) {
    const withPage = out.map((m, i) => (m.text.includes("<page>") ? i : -1)).filter((i) => i >= 0);
    for (const i of withPage.slice(0, -1)) out[i].text = out[i].text.replace(/<page>[\s\S]*?<\/page>/g, `<page>${OLD_PAGE}</page>`);
    // Only the latest screenshot is useful to a small model.
    const withImg = out.map((m, i) => (m.images.length ? i : -1)).filter((i) => i >= 0);
    for (const i of withImg.slice(0, -1)) out[i].images = [];
  }
  return out;
}

export function toOllamaBody(model: string, msgs: PlainMessage[], tools: Tool[] | undefined, schema?: Record<string, unknown>) {
  return {
    model,
    stream: false,
    messages: msgs.map((m) => ({
      role: m.role,
      content: m.text,
      ...(m.images.length ? { images: m.images } : {}),
      ...(m.toolCalls ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.args } })) } : {}),
      ...(m.toolName ? { tool_name: m.toolName } : {}),
    })),
    ...(tools?.length ? { tools: tools.map(toFunction) } : {}),
    ...(schema ? { format: schema } : {}),
    // Ollama's default context is small; Hepi's page snapshots need room.
    options: { num_ctx: 16384, temperature: 0.2 },
  };
}

export interface OpenAIOptions {
  /** How to ask for a JSON reply: a strict schema (default), a loose schema, or plain JSON mode. */
  json?: "strict" | "schema" | "object";
  /** OpenAI's newer models want max_completion_tokens and the default temperature. */
  openaiStyle?: boolean;
}

export function toOpenAIBody(
  model: string,
  msgs: PlainMessage[],
  tools: Tool[] | undefined,
  maxTokens: number,
  schema?: Record<string, unknown>,
  opts: OpenAIOptions = {},
) {
  const json = opts.json ?? "strict";
  if (schema && json === "object") {
    // JSON mode has no schema, so describe it in the instructions.
    msgs = msgs.map((m, i) => (i === 0 && m.role === "system" ? { ...m, text: `${m.text}\n\nReply with only a JSON object that matches this JSON schema:\n${JSON.stringify(schema)}` } : m));
  }
  return {
    model,
    ...(opts.openaiStyle ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens, temperature: 0.2 }),
    messages: msgs.map((m) => {
      if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.text };
      if (m.role === "assistant")
        return {
          role: "assistant",
          content: m.text || null,
          ...(m.toolCalls
            ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
            : {}),
        };
      if (m.images.length)
        return {
          role: m.role,
          content: [
            { type: "text", text: m.text },
            ...m.images.map((d) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${d}` } })),
          ],
        };
      return { role: m.role, content: m.text };
    }),
    ...(tools?.length ? { tools: tools.map(toFunction) } : {}),
    ...(schema
      ? {
          response_format:
            json === "object" ? { type: "json_object" } : { type: "json_schema", json_schema: { name: "reply", schema, strict: json === "strict" } },
        }
      : {}),
  };
}

function toFunction(t: Tool) {
  return { type: "function", function: { name: t.name, description: t.description ?? "", parameters: t.input_schema } };
}

let callSeq = 0;
const newId = () => `call_${Date.now().toString(36)}_${++callSeq}`;

function parseArgs(a: unknown): Record<string, unknown> {
  if (a && typeof a === "object") return a as Record<string, unknown>;
  if (typeof a === "string") {
    try {
      const v = JSON.parse(a);
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Smaller models sometimes write a tool call as text instead of using the tool interface,
 * e.g. {"name": "fill_field", "arguments": {...}} or <tool_call>{...}</tool_call>. Recover those.
 */
export function rescueToolCalls(text: string, toolNames: Set<string>): { calls: { name: string; args: Record<string, unknown> }[]; rest: string } {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let rest = text;
  const candidates: string[] = [];
  for (const m of text.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g)) candidates.push(m[0]);
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) candidates.push(m[0]);
  if (!candidates.length && /^\s*[[{][\s\S]*[\]}]\s*$/.test(text)) candidates.push(text);
  for (const c of candidates) {
    const body = c.replace(/^<tool_call>|<\/tool_call>$/g, "").replace(/^```(?:json)?|```$/g, "").trim();
    let v: unknown;
    try {
      v = JSON.parse(body);
    } catch {
      continue;
    }
    const list = Array.isArray(v) ? v : [v];
    let found = false;
    for (const item of list) {
      const o = item as { name?: unknown; arguments?: unknown; parameters?: unknown; function?: { name?: unknown; arguments?: unknown } };
      const name = typeof o?.name === "string" ? o.name : typeof o?.function?.name === "string" ? o.function.name : "";
      if (!toolNames.has(name)) continue;
      calls.push({ name, args: parseArgs(o.arguments ?? o.parameters ?? o.function?.arguments) });
      found = true;
    }
    if (found) rest = rest.replace(c, "").trim();
  }
  return { calls, rest };
}

/** Local model reply (either format) → Claude-style blocks. */
export function fromLocalReply(text: string, toolCalls: { name: string; args: unknown; id?: string }[], toolNames: Set<string>): Block[] {
  const blocks: Block[] = [];
  let calls = toolCalls.map((c) => ({ id: c.id || newId(), name: c.name, input: parseArgs(c.args) }));
  let rest = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!calls.length && toolNames.size) {
    const r = rescueToolCalls(rest, toolNames);
    calls = r.calls.map((c) => ({ id: newId(), name: c.name, input: c.args }));
    rest = r.rest;
  }
  if (rest) blocks.push({ type: "text", text: rest });
  for (const c of calls) blocks.push({ type: "tool_use", ...c });
  return blocks;
}

export function baseUrl(kind: Settings["localKind"], url: string): string {
  let u = url.trim().replace(/\/+$/, "");
  if (kind === "ollama") u = u.replace(/\/(v1|api)$/, "");
  return u;
}

class LocalClient implements ModelClient {
  readonly local = true;
  readonly vision: boolean;
  readonly label: string;
  constructor(private s: Settings) {
    this.vision = s.localVision;
    this.label = `${s.localModel} (local)`;
  }

  async create(req: ChatRequest): Promise<ChatResponse> {
    const s = this.s;
    const msgs = toPlainMessages(req.system, req.messages, { vision: this.vision, trimPages: true });
    const names = new Set((req.tools ?? []).map((t) => t.name));
    const base = baseUrl(s.localKind, s.localUrl);
    const ollama = s.localKind === "ollama";
    const url = ollama ? `${base}/api/chat` : `${base}/chat/completions`;
    const body = ollama ? toOllamaBody(s.localModel, msgs, req.tools, req.jsonSchema) : toOpenAIBody(s.localModel, msgs, req.tools, req.maxTokens, req.jsonSchema);
    const data = (await localFetch(s, url, { method: "POST", body: JSON.stringify(body), signal: req.signal })) as Record<string, any>;
    if (ollama) {
      const m = data.message ?? {};
      const calls = (m.tool_calls ?? []).map((c: any) => ({ name: c.function?.name ?? "", args: c.function?.arguments, id: c.id }));
      return { content: fromLocalReply(String(m.content ?? ""), calls, names), stopReason: data.done_reason === "length" ? "max_tokens" : "end_turn", costUsd: 0 };
    }
    const choice = data.choices?.[0] ?? {};
    const m = choice.message ?? {};
    const calls = (m.tool_calls ?? []).map((c: any) => ({ name: c.function?.name ?? "", args: c.function?.arguments, id: c.id }));
    return { content: fromLocalReply(String(m.content ?? ""), calls, names), stopReason: choice.finish_reason === "length" ? "max_tokens" : "end_turn", costUsd: 0 };
  }
}

async function localFetch(s: Settings, url: string, init: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { "content-type": "application/json", ...(s.localApiKey ? { authorization: `Bearer ${s.localApiKey}` } : {}) },
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new LocalModelError(`Couldn't reach your local model at ${new URL(url).origin}. Is ${s.localKind === "ollama" ? "Ollama" : "the model server"} running?`);
  }
  const text = await res.text();
  if (!res.ok) {
    const detail = (() => {
      try {
        const j = JSON.parse(text);
        return String(j.error?.message ?? j.error ?? j.message ?? text);
      } catch {
        return text;
      }
    })().slice(0, 300);
    if (res.status === 403)
      throw new LocalModelError(
        "Your local model server refused Hepi. For Ollama, set OLLAMA_ORIGINS=chrome-extension://* and restart it; for LM Studio, turn on CORS.",
      );
    if (res.status === 404 && /model/i.test(detail))
      throw new LocalModelError(`The model "${s.localModel}" isn't installed.${s.localKind === "ollama" ? ` Run: ollama pull ${s.localModel}` : ""}`);
    if (/does not support tools|tool.*not supported/i.test(detail))
      throw new LocalModelError(`"${s.localModel}" can't use tools, so it can't do tasks. Pick a model that can, such as qwen3, llama3.1 or mistral-small.`);
    if (/does not support (images|vision)|image input/i.test(detail))
      throw new LocalModelError(`"${s.localModel}" can't read images. Turn off "Model can see screenshots" in settings.`);
    throw new LocalModelError(`Local model error (${res.status}): ${detail}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new LocalModelError("The local model server sent a reply Hepi couldn't read.");
  }
}

// ---------- Other AI services (OpenAI-compatible) ----------

export function cloudBase(s: Settings, svc: CloudService = cloudService(s.cloudService)): string {
  return (svc.id === "custom" ? s.cloudUrl : svc.url).trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
}

class CloudClient implements ModelClient {
  readonly local = false;
  readonly vision: boolean;
  readonly label: string;
  private jsonMode: OpenAIOptions["json"];
  constructor(
    private s: Settings,
    private svc: CloudService,
  ) {
    this.vision = s.cloudVision;
    this.label = `${s.cloudModel} (${svc.id === "custom" ? hostOf(s.cloudUrl) : shortName(svc)})`;
    this.jsonMode = svc.json;
  }

  async create(req: ChatRequest): Promise<ChatResponse> {
    const s = this.s;
    // These models have large context windows, so keep the whole history like Claude does.
    const msgs = toPlainMessages(req.system, req.messages, { vision: this.vision, trimPages: false });
    const names = new Set((req.tools ?? []).map((t) => t.name));
    const send = (json: OpenAIOptions["json"]) =>
      cloudFetch(s, this.svc, `${cloudBase(s, this.svc)}/chat/completions`, {
        method: "POST",
        body: JSON.stringify(toOpenAIBody(s.cloudModel, msgs, req.tools, req.maxTokens, req.jsonSchema, { json, openaiStyle: this.svc.openaiStyle })),
        signal: req.signal,
      });
    let data: Record<string, any>;
    try {
      data = (await send(this.jsonMode)) as Record<string, any>;
    } catch (e) {
      // Some models don't take a JSON schema; fall back to plain JSON mode once, and remember.
      if (!(req.jsonSchema && this.jsonMode !== "object" && e instanceof CloudFormatError)) throw e;
      this.jsonMode = "object";
      data = (await send("object")) as Record<string, any>;
    }
    const choice = data.choices?.[0] ?? {};
    const m = choice.message ?? {};
    const calls = (m.tool_calls ?? []).map((c: any) => ({ name: c.function?.name ?? "", args: c.function?.arguments, id: c.id }));
    const text = typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((p: any) => p.text ?? "").join("") : "";
    // OpenRouter reports the price of each call; other services don't, so cost stays 0 there.
    const cost = Number(data.usage?.cost ?? 0) || 0;
    return { content: fromLocalReply(text, calls, names), stopReason: choice.finish_reason === "length" ? "max_tokens" : "end_turn", costUsd: cost };
  }
}

class CloudFormatError extends LocalModelError {}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "your service";
  }
}

async function cloudFetch(s: Settings, svc: CloudService, url: string, init: RequestInit): Promise<unknown> {
  const key = svc.id === "custom" ? (s.cloudKeys?.custom ?? "") : (s.cloudKeys?.[svc.id] ?? "");
  const name = svc.id === "custom" ? "your AI service" : shortName(svc);
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: `Bearer ${key.trim()}` } : {}),
        ...(svc.id === "openrouter" ? { "x-title": "Hepi" } : {}),
      },
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new LocalModelError(`Couldn't reach ${name}. Check your internet connection${svc.id === "custom" ? " and the address in settings" : ""}.`);
  }
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try {
      const j = JSON.parse(text);
      const e = Array.isArray(j) ? j[0]?.error : j.error;
      detail = String(e?.message ?? e ?? j.message ?? text);
    } catch {
      /* not JSON */
    }
    detail = detail.slice(0, 300);
    if (res.status === 401 || (res.status === 403 && /key|auth|permission/i.test(detail)))
      throw new LocalModelError(`${name} didn't accept your key. Check it in Hepi settings.`);
    if (res.status === 402) throw new LocalModelError(`Your ${name} account is out of credit. Add credit on their website, or pick another AI in settings.`);
    if (res.status === 429) throw new LocalModelError(`${name} says you've hit a rate or usage limit. Wait a minute, or check your plan. (${detail})`);
    if (res.status === 400 && /response_format|json_schema|structured/i.test(detail)) throw new CloudFormatError(detail);
    if (res.status === 404 || /model.*(not found|does not exist|not exist|invalid)/i.test(detail))
      throw new LocalModelError(`${name} doesn't have the model "${s.cloudModel}". Press "Find models" in settings and pick one from the list.`);
    if (/tool|function/i.test(detail) && /support/i.test(detail))
      throw new LocalModelError(`"${s.cloudModel}" can't use tools, so it can't do tasks. Pick another model.`);
    if (/image|vision|multimodal/i.test(detail) && /support/i.test(detail))
      throw new LocalModelError(`"${s.cloudModel}" can't read images. Turn off "can see screenshots" in settings.`);
    throw new LocalModelError(`${name} error (${res.status}): ${detail}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new LocalModelError(`${name} sent a reply Hepi couldn't read.`);
  }
}

/** Models the service offers, for the settings dropdown. */
export async function listCloudModels(s: Settings): Promise<string[]> {
  const svc = cloudService(s.cloudService);
  const data = (await cloudFetch(s, svc, `${cloudBase(s, svc)}/models`, { method: "GET" })) as Record<string, any>;
  const list: string[] = (data.data ?? data.models ?? []).map((m: any) => String(m.id ?? m.name ?? "").replace(/^models\//, ""));
  // Leave out models that can't chat (speech, images, embeddings, moderation).
  const skip = /embed|whisper|tts|dall-e|image|moderation|transcribe|audio|realtime|search|rerank|guard|davinci|babbage/i;
  return [...new Set(list.filter((m) => m && !skip.test(m)))].sort();
}

/** Models installed on the local server, for the settings dropdown. */
export async function listLocalModels(s: Settings): Promise<string[]> {
  const base = baseUrl(s.localKind, s.localUrl);
  const data = (await localFetch(s, s.localKind === "ollama" ? `${base}/api/tags` : `${base}/models`, { method: "GET" })) as Record<string, any>;
  const list = s.localKind === "ollama" ? (data.models ?? []).map((m: any) => String(m.name ?? m.model)) : (data.data ?? []).map((m: any) => String(m.id));
  return list.filter(Boolean).sort();
}

// ---------- Let the browser talk to a server on this computer ----------

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

/**
 * Ollama rejects requests whose Origin it doesn't know (chrome-extension://…). For servers on this
 * computer that the user chose in settings, Hepi drops the Origin header on its own requests only.
 */
export async function allowLocalServers(urls: string[]): Promise<void> {
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return;
  const hosts = new Set<string>();
  for (const u of urls) {
    try {
      const h = new URL(u).hostname;
      if (LOOPBACK.test(h)) hosts.add(h.replace(/^\[|\]$/g, ""));
    } catch {
      /* blank or invalid */
    }
  }
  const rules: chrome.declarativeNetRequest.Rule[] = hosts.size
    ? [
        {
          id: 1,
          priority: 1,
          action: {
            type: "modifyHeaders" as chrome.declarativeNetRequest.RuleActionType,
            requestHeaders: [{ header: "origin", operation: "remove" as chrome.declarativeNetRequest.HeaderOperation }],
          },
          condition: {
            requestDomains: [...hosts],
            initiatorDomains: [chrome.runtime.id],
            resourceTypes: ["xmlhttprequest" as chrome.declarativeNetRequest.ResourceType, "other" as chrome.declarativeNetRequest.ResourceType],
          },
        },
      ]
    : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [1], addRules: rules });
}

// ---------- One-click install of offline models (Ollama) ----------

export interface PullProgress {
  status: string;
  completed: number; // bytes
  total: number; // bytes, 0 when unknown
}

/**
 * Downloads a model into Ollama (same as `ollama pull <model>`), reporting progress as it goes.
 * Works for names from ollama.com/library and for GGUF models on Hugging Face (hf.co/user/repo).
 */
export async function pullOllamaModel(s: Settings, model: string, onProgress: (p: PullProgress) => void, signal?: AbortSignal): Promise<void> {
  const base = baseUrl("ollama", s.localUrl);
  let res: Response;
  try {
    res = await fetch(`${base}/api/pull`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, stream: true }), signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new LocalModelError(`Couldn't reach Ollama at ${base}. Install it from ollama.com and open it, then try again.`);
  }
  if (res.status === 403)
    throw new LocalModelError("Ollama refused Hepi. Set OLLAMA_ORIGINS=chrome-extension://* and restart Ollama.");
  if (!res.ok || !res.body) throw new LocalModelError(`Ollama couldn't start the download (${res.status}): ${(await res.text()).slice(0, 200)}`);
  // Ollama downloads a model in several parts; add them up so the bar only moves forward.
  const parts = new Map<string, { completed: number; total: number }>();
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  let done = false;
  let shown = 0; // fraction already shown
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += value;
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let j: { status?: string; error?: string; digest?: string; total?: number; completed?: number };
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (j.error) {
        throw new LocalModelError(
          /not found|does not exist|manifest/i.test(j.error) ? `Ollama has no model called "${model}". Check the name on ollama.com/library.` : `Download failed: ${j.error}`,
        );
      }
      if (j.digest && j.total) parts.set(j.digest, { completed: j.completed ?? 0, total: j.total });
      let completed = 0;
      let total = 0;
      for (const p of parts.values()) {
        completed += p.completed;
        total += p.total;
      }
      // A new part makes the total grow; keep the bar where it was rather than jump back.
      if (total && completed / total < shown) completed = Math.round(shown * total);
      if (total) shown = completed / total;
      onProgress({ status: j.status ?? "", completed, total });
      if (j.status === "success") done = true;
    }
  }
  if (!done) throw new LocalModelError("The download stopped before it finished. Try again; it carries on where it left off.");
}
