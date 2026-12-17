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
import { DOCUMENT_KINDS } from "../shared/types";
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
  $("apiBaseUrl").value = settings.apiBaseUrl;
  document.querySelectorAll<HTMLInputElement>('input[name="mode"]').forEach((r) => (r.checked = r.value === settings.mode));
  $<HTMLTextAreaElement>("disabledSites").value = settings.disabledSites.join("\n");
  $<HTMLSelectElement>("guideInterval").value = String(settings.guideIntervalSec);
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
      if (!settings.apiKey) throw new Error("Save your API key first, so Hepi can read the PDF.");
      text = await readPdfText(settings, data);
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
  const guideIntervalSec = Number($<HTMLSelectElement>("guideInterval").value) || 30;
  await saveSettings({ mode, disabledSites, guideIntervalSec });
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
