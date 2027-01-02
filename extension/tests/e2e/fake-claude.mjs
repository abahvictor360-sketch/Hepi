// A scripted stand-in for the Claude Messages API, used only by the end-to-end test.
// It reads the page snapshot Hepi sends and answers with tool calls, like the real model would.
import http from "node:http";

const requests = [];

function elementsOf(pageText) {
  // Lines look like:  [e12] text "Full name" required value="…"   (or [f3:e12] inside an embedded frame)
  const out = [];
  for (const line of pageText.split("\n")) {
    const m = line.match(/^\s+\[((?:f\d+:)?e\d+)\] (\w+) "([^"]*)"/);
    if (m) out.push({ id: m[1], kind: m[2], label: m[3], line });
  }
  return out;
}

function lastPage(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const c = messages[i].content;
    const blocks = typeof c === "string" ? [{ type: "text", text: c }] : c;
    for (let j = blocks.length - 1; j >= 0; j--) {
      const b = blocks[j];
      if (b.type === "text" && b.text.includes("<page>")) return b.text.split("<page>").pop().split("</page>")[0];
    }
  }
  return "";
}

function toolResultFor(messages, toolName) {
  const ids = new Map();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const b of m.content) if (b.type === "tool_use" && b.name === toolName) ids.set(b.id, true);
  }
  for (const m of messages) {
    if (m.role !== "user" || typeof m.content === "string") continue;
    for (const b of m.content) if (b.type === "tool_result" && ids.has(b.tool_use_id)) return typeof b.content === "string" ? b.content : "";
  }
  return null;
}

let n = 0;
const use = (name, input) => ({ type: "tool_use", id: `toolu_${++n}`, name, input });

// "Guide me" requests ask for JSON output; answer with a summary and suggestions.
function guide(body) {
  const text = body.messages[0].content.find((b) => b.type === "text")?.text ?? "";
  const els = elementsOf(text);
  const next = els.find((e) => e.kind === "button");
  const json = {
    summary: /Application received/.test(text) ? "Your application was received. There's nothing more to fill in here." : "This is a job application form.",
    prediction: "You'll probably get a confirmation email soon.",
    suggestions: [
      { text: "Check your email for a confirmation.", element_id: "", goal: "" },
      ...(next ? [{ text: `Press "${next.label}" when you're ready.`, element_id: next.id, goal: "" }] : []),
    ],
  };
  return { content: [{ type: "text", text: JSON.stringify(json) }], stop_reason: "end_turn" };
}

