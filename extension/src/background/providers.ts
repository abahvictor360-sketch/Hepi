// Model providers. Hepi speaks the Claude message format internally; a local model (Ollama, LM Studio,
// llama.cpp, Jan, vLLM…) is reached through a translator, so the agent loop works the same with either.
import Anthropic from "@anthropic-ai/sdk";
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
  return s.provider === "local" ? Boolean(s.localUrl.trim() && s.localModel.trim()) : Boolean(s.apiKey);
}

export function makeModelClient(s: Settings): ModelClient {
  if (s.provider === "local") {
    if (!s.localModel.trim()) throw new LocalModelError("Choose a local model in Hepi settings first (AI model → Local model).");
    return new LocalClient(s);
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

export function toOpenAIBody(model: string, msgs: PlainMessage[], tools: Tool[] | undefined, maxTokens: number, schema?: Record<string, unknown>) {
  return {
    model,
    max_tokens: maxTokens,
    temperature: 0.2,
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
    ...(schema ? { response_format: { type: "json_schema", json_schema: { name: "reply", schema, strict: true } } } : {}),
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
