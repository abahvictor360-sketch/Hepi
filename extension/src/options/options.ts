// Settings page logic.
import { MODELS, makeClient } from "../background/ai";
import { friendlyError } from "../background/agent";
import {
  clearLog,
  deleteAll,
  exportAll,
  getLog,
  getProfile,
  getDocuments,
  getSavedAnswers,
  getSiteNotes,
  setSiteNotes,
  getSettings,
  saveAnswer,
  saveProfile,
  saveSettings,
  setDocuments,
  setSavedAnswers,
} from "../shared/storage";
import { MAX_DOC_BYTES, base64ToBytes, docxText, formatOf, newDocId, sizeLabel } from "../shared/docs";
import { DOCUMENT_KINDS, SPEECH_MODELS } from "../shared/types";
import { listLocalModels, makeModelClient } from "../background/providers";
import { pdfTextLocally } from "./pdf";
import type { ControlMode, DocumentKind, Profile, Settings, StoredDocument } from "../shared/types";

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
  document.querySelectorAll<HTMLInputElement>('input[name="provider"]').forEach((r) => (r.checked = r.value === settings.provider));
  $<HTMLSelectElement>("localKind").value = settings.localKind;
  $("localUrl").value = settings.localUrl;
  $("localModel").value = settings.localModel;
  $("localApiKey").value = settings.localApiKey;
  $("localVision").checked = settings.localVision;
  showProvider();
  $<HTMLTextAreaElement>("userRules").value = settings.userRules;
  siteRules = { ...settings.siteRules };
  renderSiteRules();
  document.querySelectorAll<HTMLInputElement>('input[name="speechEngine"]').forEach((r) => (r.checked = r.value === settings.speechEngine));
  $<HTMLSelectElement>("speechModel").innerHTML = SPEECH_MODELS.map((m) => `<option value="${m.id}">${m.name}</option>`).join("");
  $<HTMLSelectElement>("speechModel").value = settings.speechModel;
  $<HTMLSelectElement>("speechLanguage").value = settings.speechLanguage;
  $("speechUrl").value = settings.speechUrl;
  $("speechServerModel").value = settings.speechServerModel;
  showSpeech();
  $("apiBaseUrl").value = settings.apiBaseUrl;
  document.querySelectorAll<HTMLInputElement>('input[name="mode"]').forEach((r) => (r.checked = r.value === settings.mode));
  $<HTMLTextAreaElement>("disabledSites").value = settings.disabledSites.join("\n");
  $<HTMLSelectElement>("guideInterval").value = String(settings.guideIntervalSec);
  $<HTMLSelectElement>("theme").value = settings.theme;
  $("reduceTransparency").checked = settings.reduceTransparency;
  $<HTMLSelectElement>("docKind").innerHTML = DOCUMENT_KINDS.map((k) => `<option value="${k.id}">${k.name}</option>`).join("");

  const profile = await getProfile();
  for (const k of PROFILE_FIELDS) ($(k) as HTMLInputElement).value = String(profile[k] ?? "");

  await renderAnswers();
  await renderDocuments();
  await renderNotes();
  await renderLog();
}

async function renderNotes() {
  const notes = await getSiteNotes();
  const ul = $<HTMLUListElement>("noteList");
  ul.innerHTML = "";
  for (const n of [...notes].sort((a, b) => a.host.localeCompare(b.host) || a.savedAt - b.savedAt)) {
    const li = document.createElement("li");
    const text = document.createElement("div");
    const host = document.createElement("div");
    host.className = "q";
    host.textContent = n.host;
    const body = document.createElement("div");
    body.className = "a";
    body.textContent = n.text;
    text.append(host, body);
    const del = document.createElement("button");
    del.className = "btn";
    del.type = "button";
    del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete site note for ${n.host}: ${n.text}`);
    del.onclick = async () => {
      await setSiteNotes((await getSiteNotes()).filter((x) => x.id !== n.id));
      await renderNotes();
    };
    li.append(text, del);
    ul.append(li);
  }
}

async function renderDocuments() {
  const docs = await getDocuments();
  const ul = $<HTMLUListElement>("docList");
  ul.innerHTML = "";
  for (const d of docs) {
    const li = document.createElement("li");
    const text = document.createElement("div");
    const name = document.createElement("div");
    name.className = "q";
    name.textContent = d.name;
    const meta = document.createElement("div");
    meta.className = "meta";
    const kind = DOCUMENT_KINDS.find((k) => k.id === d.kind)?.name ?? "Other";
    meta.textContent = `${kind} · ${sizeLabel(d.size)} · ${d.text ? `${d.text.length.toLocaleString()} characters read` : "no text read"}`;
    text.append(name, meta);

    const actions = document.createElement("div");
    actions.className = "doc-actions";
    if (d.text) {
      const use = document.createElement("button");
      use.className = "btn";
      use.type = "button";
      use.textContent = "Use as my CV text";
      use.setAttribute("aria-label", `Use the text of ${d.name} as my CV text`);
      use.onclick = () => {
        $<HTMLTextAreaElement>("cvText").value = d.text;
        status("docStatus", "Copied into Your CV. Press Save profile to keep it.", "ok");
      };
      actions.append(use);
    }
    const del = document.createElement("button");
    del.className = "btn";
    del.type = "button";
    del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete document: ${d.name}`);
    del.onclick = async () => {
      await setDocuments((await getDocuments()).filter((x) => x.id !== d.id));
      await renderDocuments();
      status("docStatus", `Deleted ${d.name}.`, "ok");
    };
    actions.append(del);
    li.append(text, actions);
    ul.append(li);
  }
}