function decide(body) {
  if (body.output_config?.format?.type === "json_schema") return guide(body);
  const messages = body.messages;
  const page = lastPage(messages);
  const els = elementsOf(page);
  const find = (label) => els.find((e) => e.label.toLowerCase().includes(label.toLowerCase()));
  const profile = messages[0].content[0].text;
  const prof = (k) => (profile.match(new RegExp(`${k}: (.*)`)) ?? [])[1]?.trim() ?? "";

  // A plain question about the page: answer with text only.
  if (/What is on this page\?/.test(profile) && messages.length === 1) {
    return { content: [{ type: "text", text: "This is a job application form for a Junior Developer role." }], stop_reason: "end_turn" };
  }

  // "Tailor my CV to this job": write the CV, then attach the saved PDF to the upload field.
  if (/tailor my CV to it/.test(profile)) {
    const made = toolResultFor(messages, "make_cv");
    if (made === null) {
      return {
        content: [
          { type: "text", text: "I've read the job description. Here's your CV, tailored to it." },
          use("make_cv", {
            kind: "tailored",
            job_title: "Junior Developer",
            company: "Example Jobs",
            headline: "Junior developer who builds and tests web forms",
            summary: "Self-taught developer with a computer science degree, comfortable with JavaScript and testing.",
            sections: [
              { title: "Experience", entries: [{ heading: "Support Agent", subheading: "Acme Ltd, Lagos", dates: "2020 – 2024", bullets: ["Built small scripts to speed up ticket handling"] }] },
              { title: "Education", entries: [{ heading: "BSc Computer Science", subheading: "University of Lagos", dates: "2015 – 2019", bullets: [] }] },
            ],
            skills: ["JavaScript", "Testing"],
            changes: "Put your scripting work first and moved JavaScript to the top of your skills, because the job asks for both.",
          }),
        ],
        stop_reason: "tool_use",
      };
    }
    const doc = made.match(/document_id (doc_\w+)/)?.[1];
    if (doc && toolResultFor(messages, "attach_document") === null) {
      return { content: [use("attach_document", { element_id: find("Upload your CV").id, document_id: doc })], stop_reason: "tool_use" };
    }
    return { content: [use("finish", { summary: doc ? "Your tailored CV is attached. Nothing was submitted." : "I didn't save the CV." })], stop_reason: "tool_use" };
  }

  if (/Step 1 of 3/.test(page)) {
    return {
      content: [
        { type: "text", text: "I'll fill in your personal details." },
        use("fill_field", { element_id: find("Full name").id, text: prof("Full name"), ai_written: false }),
        use("fill_field", { element_id: find("Email").id, text: prof("Email"), ai_written: false }),
        use("fill_field", { element_id: find("Phone").id, text: prof("Phone"), ai_written: false }),
        use("select_option", { element_id: find("Country").id, option: prof("Country") }),
        ...(/<site_notes/.test(profile) ? [] : [use("remember_site_note", { note: "Country is a searchable dropdown: type the name, then pick it from the list." })]),
        use("click", { element_id: find("Next").id }),
      ],
      stop_reason: "tool_use",
    };
  }

  if (/Step 2 of 3/.test(page)) {
    const salary = toolResultFor(messages, "ask_user");
    if (salary === null) {
      return { content: [use("ask_user", { question: "What is your expected salary?" })], stop_reason: "tool_use" };
    }
    const doc = profile.match(/<document id="(doc_\w+)" kind="CV"/)?.[1];
    if (doc && toolResultFor(messages, "attach_document") === null) {
      return { content: [use("attach_document", { element_id: find("Upload your CV").id, document_id: doc })], stop_reason: "tool_use" };
    }
    if (!doc && toolResultFor(messages, "request_upload") === null) {
      return { content: [use("request_upload", { element_id: find("Upload your CV").id, what: "your CV (PDF)" })], stop_reason: "tool_use" };
    }
    return {
      content: [
        use("select_option", { element_id: find("Years of experience").id, option: "1 to 3 years" }),
        use("fill_field", {
          element_id: find("Why do you want").id,
          text: "I enjoy building practical JavaScript tools, and Acme's focus on helping small businesses matches my experience supporting customers.",
          ai_written: true,
        }),
        use("set_checked", { element_id: els.find((e) => e.kind === "radio" && e.label === "Yes").id, checked: true }),
        use("fill_field", { element_id: find("Expected salary").id, text: salary, ai_written: false }),
        use("click", { element_id: find("Next").id }),
      ],
      stop_reason: "tool_use",
    };
  }

  if (/Step 3 of 3/.test(page)) {
    return {
      content: [
        use("set_checked", { element_id: find("I agree").id, checked: true }),
        use("click", { element_id: find("Submit application").id }),
      ],
      stop_reason: "tool_use",
    };
  }

  if (/Application received/.test(page)) {
    return { content: [use("finish", { summary: "Your application was submitted. Nice work!" })], stop_reason: "tool_use" };
  }

  return { content: [use("finish", { summary: "I wasn't sure what to do on this page." })], stop_reason: "tool_use" };
}

export function startFakeClaude(port = 0) {
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    if (req.method === "OPTIONS") return res.end();
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      requests.push({ headers: req.headers, body });
      if (process.env.HEPI_DEBUG) console.log("fake-claude", req.url, req.headers["x-api-key"], req.headers.authorization);
      const key = req.headers["x-api-key"] ?? (req.headers.authorization ?? "").replace(/^Bearer /, "");
      if (key !== "test-key") {
        res.writeHead(401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
      }
      const out = decide(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: `msg_${Date.now()}`,
          type: "message",
          role: "assistant",
          model: body.model,
          stop_sequence: null,
          usage: { input_tokens: 2000, output_tokens: 150, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          ...out,
        }),
      );
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}`, requests })));
}
