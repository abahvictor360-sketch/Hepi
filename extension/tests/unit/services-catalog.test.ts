import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOUD_SERVICES, OFFLINE_MODELS, cloudService, guessService, modelFor } from "../../src/shared/catalog";
import { isReady, listCloudModels, makeModelClient, pullOllamaModel, toOpenAIBody, toPlainMessages } from "../../src/background/providers";
import { DEFAULT_SETTINGS, type Settings } from "../../src/shared/types";

const settings = (over: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...over });

type Call = { url: string; init: RequestInit; body: any; headers: Record<string, string> };
function mockFetch(replies: ((c: Call) => Response)[]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const c = { url, init, body: init.body ? JSON.parse(String(init.body)) : undefined, headers: (init.headers ?? {}) as Record<string, string> };
      calls.push(c);
      const r = replies[Math.min(calls.length - 1, replies.length - 1)];
      return r(c);
    }),
  );
  return calls;
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("catalogue", () => {
  it("has a recommended offline model and every entry is complete", () => {
    expect(OFFLINE_MODELS.filter((m) => m.recommended)).toHaveLength(1);
    for (const m of OFFLINE_MODELS) expect(m.id && m.name && m.about && m.download && m.memory).toBeTruthy();
    expect(OFFLINE_MODELS.some((m) => m.vision)).toBe(true);
  });
  it("lists the main services, all https, plus a custom option", () => {
    const ids = CLOUD_SERVICES.map((s) => s.id);
    for (const id of ["openai", "gemini", "openrouter", "groq", "mistral", "deepseek", "xai", "custom"]) expect(ids).toContain(id);
    for (const s of CLOUD_SERVICES) if (s.id !== "custom") expect(s.url).toMatch(/^https:\/\//);
    expect(cloudService("nope").id).toBe("openai");
  });
});

describe("just a key", () => {
  it("recognises the service from the key", () => {
    expect(guessService("sk-ant-api03-abc")).toBe("claude");
    expect(guessService("sk-or-v1-abc")).toBe("openrouter");
    expect(guessService("gsk_abc123")).toBe("groq");
    expect(guessService("xai-abc")).toBe("xai");
    expect(guessService("AIzaSyA1234567890abcdefghijklmnopqrstu")).toBe("gemini");
    expect(guessService("sk-proj-abcdef")).toBe("openai");
    expect(guessService("sk-0123456789abcdef0123456789")).toBe("openai");
    expect(guessService("sk-0123456789abcdef0123456789", "deepseek")).toBe("deepseek");
    expect(guessService("hello")).toBeNull();
  });
  it("works with only a key: the address and a model come with the service", async () => {
    const s = settings({ provider: "cloud", cloudService: "groq", cloudKeys: { groq: "gsk_x" }, cloudModel: "" });
    expect(modelFor("groq", "")).toBe(cloudService("groq").models[0]);
    expect(isReady(s)).toBe(true);
    const calls = mockFetch([() => json({ choices: [{ message: { content: "OK" } }] })]);
    await makeModelClient(s).create({ system: "s", messages: [{ role: "user", content: "q" }], maxTokens: 5, effort: "low" });
    expect(calls[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(calls[0].body.model).toBe(cloudService("groq").models[0]);
  });
});

describe("other AI services", () => {
  it("is ready only with a key (or an address for custom) and a model", () => {
    expect(isReady(settings({ provider: "cloud", cloudService: "gemini", cloudModel: "gemini-2.5-flash" }))).toBe(false);
    expect(isReady(settings({ provider: "cloud", cloudService: "gemini", cloudModel: "gemini-2.5-flash", cloudKeys: { openai: "k" } }))).toBe(false);
    expect(isReady(settings({ provider: "cloud", cloudService: "gemini", cloudModel: "gemini-2.5-flash", cloudKeys: { gemini: "k" } }))).toBe(true);
    expect(isReady(settings({ provider: "cloud", cloudService: "custom", cloudModel: "m", cloudUrl: "https://x.example/v1" }))).toBe(true);
    expect(() => makeModelClient(settings({ provider: "cloud", cloudService: "groq", cloudModel: "m" }))).toThrow(/Groq key/);
  });

  it("uses OpenAI's newer parameters, and JSON mode with the schema in the instructions", () => {
    const msgs = toPlainMessages("SYS", [{ role: "user", content: "hi" }], { vision: false, trimPages: false });
    const schema = { type: "object", properties: { a: { type: "string" } } };
    const o = toOpenAIBody("gpt-5", msgs, undefined, 500, schema, { openaiStyle: true, json: "schema" }) as any;
    expect(o.max_completion_tokens).toBe(500);
    expect(o.max_tokens).toBeUndefined();
    expect(o.temperature).toBeUndefined();
    expect(o.response_format).toEqual({ type: "json_schema", json_schema: { name: "reply", schema, strict: false } });
    const j = toOpenAIBody("deepseek-chat", msgs, undefined, 500, schema, { json: "object" }) as any;
    expect(j.response_format).toEqual({ type: "json_object" });
    expect(j.messages[0].content).toContain("JSON schema");
    expect(j.max_tokens).toBe(500);
    // Local servers keep the strict schema.
    expect((toOpenAIBody("m", msgs, undefined, 5, schema) as any).response_format.json_schema.strict).toBe(true);
  });

  it("sends the key only to the chosen service and reads tool calls back", async () => {
    const calls = mockFetch([
      () =>
        json({
          choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "go_back", arguments: "{}" } }] } }],
        }),
    ]);
    const client = makeModelClient(settings({ provider: "cloud", cloudService: "mistral", cloudModel: "mistral-medium-latest", cloudKeys: { mistral: "MK", openai: "OK" } }));
    const tools = [{ name: "go_back", description: "", input_schema: { type: "object" as const, properties: {} } }];
    const r = await client.create({ system: "s", messages: [{ role: "user", content: "back" }], tools, maxTokens: 100, effort: "low" });
    expect(calls[0].url).toBe("https://api.mistral.ai/v1/chat/completions");
    expect(calls[0].headers.authorization).toBe("Bearer MK");
    expect(calls[0].body.tools[0].function.name).toBe("go_back");
    expect(r.content).toEqual([{ type: "tool_use", id: "c1", name: "go_back", input: {} }]);
    expect(client.local).toBe(false);
  });

  it("falls back to JSON mode when a model rejects a schema, and remembers", async () => {
    const calls = mockFetch([
      () => json({ error: { message: "response_format json_schema is not supported for this model" } }, 400),
      () => json({ choices: [{ message: { content: '{"a":"x"}' } }], usage: { cost: 0.0012 } }),
    ]);
    const client = makeModelClient(settings({ provider: "cloud", cloudService: "xai", cloudModel: "grok-4", cloudKeys: { xai: "XK" } }));
    const req = { system: "s", messages: [{ role: "user" as const, content: "q" }], maxTokens: 50, effort: "low" as const, jsonSchema: { type: "object" } };
    const r = await client.create(req);
    expect(calls[0].body.response_format.type).toBe("json_schema");
    expect(calls[1].body.response_format).toEqual({ type: "json_object" });
    expect(r.content).toEqual([{ type: "text", text: '{"a":"x"}' }]);
    expect(r.costUsd).toBeCloseTo(0.0012);
    await client.create(req);
    expect(calls[2].body.response_format).toEqual({ type: "json_object" });
  });

  it("works with a custom address and no key", async () => {
    const calls = mockFetch([() => json({ choices: [{ message: { content: "OK" } }] })]);
    const client = makeModelClient(settings({ provider: "cloud", cloudService: "custom", cloudUrl: "https://x.example/v1/chat/completions", cloudModel: "m" }));
    await client.create({ system: "s", messages: [{ role: "user", content: "q" }], maxTokens: 5, effort: "low" });
    expect(calls[0].url).toBe("https://x.example/v1/chat/completions");
    expect(calls[0].headers.authorization).toBeUndefined();
  });

  it("turns service errors into plain advice", async () => {
    const s = settings({ provider: "cloud", cloudService: "openai", cloudModel: "gpt-5", cloudKeys: { openai: "bad" } });
    const req = { system: "s", messages: [{ role: "user" as const, content: "q" }], maxTokens: 5, effort: "low" as const };
    mockFetch([() => json({ error: { message: "Incorrect API key" } }, 401)]);
    await expect(makeModelClient(s).create(req)).rejects.toThrow(/didn't accept your key/);
    mockFetch([() => json({ error: { message: "quota" } }, 429)]);
    await expect(makeModelClient(s).create(req)).rejects.toThrow(/limit/);
    mockFetch([() => json({ error: { message: "The model `gpt-9` does not exist" } }, 404)]);
    await expect(makeModelClient(s).create(req)).rejects.toThrow(/Find models/);
  });

  it("lists chat models only", async () => {
    mockFetch([() => json({ data: [{ id: "models/gemini-2.5-flash" }, { id: "text-embedding-004" }, { id: "gemini-2.5-pro" }, { id: "imagen-3" }] })]);
    const list = await listCloudModels(settings({ cloudService: "gemini", cloudKeys: { gemini: "k" } }));
    expect(list).toEqual(["gemini-2.5-flash", "gemini-2.5-pro"]);
  });
});

