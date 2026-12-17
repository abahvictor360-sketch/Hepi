// A scripted stand-in for the Claude Messages API, for the desktop end-to-end test.
// It answers with computer-toolset calls, like the real model, using the screenshot size it's sent.
import http from "node:http";

const requests = [];
let n = 0;
const use = (name, input, toolset = true) => ({ type: "tool_use", id: `toolu_${++n}`, name, input, ...(toolset ? { toolset_name: "computer" } : {}) });

/** Width and height of a base64 JPEG, read from its SOF marker. */
export function jpegSize(b64) {
  const b = Buffer.from(b64, "base64");
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    const len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

function firstImage(messages) {
  for (const m of messages) {
    if (typeof m.content === "string") continue;
    for (const b of m.content) if (b.type === "image") return b.source.data;
  }
  return null;
}

function decide(body) {
  const messages = body.messages;
  const first = messages[0].content.find((b) => b.type === "text")?.text ?? "";

  // Guide me: structured JSON about the screen.
  if (body.output_config?.format?.type === "json_schema") {
    return {
      content: [{ type: "text", text: JSON.stringify({
        summary: "A guestbook page asking for your name.",
        prediction: "You'll probably type your name and press Enter.",
        suggestions: [{ text: "Type your name in the box.", goal: "Type my name into the box and press Enter" }],
      }) }],
      stop_reason: "end_turn",
    };
  }

  if (/What's on my screen\?/.test(first)) {
    return { content: [{ type: "text", text: "A guestbook page with a box for your name." }], stop_reason: "end_turn" };
  }

  const turn = messages.filter((m) => m.role === "assistant").length;
  const size = jpegSize(firstImage(messages)) ?? { width: 1280, height: 800 };
  const name = (first.match(/Full name: (.*)/) ?? [])[1]?.trim() ?? "";

  // The latest tool results tell us if the user declined or a rule blocked an action.
  const last = messages[messages.length - 1];
  const blocked = last.role === "user" && Array.isArray(last.content) && last.content.find((b) => b.type === "tool_result" && b.is_error);
  if (blocked) {
    const text = typeof blocked.content === "string" ? blocked.content : "";
    return { content: [use("finish", { summary: `I couldn't do that: ${text}` }, false)], stop_reason: "tool_use" };
  }

  if (turn === 0) {
    return {
      content: [
        { type: "thinking", thinking: "I'll click the name box first.", signature: "sig" },
        use("left_click", { coordinate: [Math.round(size.width / 2), Math.round(size.height / 2)] }),
      ],
      stop_reason: "tool_use",
    };
  }
  if (turn === 1) {
    return { content: [use("type", { text: name }), use("key", { text: "Return" })], stop_reason: "tool_use" };
  }
  return { content: [use("finish", { summary: `I typed ${name} and pressed Enter.` }, false)], stop_reason: "tool_use" };
}

export function startFakeClaude() {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      requests.push({ headers: req.headers, body });
      const key = req.headers["x-api-key"] ?? (req.headers.authorization ?? "").replace(/^Bearer /, "");
      if (key !== "test-key") {
        res.writeHead(401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
      }
      let out;
      try {
        out = decide(body);
      } catch (e) {
        console.error("fake-claude error", e);
        res.writeHead(500);
        return res.end();
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: `msg_${Date.now()}`, type: "message", role: "assistant", model: body.model, stop_sequence: null,
        usage: { input_tokens: 3000, output_tokens: 120, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        ...out,
      }));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}`, requests })));
}