/** Claude reads PDFs best; without a Claude key, Hepi reads them in the browser instead. */
function usesClaude(s: Settings) {
  return s.provider === "claude" && Boolean(s.apiKey);
}

async function readPdfText(settings: Settings, data: string): Promise<string> {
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
            text: "Rewrite this document as clean plain text with clear headings. Keep every fact exactly as written; do not add anything. Reply with only the text.",
          },
        ],
      },
    ],
  });
  return res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
}

$("docFile").onchange = async () => {
  const input = $("docFile");
  const file = input.files?.[0];
  if (!file) return;
  try {
    const format = formatOf(file.name, file.type);
    if (format === "unsupported") throw new Error("Hepi can read PDF, Word (.docx) and text files. Save it as one of those and try again.");
    if (file.size > MAX_DOC_BYTES) throw new Error("That file is too large (max 10 MB).");
    status("docStatus", `Reading ${file.name}…`);
    const data = await toBase64(file);
    let text = "";
    if (format === "text") text = (await file.text()).trim();
    else if (format === "docx") text = docxText(base64ToBytes(data));
    else {
      const settings = await getSettings();
      text = usesClaude(settings) ? await readPdfText(settings, data) : await pdfTextLocally(base64ToBytes(data));
    }
    const kind = $<HTMLSelectElement>("docKind").value as DocumentKind;
    const doc: StoredDocument = {
      id: newDocId(),
      name: file.name,
      kind,
      mime: file.type || (format === "pdf" ? "application/pdf" : format === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "text/plain"),
      size: file.size,
      data,
      text: text.slice(0, 100_000),
      addedAt: Date.now(),
    };
    await setDocuments([...(await getDocuments()), doc]);
    // First CV or resume: also fill the profile's CV text if it's empty.
    let extra = "";
    if ((kind === "cv" || kind === "resume") && text) {
      const profile = await getProfile();
      if (!profile.cvText.trim()) {
        await saveProfile({ ...profile, cvText: text });
        $<HTMLTextAreaElement>("cvText").value = text;
        extra = " Its text is now in Your CV too.";
      }
    }
    await renderDocuments();
    status("docStatus", `Added ${file.name}.${extra}`, "ok");
  } catch (e) {
    status("docStatus", friendlyError(e), "err");
  } finally {
    input.value = "";
  }
};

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

const radio = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? "";

function showProvider() {
  const local = radio("provider") === "local";
  $("claudeBox").hidden = local;
  $("localBox").hidden = !local;
}
document.querySelectorAll<HTMLInputElement>('input[name="provider"]').forEach((r) => (r.onchange = showProvider));

function aiForm(): Partial<Settings> {
  return {
    provider: radio("provider") === "local" ? "local" : "claude",
    apiKey: $("apiKey").value.trim(),
    model: $<HTMLSelectElement>("model").value,
    localKind: $<HTMLSelectElement>("localKind").value === "openai" ? "openai" : "ollama",
    localUrl: $("localUrl").value.trim(),
    localModel: $("localModel").value.trim(),
    localApiKey: $("localApiKey").value.trim(),
    localVision: $("localVision").checked,
  };
}

$<HTMLSelectElement>("localKind").onchange = () => {
  const url = $("localUrl");
  const ollama = $<HTMLSelectElement>("localKind").value === "ollama";
  if (!url.value || /:11434|:1234\/v1/.test(url.value)) url.value = ollama ? "http://localhost:11434" : "http://localhost:1234/v1";
};

$("findModels").onclick = async () => {
  status("keyStatus", "Looking for models…");
  try {
    const models = await listLocalModels({ ...(await getSettings()), ...aiForm() } as Settings);
    $("localModels").innerHTML = models.map((m) => `<option value="${m.replace(/"/g, "&quot;")}"></option>`).join("");
    if (!$("localModel").value && models[0]) $("localModel").value = models[0];
    status("keyStatus", models.length ? `Found ${models.length} model${models.length === 1 ? "" : "s"}: ${models.slice(0, 6).join(", ")}${models.length > 6 ? "…" : ""}` : "No models installed yet.", models.length ? "ok" : "err");
  } catch (e) {
    status("keyStatus", friendlyError(e), "err");
  }
};

$("saveKey").onclick = async () => {
  await saveSettings(aiForm());
  status("keyStatus", "Saved.", "ok");
};

// ---------- My rules ----------

let siteRules: Record<string, string> = {};

