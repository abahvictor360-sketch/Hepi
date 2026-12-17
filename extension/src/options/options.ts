// Settings page logic.
import { MODELS, makeClient } from "../background/ai";
import { friendlyError } from "../background/agent";
import {
  clearLog,
  deleteAll,
  exportAll,
  getLog,
  getProfile,
  getSavedAnswers,
  getSettings,
  saveAnswer,
  saveProfile,
  saveSettings,
  setSavedAnswers,
} from "../shared/storage";
import type { ControlMode, Profile } from "../shared/types";

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;

function status(id: string, text: string, kind: "ok" | "err" | "" = "") {
  const el = $(id);
  el.textContent = text;
  el.className = `status ${kind}`;
}

const PROFILE_FIELDS: (keyof Profile)[] = [
  "fullName", "email", "phone", "dateOfBirth", "address", "city", "country", "nationality", "links", "cvText", "tone", "answerLength", "extraNotes",
];

async function load() {
  const settings = await getSettings();
  const model = $<HTMLSelectElement>("model");
  model.innerHTML = MODELS.map((m) => `<option value="${m.id}">${m.name}</option>`).join("");
  model.value = settings.model;
  $("apiKey").value = settings.apiKey;
  $("apiBaseUrl").value = settings.apiBaseUrl;
  document.querySelectorAll<HTMLInputElement>('input[name="mode"]').forEach((r) => (r.checked = r.value === settings.mode));
  $<HTMLTextAreaElement>("disabledSites").value = settings.disabledSites.join("\n");

  const profile = await getProfile();
  for (const k of PROFILE_FIELDS) ($(k) as HTMLInputElement).value = String(profile[k] ?? "");

  await renderAnswers();
  await renderLog();
}

async function renderAnswers() {
  const list = await getSavedAnswers();
  const ul = $<HTMLUListElement>("answerList");
  ul.innerHTML = "";
  for (const a of list) {
    const li = document.createElement("li");
    const text = document.createElement("div");
    const q = document.createElement("div");
    q.className = "q";
    q.textContent = a.question;
    const ans = document.createElement("div");
    ans.className = "a";
    ans.textContent = a.answer;
    text.append(q, ans);
    const del = document.createElement("button");
    del.className = "btn";
    del.type = "button";
    del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete saved answer: ${a.question}`);
    del.onclick = async () => {
      await setSavedAnswers((await getSavedAnswers()).filter((x) => x.id !== a.id));
      await renderAnswers();
    };
    li.append(text, del);
    ul.append(li);
  }
}

async function renderLog() {
  const log = await getLog();
  const ol = $<HTMLOListElement>("logList");
  ol.innerHTML = "";
  for (const e of [...log].reverse()) {
    const li = document.createElement("li");
    const t = document.createElement("time");
    t.dateTime = new Date(e.at).toISOString();
    t.textContent = new Date(e.at).toLocaleString();
    const k = document.createElement("span");
    k.className = "kind";
    k.textContent = e.kind;
    const m = document.createElement("span");
    m.textContent = e.site ? `${e.site}: ${e.text}` : e.text;
    li.append(t, k, m);
    ol.append(li);
  }
}

$("toggleKey").onclick = () => {
  const input = $("apiKey");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("toggleKey").textContent = show ? "Hide" : "Show";
  $("toggleKey").setAttribute("aria-pressed", String(show));
};

$("saveKey").onclick = async () => {
  await saveSettings({ apiKey: $("apiKey").value.trim(), model: $<HTMLSelectElement>("model").value });
  status("keyStatus", "Saved.", "ok");
};

$("testKey").onclick = async () => {
  const btn = $<HTMLButtonElement>("testKey");
  btn.disabled = true;
  status("keyStatus", "Testing…");
  try {
    const settings = { ...(await getSettings()), apiKey: $("apiKey").value.trim(), model: $<HTMLSelectElement>("model").value };
    if (!settings.apiKey) throw new Error("Enter your API key first.");
    const client = makeClient(settings);
    await client.messages.create({
      model: settings.model,
      max_tokens: 64,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: "Reply with the word OK." }],
    });
    status("keyStatus", "Connected. Hepi is ready.", "ok");
  } catch (e) {
    status("keyStatus", friendlyError(e), "err");
  } finally {
    btn.disabled = false;
  }
};

$<HTMLFormElement>("profileForm").onsubmit = async (e) => {
  e.preventDefault();
  const profile = {} as Record<string, string>;
  for (const k of PROFILE_FIELDS) profile[k] = ($(k) as HTMLInputElement).value;
  await saveProfile(profile as unknown as Profile);
  status("profileStatus", "Profile saved.", "ok");
};

$("cvFile").onchange = async () => {
  const file = $("cvFile").files?.[0];
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) return status("cvStatus", "That PDF is too large (max 20 MB).", "err");
  status("cvStatus", "Reading your CV…");
  try {
    const settings = await getSettings();
    if (!settings.apiKey) throw new Error("Save your API key first.");
    const data = await toBase64(file);
    const client = makeClient(settings);
    const res = await client.messages.create({
      model: settings.model,
      max_tokens: 16000,
      output_config: { effort: "low" },
      messages: [
        {
          role: "user",
          content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data } },
            {
              type: "text",
              text: "This is my CV. Rewrite it as clean plain text with clear headings (Summary, Work experience, Education, Skills, Certificates, Languages). Keep every fact exactly as written; do not add anything. Reply with only the CV text.",
            },
          ],
        },
      ],
    });
    const text = res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
    if (!text) throw new Error("No text came back. Try pasting your CV instead.");
    $<HTMLTextAreaElement>("cvText").value = text;
    status("cvStatus", "Done. Check the text, then press Save profile.", "ok");
  } catch (e) {
    status("cvStatus", friendlyError(e), "err");
  } finally {
    $("cvFile").value = "";
  }
};

$<HTMLFormElement>("answerForm").onsubmit = async (e) => {
  e.preventDefault();
  const q = $("newQ").value.trim();
  const a = $("newA").value.trim();
  if (!q || !a) return;
  await saveAnswer(q, a);
  $("newQ").value = "";
  $("newA").value = "";
  await renderAnswers();
};

$("saveControl").onclick = async () => {
  const mode = (document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value ?? "confirm") as ControlMode;
  const disabledSites = $<HTMLTextAreaElement>("disabledSites")
    .value.split(/\n+/)
    .map((s) => s.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .filter(Boolean);
  await saveSettings({ mode, disabledSites });
  status("controlStatus", "Saved. Reload open pages for site changes to apply.", "ok");
};

$("refreshLog").onclick = () => void renderLog();
$("clearLog").onclick = async () => {
  await clearLog();
  await renderLog();
};

$("exportData").onclick = async () => {
  const blob = new Blob([await exportAll()], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `hepi-data-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};

$("deleteData").onclick = async () => {
  if (!confirm("Delete your API key, profile, saved answers and activity log from Hepi? This can't be undone.")) return;
  await deleteAll();
  await load();
  status("dataStatus", "All Hepi data deleted.", "ok");
};

$("saveAdvanced").onclick = async () => {
  await saveSettings({ apiBaseUrl: $("apiBaseUrl").value.trim() });
  status("dataStatus", "Saved.", "ok");
};

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

void load();
