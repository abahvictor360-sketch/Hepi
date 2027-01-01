// Ready-made choices for the settings page: free offline models (one-click install through Ollama)
// and other AI services that speak the OpenAI chat format.

export interface OfflineModel {
  id: string; // Ollama model name
  name: string;
  about: string;
  download: string; // approximate download size
  memory: string; // memory the computer should have
  vision: boolean; // can read screenshots
  recommended?: boolean;
}

/** Models that can use tools (needed for tasks), smallest first. Sizes are approximate. */
export const OFFLINE_MODELS: OfflineModel[] = [
  { id: "qwen3:4b", name: "Qwen3 4B", about: "Quick and light, for older or smaller laptops. Fine for simple forms.", download: "2.5 GB", memory: "8 GB", vision: false },
  { id: "qwen3:8b", name: "Qwen3 8B", about: "The best all-rounder for most laptops: fills forms, follows your rules, fixes writing.", download: "5.2 GB", memory: "16 GB", vision: false, recommended: true },
  { id: "qwen3-vl:8b", name: "Qwen3-VL 8B", about: "Like Qwen3 8B, and it can also see screenshots, which helps Guide me with charts and images.", download: "6.1 GB", memory: "16 GB", vision: true },
  { id: "llama3.1:8b", name: "Llama 3.1 8B", about: "Good at following instructions and writing in plain English.", download: "4.9 GB", memory: "16 GB", vision: false },
  { id: "qwen3:14b", name: "Qwen3 14B", about: "More accurate on long, multi-page forms. Needs a stronger computer.", download: "9.3 GB", memory: "24 GB", vision: false },
  { id: "gpt-oss:20b", name: "gpt-oss 20B", about: "Strong reasoning for harder pages. Best with a graphics card.", download: "14 GB", memory: "24 GB", vision: false },
  { id: "mistral-small3.2:24b", name: "Mistral Small 3.2", about: "The most capable here, and it sees screenshots. For powerful computers.", download: "15 GB", memory: "32 GB", vision: true },
];

export interface CloudService {
  id: string;
  name: string;
  url: string; // OpenAI-compatible base URL (blank for "custom")
  keyPage: string; // where to create a key
  keyHint: string; // placeholder for the key box
  models: string[]; // suggestions; "Find models" asks the service for the current list
  vision: boolean; // the suggested models can read screenshots
  /** How the service takes a JSON reply format. */
  json: "schema" | "object";
  /** OpenAI's newer models take max_completion_tokens and no temperature. */
  openaiStyle?: boolean;
  note: string;
}

export const CLOUD_SERVICES: CloudService[] = [
  {
    id: "openai", name: "OpenAI (ChatGPT models)", url: "https://api.openai.com/v1", keyPage: "platform.openai.com/api-keys", keyHint: "sk-…",
    models: ["gpt-5", "gpt-5-mini"], vision: true, json: "schema", openaiStyle: true, note: "Strong at tasks and forms. Paid per use.",
  },
  {
    id: "gemini", name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", keyPage: "aistudio.google.com/apikey", keyHint: "AIza…",
    models: ["gemini-2.5-flash", "gemini-2.5-pro"], vision: true, json: "schema", note: "Has a free tier with daily limits. Flash is fast and cheap.",
  },
  {
    id: "openrouter", name: "OpenRouter (hundreds of models)", url: "https://openrouter.ai/api/v1", keyPage: "openrouter.ai/keys", keyHint: "sk-or-…",
    models: ["openai/gpt-5-mini", "google/gemini-2.5-flash", "qwen/qwen3-235b-a22b"], vision: true, json: "object", note: "One key for models from many companies, including some free ones.",
  },
  {
    id: "groq", name: "Groq (very fast)", url: "https://api.groq.com/openai/v1", keyPage: "console.groq.com/keys", keyHint: "gsk_…",
    models: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"], vision: false, json: "object", note: "Very fast replies. Has a free tier with limits.",
  },
  {
    id: "mistral", name: "Mistral", url: "https://api.mistral.ai/v1", keyPage: "console.mistral.ai/api-keys", keyHint: "",
    models: ["mistral-medium-latest", "mistral-large-latest", "mistral-small-latest"], vision: true, json: "schema", note: "European provider. Has a free tier for trying it out.",
  },
  {
    id: "deepseek", name: "DeepSeek", url: "https://api.deepseek.com/v1", keyPage: "platform.deepseek.com/api_keys", keyHint: "sk-…",
    models: ["deepseek-chat"], vision: false, json: "object", note: "Low cost. Can't see screenshots.",
  },
  {
    id: "xai", name: "xAI Grok", url: "https://api.x.ai/v1", keyPage: "console.x.ai", keyHint: "xai-…",
    models: ["grok-4-latest"], vision: true, json: "schema", note: "Grok by xAI. \"-latest\" always means the newest stable Grok. Paid per use.",
  },
  {
    id: "custom", name: "Other (any OpenAI-compatible service)", url: "", keyPage: "", keyHint: "",
    models: [], vision: false, json: "object", note: "For example Together, Fireworks, Azure OpenAI or your own server. Enter its address.",
  },
];

export function cloudService(id: string): CloudService {
  return CLOUD_SERVICES.find((s) => s.id === id) ?? CLOUD_SERVICES[0];
}

/** "Groq (very fast)" → "Groq", for messages. */
export const shortName = (svc: CloudService) => svc.name.replace(/ \(.*\)$/, "");

/**
 * Which service a key belongs to, from its prefix, so pasting a key is enough.
 * "sk-…" alone is shared by OpenAI and DeepSeek; it's taken as OpenAI unless DeepSeek is already chosen.
 */
export function guessService(key: string, current = ""): "claude" | string | null {
  const k = key.trim();
  if (/^sk-ant-/.test(k)) return "claude";
  if (/^sk-or-/.test(k)) return "openrouter";
  if (/^gsk_/.test(k)) return "groq";
  if (/^xai-/.test(k)) return "xai";
  if (/^AIza[\w-]{30,}$/.test(k)) return "gemini";
  if (/^sk-(proj-|svcacct-|admin-)/.test(k)) return "openai";
  if (/^sk-[\w-]{20,}$/.test(k)) return current === "deepseek" ? "deepseek" : "openai";
  return null;
}

/** The model to use when the person hasn't picked one. */
export function modelFor(serviceId: string, chosen: string): string {
  return chosen.trim() || cloudService(serviceId).models[0] || "";
}