function renderSiteRules() {
  const list = $("siteRuleList");
  const hosts = Object.keys(siteRules).sort();
  list.innerHTML = hosts
    .map(
      (h) => `<li><div><strong>${escapeHtml(h)}</strong><div class="muted">${escapeHtml(siteRules[h])}</div></div>
        <button type="button" class="btn" data-host="${escapeHtml(h)}" aria-label="Delete rules for ${escapeHtml(h)}">Delete</button></li>`,
    )
    .join("");
  list.querySelectorAll<HTMLButtonElement>("button[data-host]").forEach(
    (b) =>
      (b.onclick = async () => {
        delete siteRules[b.dataset.host!];
        await saveSettings({ siteRules });
        renderSiteRules();
        status("rulesStatus", "Deleted.", "ok");
      }),
  );
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** "https://www.jobs.example.com/apply" → "www.jobs.example.com" */
export function hostFromInput(raw: string): string {
  const t = raw.trim().toLowerCase();
  if (!t) return "";
  try {
    return new URL(t.includes("://") ? t : `https://${t}`).host;
  } catch {
    return "";
  }
}

$<HTMLFormElement>("siteRuleForm").onsubmit = async (e) => {
  e.preventDefault();
  const host = hostFromInput($("ruleSite").value);
  const text = $<HTMLTextAreaElement>("ruleText").value.trim();
  if (!host || !text) return status("rulesStatus", "Enter a site and its rules.", "err");
  siteRules[host] = text.slice(0, 2000);
  await saveSettings({ siteRules });
  $("ruleSite").value = "";
  $<HTMLTextAreaElement>("ruleText").value = "";
  renderSiteRules();
  status("rulesStatus", `Saved rules for ${host}.`, "ok");
};

$("saveRules").onclick = async () => {
  await saveSettings({ userRules: $<HTMLTextAreaElement>("userRules").value.slice(0, 4000), siteRules });
  status("rulesStatus", "Rules saved.", "ok");
};

// ---------- Listening ----------

function showSpeech() {
  const server = radio("speechEngine") === "server";
  $("speechServerFields").hidden = !server;
  $("speechModelField").hidden = server;
}
document.querySelectorAll<HTMLInputElement>('input[name="speechEngine"]').forEach((r) => (r.onchange = showSpeech));

$("saveSpeech").onclick = async () => {
  await saveSettings({
    speechEngine: radio("speechEngine") === "server" ? "server" : "browser",
    speechModel: $<HTMLSelectElement>("speechModel").value,
    speechLanguage: $<HTMLSelectElement>("speechLanguage").value,
    speechUrl: $("speechUrl").value.trim(),
    speechServerModel: $("speechServerModel").value.trim(),
  });
  status("speechStatus", "Saved.", "ok");
};

$("testKey").onclick = async () => {
  const btn = $<HTMLButtonElement>("testKey");
  btn.disabled = true;
  status("keyStatus", "Testing…");
  try {
    const settings = { ...(await getSettings()), ...aiForm() } as Settings;
    const client = makeModelClient(settings);
    await client.create({ system: "You are a connection test.", messages: [{ role: "user", content: "Reply with the word OK." }], maxTokens: 64, effort: "low" });
    status("keyStatus", client.local ? `Connected to ${settings.localModel}. Hepi is ready (free, on this computer).` : "Connected. Hepi is ready.", "ok");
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
    const data = await toBase64(file);
    if (!usesClaude(settings)) {
      $<HTMLTextAreaElement>("cvText").value = await pdfTextLocally(base64ToBytes(data));
      status("cvStatus", "Done (read on this computer). Check the text, then press Save profile.", "ok");
      return;
    }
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
  const guideIntervalSec = Number($<HTMLSelectElement>("guideInterval").value) || 30;
  const theme = $<HTMLSelectElement>("theme").value as Settings["theme"];
  await saveSettings({ mode, disabledSites, guideIntervalSec, theme, reduceTransparency: $("reduceTransparency").checked });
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
  if (!confirm("Delete your API key, profile, documents, saved answers and activity log from Hepi? This can't be undone.")) return;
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

// ---------- Look ----------

function applyTheme(theme: Settings["theme"]) {
  const mq = matchMedia("(prefers-color-scheme: dark)");
  const set = () => (document.documentElement.dataset.theme = theme === "dark" || (theme === "system" && mq.matches) ? "dark" : "light");
  set();
  mq.onchange = theme === "system" ? set : null;
}
void getSettings().then((s) => applyTheme(s.theme));
chrome.storage.onChanged.addListener((c) => {
  if (c.settings?.newValue) applyTheme((c.settings.newValue as Settings).theme ?? "system");
});

// Mark the section being read in the side menu.
const navLinks = new Map(Array.from(document.querySelectorAll<HTMLAnchorElement>("nav a")).map((a) => [a.hash.slice(1), a]));
const seen = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      navLinks.forEach((a, id) => (id === e.target.id ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
    }
  },
  { rootMargin: "-100px 0px -60% 0px" },
);
document.querySelectorAll("main section").forEach((s) => seen.observe(s));
