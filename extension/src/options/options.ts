// Settings page logic.
import { getSpend, money } from "../shared/budget";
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
  getRecipes,
  setRecipes,
  getApplications,
  setApplications,
} from "../shared/storage";
import { STATUSES, STATUS_LABEL, summary as appSummary, needsFollowUp, newApplication, toCsv, update as updateApplication, upsert as upsertApplication, type AppStatus } from "../shared/applications";
import { MAX_DOC_BYTES, base64ToBytes, docxText, formatOf, newDocId, sizeLabel } from "../shared/docs";
import { DOCUMENT_KINDS, SPEECH_MODELS } from "../shared/types";
import { isReady, listCloudModels, listLocalModels, makeModelClient, pullOllamaModel } from "../background/providers";
import { appStatus, setupFromApp, wakeApp } from "../background/app-link";
import { Steps } from "./steps";
import { activateLicense, paywallPossible, planState, removeLicense, tasksUsedToday } from "../background/plan";
import { FEATURES } from "../shared/plan";
import { CLOUD_SERVICES, OFFLINE_MODELS, cloudService, guessService, modelFor, shortName } from "../shared/catalog";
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
  cloudKeys = { ...(settings.cloudKeys ?? {}) };
  $<HTMLSelectElement>("cloudService").innerHTML = CLOUD_SERVICES.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  $<HTMLSelectElement>("cloudService").value = cloudService(settings.cloudService).id;
  shownService = cloudService(settings.cloudService).id;
  $("cloudUrl").value = settings.cloudUrl;
  $("cloudModel").value = modelFor(settings.cloudService, settings.cloudModel);
  $("cloudVision").checked = settings.cloudVision;
  showService();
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
  $<HTMLInputElement>("taskBudget").value = String(settings.taskBudgetUsd ?? 1);
  $<HTMLInputElement>("monthlyBudget").value = String(settings.monthlyBudgetUsd ?? 0);
  void getSpend().then((s) => ($("monthSpend").textContent = money(s.usd)));
  $<HTMLInputElement>("memoryOn").checked = settings.memory !== false;
  void renderMemory();
  $<HTMLSelectElement>("theme").value = settings.theme;
  $<HTMLSelectElement>("searchEngine").value = settings.searchEngine ?? "duckduckgo";
  $<HTMLInputElement>("searchUrl").value = settings.searchUrl ?? "";
  const showSearchUrl = () => ($("searchUrlField").hidden = $<HTMLSelectElement>("searchEngine").value !== "custom");
  showSearchUrl();
  $("searchEngine").addEventListener("change", showSearchUrl);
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
    if (d.data) {
      const get = document.createElement("button");
      get.className = "btn";
      get.type = "button";
      get.textContent = "Download";
      get.setAttribute("aria-label", `Download ${d.name}`);
      get.onclick = () => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([base64ToBytes(d.data) as Uint8Array<ArrayBuffer>], { type: d.mime || "application/octet-stream" }));
        a.download = d.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      };
      actions.append(get);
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
  const p = radio("provider") || "claude";
  $("claudeBox").hidden = p !== "claude";
  $("localBox").hidden = p !== "local";
  $("cloudBox").hidden = p !== "cloud";
  if (p === "local") void refreshCatalog();
}
document.querySelectorAll<HTMLInputElement>('input[name="provider"]').forEach((r) => (r.onchange = showProvider));