describe("one-click offline install", () => {
  const stream = (lines: object[]) =>
    new Response(
      new ReadableStream({
        start(c) {
          const enc = new TextEncoder();
          // split across chunk boundaries on purpose
          const text = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
          c.enqueue(enc.encode(text.slice(0, 37)));
          c.enqueue(enc.encode(text.slice(37)));
          c.close();
        },
      }),
    );

  it("adds up the parts and finishes on success", async () => {
    const calls = mockFetch([
      () =>
        stream([
          { status: "pulling manifest" },
          { status: "pulling a", digest: "a", total: 100, completed: 50 },
          { status: "pulling b", digest: "b", total: 300, completed: 0 },
          { status: "pulling a", digest: "a", total: 100, completed: 100 },
          { status: "pulling b", digest: "b", total: 300, completed: 300 },
          { status: "verifying sha256 digest" },
          { status: "success" },
        ]),
    ]);
    const seen: number[] = [];
    await pullOllamaModel(settings({ localUrl: "http://localhost:11434/api" }), "qwen3:8b", (p) => p.total && seen.push(p.completed / p.total));
    expect(calls[0].url).toBe("http://localhost:11434/api/pull");
    expect(calls[0].body).toEqual({ model: "qwen3:8b", stream: true });
    expect(seen[0]).toBe(0.5); // the bar holds at 50% when part b appears, instead of dropping
    expect(seen.at(-1)).toBe(1);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen); // never goes backwards
  });

  it("explains a wrong name and an unfinished download", async () => {
    mockFetch([() => stream([{ status: "pulling manifest" }, { error: "pull model manifest: file does not exist" }])]);
    await expect(pullOllamaModel(settings({}), "nope", () => {})).rejects.toThrow(/no model called "nope"/);
    mockFetch([() => stream([{ status: "pulling a", digest: "a", total: 10, completed: 5 }])]);
    await expect(pullOllamaModel(settings({}), "x", () => {})).rejects.toThrow(/stopped before it finished/);
  });

  it("says how to get Ollama when it isn't running", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(pullOllamaModel(settings({}), "qwen3:8b", () => {})).rejects.toThrow(/ollama\.com/);
  });
});