function aiForm(): Partial<Settings> {
  return {
    provider: (["local", "cloud"].includes(radio("provider")) ? radio("provider") : "claude") as Settings["provider"],
    cloudService: $<HTMLSelectElement>("cloudService").value,
    cloudKeys: currentCloudKeys(),
    cloudModel: $("cloudModel").value.trim(),
    cloudUrl: $("cloudUrl").value.trim(),
    cloudVision: $("cloudVision").checked,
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
  void refreshCatalog();
};

// ---------- Free offline models: catalogue and one-click install ----------

let installed: string[] = [];
let downloading: AbortController | null = null;

const sameModel = (a: string, b: string) => a.replace(/:latest$/, "") === b.replace(/:latest$/, "");
const gb = (n: number) => `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0)} GB`;

async function refreshCatalog() {
  const ollama = $<HTMLSelectElement>("localKind").value === "ollama";
  $("catalog").hidden = !ollama;
  $("otherAppHint").hidden = ollama;
  if (!ollama) return ($("ollamaMissing").hidden = true);
  try {
    installed = await listLocalModels({ ...(await getSettings()), ...aiForm(), localKind: "ollama" } as Settings);
    $("ollamaMissing").hidden = true;
  } catch {
    installed = [];
    $("ollamaMissing").hidden = false;
  }
  $("localModels").innerHTML = installed.map((m) => `<option value="${escapeHtml(m)}"></option>`).join("");
  renderCatalog();
}

function renderCatalog() {
  const current = $("localModel").value.trim();
  const list = $("offlineList");
  list.innerHTML = "";
  for (const m of OFFLINE_MODELS) {
    const have = installed.some((i) => sameModel(i, m.id));
    const inUse = have && sameModel(current, m.id);
    const li = document.createElement("li");
    li.className = inUse ? "current" : "";
    li.dataset.model = m.id;
    const nameId = `m-${m.id.replace(/[^a-z0-9]/gi, "-")}`;
    li.innerHTML = `
      <div class="name" id="${nameId}">${escapeHtml(m.name)}
        ${m.recommended ? '<span class="tag">Recommended</span>' : ""}
        ${m.vision ? '<span class="tag plain">Sees screenshots</span>' : ""}
        ${inUse ? '<span class="tag">In use</span>' : have ? '<span class="tag plain">Installed</span>' : ""}</div>
      <div class="about">${escapeHtml(m.about)}</div>
      <div class="meta">Download about ${m.download} · best with ${m.memory} memory or more · <code>${escapeHtml(m.id)}</code></div>
      <div class="actions"></div>
      <div class="pull" hidden></div>`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn${inUse ? "" : " primary"}`;
    btn.textContent = inUse ? "In use" : have ? "Use" : "Install";
    btn.disabled = inUse || (Boolean(downloading) && !have);
    btn.setAttribute("aria-describedby", nameId);
    btn.onclick = () => (have ? useModel(m.id, m.vision) : installModel(m.id, m.vision, li.querySelector<HTMLElement>(".pull")!, btn));
    li.querySelector(".actions")!.append(btn);
    list.append(li);
  }
}

async function useModel(id: string, vision: boolean | null) {
  $("localModel").value = id;
  if (vision !== null) $("localVision").checked = vision;
  document.querySelectorAll<HTMLInputElement>('input[name="provider"]').forEach((r) => (r.checked = r.value === "local"));
  $<HTMLSelectElement>("localKind").value = "ollama";
  await saveSettings(aiForm());
  status("keyStatus", `Hepi now uses ${id}, free and offline on this computer.`, "ok");
  if (!installed.some((i) => sameModel(i, id))) installed.push(id);
  renderCatalog();
}

async function installModel(id: string, vision: boolean | null, box: HTMLElement, btn: HTMLButtonElement) {
  if (downloading) return;
  downloading = new AbortController();
  document.querySelectorAll<HTMLButtonElement>("#offlineList .btn.primary, #pullCustom").forEach((b) => b !== btn && (b.disabled = true));
  btn.textContent = "Cancel";
  btn.classList.remove("primary");
  btn.onclick = () => downloading?.abort();
  box.hidden = false;
  box.innerHTML = `<progress max="100" aria-label="Downloading ${escapeHtml(id)}"></progress><span role="status">Starting download…</span>`;
  const bar = box.querySelector("progress")!;
  const text = box.querySelector("span")!;
  let lastSaid = -10;
  try {
    const settings = { ...(await getSettings()), ...aiForm(), localKind: "ollama" } as Settings;
    await pullOllamaModel(
      settings,
      id,
      (p) => {
        if (p.total) {
          const pct = Math.floor((p.completed / p.total) * 100);
          bar.value = pct;
          // Update the spoken status every 10%, not on every chunk.
          if (pct >= lastSaid + 10 || pct === 100) {
            lastSaid = pct;
            text.textContent = `Downloading ${pct}% (${gb(p.completed)} of ${gb(p.total)}). Keep this page open.`;
          }
        } else if (p.status) {
          bar.removeAttribute("value");
          text.textContent = p.status.startsWith("verifying") || p.status.startsWith("writing") ? "Almost done…" : "Preparing…";
        }
      },
      downloading.signal,
    );
    downloading = null;
    await useModel(id, vision);
    if (box.id === "customProgress") box.textContent = `Installed ${id}. Hepi is using it now.`;
  } catch (e) {
    const cancelled = (e as Error).name === "AbortError";
    downloading = null;
    renderCatalog();
    const msg = cancelled ? "Download cancelled. Start it again any time; it carries on where it left off." : friendlyError(e);
    status("keyStatus", msg, cancelled ? "" : "err");
    if (box.id === "customProgress") box.textContent = msg;
  } finally {
    $<HTMLButtonElement>("pullCustom").disabled = false;
    if (box.id === "customProgress") {
      $<HTMLButtonElement>("pullCustom").textContent = "Download and use";
      $<HTMLButtonElement>("pullCustom").onclick = pullCustom;
    }
  }
}

function pullCustom() {
  const id = $("customPull").value.trim().replace(/^ollama (pull|run) /, "");
  if (!/^[\w.\-/:]+$/.test(id)) return status("keyStatus", "Type a model name, for example phi4-mini or hf.co/user/repo.", "err");
  void installModel(id, null, $("customProgress"), $<HTMLButtonElement>("pullCustom"));
}
$<HTMLButtonElement>("pullCustom").onclick = pullCustom;
$("checkOllama").onclick = () => void refreshCatalog();
$("localModel").addEventListener("change", renderCatalog);

// ---------- Other AI services ----------

let cloudKeys: Record<string, string> = {};
let shownService = "openai";

function currentCloudKeys(): Record<string, string> {
  const key = $("cloudKey").value.trim();
  const next = { ...cloudKeys };
  if (key) next[shownService] = key;
  else delete next[shownService];
  return next;
}

function showService() {
  const svc = cloudService($<HTMLSelectElement>("cloudService").value);
  shownService = svc.id;
  $("cloudNote").textContent = svc.note;
  $("cloudUrlField").hidden = svc.id !== "custom";
  $("cloudKeyLabel").textContent = svc.id === "custom" ? "API key (if it needs one)" : `${shortName(svc)} API key`;
  $("cloudKey").value = cloudKeys[svc.id] ?? "";
  $("cloudKey").placeholder = svc.keyHint;
  $("cloudKeyHint").textContent =
    svc.id === "custom"
      ? "Your key is sent only to the address above."
      : `Create a key at ${svc.keyPage}. It's stored only in this browser and sent only to ${shortName(svc)}.`;
  $("cloudModels").innerHTML = svc.models.map((m) => `<option value="${escapeHtml(m)}"></option>`).join("");
  $("cloudModel").placeholder = svc.models[0] ? `e.g. ${svc.models[0]}` : "model name";
}

$<HTMLSelectElement>("cloudService").onchange = () => {
  cloudKeys = currentCloudKeys();
  const prev = cloudService(shownService);
  showService();
  const svc = cloudService(shownService);
  // Swap in this service's suggested model unless the user typed their own.
  const model = $("cloudModel");
  if (!model.value || prev.models.includes(model.value)) model.value = svc.models[0] ?? "";
  $("cloudVision").checked = svc.vision;
};

// Paste any key: Hepi recognises the service and fills in its address and a model.
function switchToService(id: string) {
  const sel = $<HTMLSelectElement>("cloudService");
  if (sel.value === id) return false;
  const key = $("cloudKey").value;
  $("cloudKey").value = "";
  cloudKeys = currentCloudKeys();
  sel.value = id;
  sel.dispatchEvent(new Event("change"));
  $("cloudKey").value = key;
  return true;
}

$("cloudKey").addEventListener("input", () => {
  const guess = guessService($("cloudKey").value, shownService);
  if (guess === "claude") {
    const key = $("cloudKey").value.trim();
    $("cloudKey").value = "";
    $("apiKey").value = key;
    document.querySelectorAll<HTMLInputElement>('input[name="provider"]').forEach((r) => (r.checked = r.value === "claude"));
    showProvider();
    status("keyStatus", "That's a Claude key, so Hepi will use Claude. Press Save.", "ok");
  } else if (guess && guess !== shownService && shownService !== "custom" && switchToService(guess)) {
    status("keyStatus", `That's a ${shortName(cloudService(guess))} key, so Hepi switched to ${shortName(cloudService(guess))}. Press Save.`, "ok");
  }
});

$("apiKey").addEventListener("input", () => {
  const guess = guessService($("apiKey").value);
  if (!guess || guess === "claude") return;
  const key = $("apiKey").value.trim();
  $("apiKey").value = "";
  document.querySelectorAll<HTMLInputElement>('input[name="provider"]').forEach((r) => (r.checked = r.value === "cloud"));
  showProvider();
  $("cloudKey").value = "";
  switchToService(guess);
  $("cloudKey").value = key;
  status("keyStatus", `That's a ${shortName(cloudService(guess))} key, not a Claude key, so Hepi switched to ${shortName(cloudService(guess))}. Press Save.`, "ok");
});

$("toggleCloudKey").onclick = () => {
  const input = $("cloudKey");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("toggleCloudKey").textContent = show ? "Hide" : "Show";
  $("toggleCloudKey").setAttribute("aria-pressed", String(show));
};

$("findCloudModels").onclick = async () => {
  status("keyStatus", "Asking the service for its models…");
  try {
    const models = await listCloudModels({ ...(await getSettings()), ...aiForm() } as Settings);
    const svc = cloudService(shownService);
    const ordered = [...svc.models.filter((m) => models.includes(m)), ...models.filter((m) => !svc.models.includes(m))];
    $("cloudModels").innerHTML = ordered.map((m) => `<option value="${escapeHtml(m)}"></option>`).join("");
    if (!$("cloudModel").value && ordered[0]) $("cloudModel").value = ordered[0];
    status("keyStatus", models.length ? `Found ${models.length} models. Click the Model box to pick one.` : "The service didn't list any models.", models.length ? "ok" : "err");
  } catch (e) {
    status("keyStatus", friendlyError(e), "err");
  }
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
  const form = aiForm();
  cloudKeys = form.cloudKeys ?? {};
  await saveSettings(form);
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
    status(
      "keyStatus",
      client.local
        ? `Connected to ${settings.localModel}. Hepi is ready (free, on this computer).`
        : settings.provider === "cloud"
          ? `Connected to ${client.label}. Hepi is ready.`
          : "Connected. Hepi is ready.",
      "ok",
    );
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
  const searchEngine = $<HTMLSelectElement>("searchEngine").value as Settings["searchEngine"];
  const searchUrl = $<HTMLInputElement>("searchUrl").value.trim();
  if (searchEngine === "custom" && !/^https?:\/\/.+%s/.test(searchUrl)) {
    $("controlStatus").textContent = "Add a search address with %s where the words go.";
    $("searchUrl").focus();
    return;
  }
  const budget = (id: string) => Math.max(0, Math.round((Number($<HTMLInputElement>(id).value) || 0) * 100) / 100);
  await saveSettings({
    mode,
    disabledSites,
    guideIntervalSec,
    theme,
    searchEngine,
    searchUrl,
    reduceTransparency: $("reduceTransparency").checked,
    taskBudgetUsd: budget("taskBudget"),
    monthlyBudgetUsd: budget("monthlyBudget"),
    memory: $<HTMLInputElement>("memoryOn").checked,
  });
  status("controlStatus", "Saved. Reload open pages for site changes to apply.", "ok");
};

/** Hepi Pro: shown only in builds that can have a paywall (the developer built in their key). */
async function renderPlan() {
  if (!paywallPossible()) return;
  $("plan").hidden = false;
  $("planNav").hidden = false;
  const st = await planState();
  const used = await tasksUsedToday();
  const locked = st.locked.map((f) => FEATURES[f]).join("; ");
  $("planStatus").textContent = !st.paywall
    ? "Everything in Hepi is included for everyone right now."
    : st.pro
      ? `You have Hepi Pro${st.license?.label ? ` (${st.license.label})` : ""}${st.license?.expires ? `, until ${new Date(st.license.expires * 1000).toLocaleDateString()}` : ""}. Everything is included.`
      : `You're on the free plan${st.freeTasksPerDay ? `: ${used} of ${st.freeTasksPerDay} tasks used today` : ""}.${locked ? ` Pro adds: ${locked}.` : ""}${st.message ? ` ${st.message}` : ""}${st.licenseProblem ? ` ${st.licenseProblem}` : ""}`;
  $("removeLicense").hidden = !st.license;
  const buy = $<HTMLAnchorElement>("buyPro");
  buy.hidden = !st.paywall || st.pro || !st.buyUrl;
  if (st.buyUrl) buy.href = st.buyUrl;
}
$("activateLicense").onclick = async () => {
  const problem = await activateLicense($<HTMLTextAreaElement>("licenseKey").value);
  status("licenseStatus", problem ?? "Licence key saved.", problem ? "err" : "ok");
  if (!problem) $<HTMLTextAreaElement>("licenseKey").value = "";
  await renderPlan();
};
$("removeLicense").onclick = async () => {
  await removeLicense();
  status("licenseStatus", "Licence key removed from this browser.", "ok");
  await renderPlan();
};
void renderPlan();

// ---------- Job applications ----------

async function renderApplications() {
  const all = await getApplications();
  $("appSummary").textContent = appSummary(all);
  const filter = $<HTMLSelectElement>("appFilter").value;
  const shown = all.filter((a) => filter === "all" || (filter === "followup" ? needsFollowUp(a) : a.status === filter));
  const list = $("appList");
  list.replaceChildren();
  if (!shown.length && all.length) list.innerHTML = `<li class="muted">Nothing here with this filter.</li>`;
  for (const a of shown) {
    const li = document.createElement("li");
    const title = [a.role, a.company].filter(Boolean).join(" at ") || a.url || "Application";
    const safeUrl = /^https?:\/\//.test(a.url) ? a.url : "";
    li.innerHTML = `
      <div class="head">
        <span class="q">${safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a>` : escapeHtml(title)}</span>
        <span class="meta">${a.status === "saved" ? "Saved" : "Applied"} ${new Date(a.appliedAt).toLocaleDateString()}${a.source === "hepi" ? " by Hepi" : ""}${needsFollowUp(a) ? ` · <span class="badge">Follow up</span>` : ""}</span>
      </div>
      <div class="controls">
        <select aria-label="Status of ${escapeHtml(title)}" data-status="${escapeHtml(a.id)}">${STATUSES.map((s) => `<option value="${s}" ${s === a.status ? "selected" : ""}>${STATUS_LABEL[s]}</option>`).join("")}</select>
        <button type="button" class="btn" data-remove="${escapeHtml(a.id)}" aria-label="Remove ${escapeHtml(title)}">Remove</button>
      </div>
      <textarea aria-label="Notes for ${escapeHtml(title)}" placeholder="Notes: interview date, contact, salary…" data-notes="${escapeHtml(a.id)}"></textarea>`;
    li.querySelector("textarea")!.value = a.notes;
    list.append(li);
  }
}
$("appFilter").onchange = () => void renderApplications();
$("appList").addEventListener("change", async (e) => {
  const t = e.target as HTMLElement;
  if (t instanceof HTMLSelectElement && t.dataset.status) {
    await setApplications(updateApplication(await getApplications(), t.dataset.status, { status: t.value as AppStatus }));
    await renderApplications();
  } else if (t instanceof HTMLTextAreaElement && t.dataset.notes) {
    await setApplications(updateApplication(await getApplications(), t.dataset.notes, { notes: t.value }));
  }
});
$("appList").addEventListener("click", async (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>("[data-remove]")?.dataset.remove;
  if (!id || !confirm("Remove this application from your list?")) return;
  await setApplications((await getApplications()).filter((a) => a.id !== id));
  await renderApplications();
});
$("appForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const company = $<HTMLInputElement>("appCompany").value;
  const role = $<HTMLInputElement>("appRole").value;
  const url = $<HTMLInputElement>("appUrl").value.trim();
  if (!company.trim() && !role.trim()) return status("appFormStatus", "Add the company or the job title.", "err");
  if (url && !/^https?:\/\//.test(url)) return status("appFormStatus", "The link should start with https://", "err");
  await setApplications(upsertApplication(await getApplications(), newApplication({ company, role, url, source: "you" })));
  ($("appForm") as HTMLFormElement).reset();
  status("appFormStatus", "Added.", "ok");
  await renderApplications();
});
$("exportApps").onclick = async () => {
  const blob = new Blob([toCsv(await getApplications())], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `hepi-applications-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
void renderApplications();
chrome.storage.onChanged.addListener((changes) => {
  if (changes.applications && !(document.activeElement instanceof HTMLTextAreaElement)) void renderApplications();
});

/** What Hepi remembers, one line per site and request, each with Forget. */
async function renderMemory() {
  const list = await getRecipes();
  $("memoryList").innerHTML = list.length
    ? list
        .map(
          (r) =>
            `<li><span><strong>${escapeHtml(r.host)}</strong>: ${escapeHtml(r.goal.slice(0, 120))} <span class="muted">(${r.steps.length} steps, repeated ${r.uses} time${r.uses === 1 ? "" : "s"})</span></span> <button type="button" class="btn" data-forget="${escapeHtml(r.id)}" aria-label="Forget: ${escapeHtml(r.goal.slice(0, 60))}">Forget</button></li>`,
        )
        .join("")
    : `<li class="muted">Nothing yet. Tasks Hepi finishes are remembered here.</li>`;
  $("forgetAll").hidden = !list.length;
}
$("memoryList").onclick = async (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>("[data-forget]")?.dataset.forget;
  if (!id) return;
  await setRecipes((await getRecipes()).filter((r) => r.id !== id));
  await renderMemory();
};
$("forgetAll").onclick = async () => {
  if (!confirm("Forget how every task was done? Hepi will use the AI for them next time.")) return;
  await setRecipes([]);
  await renderMemory();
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

// ---------- One section at a time, and the guided setup for new users ----------

const steps = new Steps({
  onTourEnd: async () => {
    await saveSettings({ onboarded: true });
  },
});
void getSettings().then((s) => {
  // New here and no AI set up yet: walk through setup step by step.
  if (!s.onboarded && !isReady(s) && !location.hash) steps.startTour();
  else steps.open();
});

// ---------- Hepi app (desktop) ----------

async function checkApp(wake = false) {
  const box = $("appStatus");
  box.textContent = "Checking for the Hepi app…";
  const s = wake ? await wakeApp() : await appStatus();
  $("appSetup").hidden = !s.running;
  box.textContent = s.running
    ? `Connected to the Hepi app${s.version ? ` (version ${s.version})` : ""}. Hepi can ask it to do things on your computer.`
    : s.installed
      ? "The Hepi app is installed but not running. Start it, or press Check again and Hepi will open it."
      : "The Hepi app isn't installed. That's fine: Hepi works on its own in the browser. Install the app if you want help with the rest of your computer too.";
}
$("checkApp").onclick = () => void checkApp(true);
$("appSetup").onclick = async () => {
  const st = $("appSetupStatus");
  st.textContent = "The Hepi app is asking you to confirm. Check its window.";
  const r = await setupFromApp();
  if (!r.ok) {
    st.textContent = r.message ?? "Nothing was shared.";
    return;
  }
  if (r.profile) {
    const current = await getProfile();
    const merged = { ...current };
    for (const [k, v] of Object.entries(r.profile)) if (typeof v === "string" && v.trim() && k in current) (merged as Record<string, unknown>)[k] = v;
    await saveProfile(merged);
  }
  if (r.claudeKey) await saveSettings({ apiKey: r.claudeKey, provider: "claude" });
  st.textContent = `Done: ${[r.profile ? "profile" : "", r.claudeKey ? "Claude key" : ""].filter(Boolean).join(" and ") || "nothing new"} copied from the app. Reloading…`;
  setTimeout(() => location.reload(), 1200);
};
void checkApp();

// About: show the installed version.
{
  const v = document.getElementById("aboutVersion");
  if (v) v.textContent = chrome.runtime.getManifest().version;
}
