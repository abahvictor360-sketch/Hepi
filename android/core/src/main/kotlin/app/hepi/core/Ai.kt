package app.hepi.core

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

// ---------- Messages, in one shape for every AI service ----------

sealed class Block {
    data class Text(val text: String) : Block()
    data class ToolUse(val id: String, val name: String, val input: JSONObject) : Block()
    data class ToolResult(val toolUseId: String, val content: String, val isError: Boolean = false) : Block()
    /** A picture (a screenshot), base64-encoded. */
    data class Image(val mediaType: String, val base64: String) : Block()
}

data class Msg(val role: String, val blocks: List<Block>)

data class Tool(val name: String, val description: String, val schema: JSONObject)

data class AiReply(val blocks: List<Block>, val stopReason: String)

interface AiClient {
    val label: String
    /** Whether the model can look at pictures. */
    val vision: Boolean get() = true
    suspend fun create(system: String, tools: List<Tool>, messages: List<Msg>): AiReply
}

class AiError(message: String) : Exception(message)

/** The services Hepi for Android can use. Same list as the browser extension. */
data class Service(val id: String, val name: String, val url: String, val model: String, val keyPage: String, val openaiStyle: Boolean = false, val vision: Boolean = true)

object Services {
    val ALL = listOf(
        Service("claude", "Claude (Anthropic)", "https://api.anthropic.com", "claude-opus-5-5", "https://console.anthropic.com/settings/keys"),
        Service("openai", "OpenAI", "https://api.openai.com/v1", "gpt-5-mini", "https://platform.openai.com/api-keys", openaiStyle = true),
        Service("gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash", "https://aistudio.google.com/apikey"),
        Service("groq", "Groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b", "https://console.groq.com/keys", vision = false),
        Service("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "openai/gpt-5-mini", "https://openrouter.ai/keys"),
        Service("mistral", "Mistral", "https://api.mistral.ai/v1", "mistral-medium-latest", "https://console.mistral.ai/api-keys"),
        Service("deepseek", "DeepSeek", "https://api.deepseek.com/v1", "deepseek-chat", "https://platform.deepseek.com/api_keys", vision = false),
        Service("xai", "xAI (Grok)", "https://api.x.ai/v1", "grok-4-latest", "https://console.x.ai"),
        Service("custom", "Your own server (e.g. Ollama on your computer)", "", "qwen3:8b", "", vision = false),
    )

    fun byId(id: String): Service = ALL.firstOrNull { it.id == id } ?: ALL[0]

    /** Which service a pasted key belongs to, from its prefix. */
    fun guess(key: String): String? {
        val k = key.trim()
        return when {
            k.startsWith("sk-ant-") -> "claude"
            k.startsWith("sk-or-") -> "openrouter"
            k.startsWith("gsk_") -> "groq"
            k.startsWith("xai-") -> "xai"
            k.startsWith("AIza") -> "gemini"
            k.startsWith("sk-") -> "openai"
            else -> null
        }
    }
}

/** Sends HTTP requests; replaced by a fake in tests. */
fun interface Http {
    fun post(url: String, headers: Map<String, String>, body: String): Pair<Int, String>
}

val RealHttp = Http { url, headers, body ->
    val c = URL(url).openConnection() as HttpURLConnection
    try {
        c.requestMethod = "POST"
        c.connectTimeout = 20_000
        c.readTimeout = 180_000
        c.doOutput = true
        headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
        c.outputStream.use { it.write(body.toByteArray()) }
        val code = c.responseCode
        val stream = if (code in 200..299) c.inputStream else c.errorStream
        code to (stream?.bufferedReader()?.use { it.readText() } ?: "")
    } catch (e: IOException) {
        throw AiError("Couldn't reach ${URL(url).host}. Check your internet connection.")
    } finally {
        c.disconnect()
    }
}

/**
 * Runs a blocking request so that Stop works straight away: the task stops waiting at once, and the
 * request finishes (or times out) on its own thread.
 */
private suspend fun <T> cancellable(block: () -> T): T = kotlinx.coroutines.suspendCancellableCoroutine { cont ->
    val t = kotlin.concurrent.thread(isDaemon = true, name = "hepi-http") {
        val r = runCatching(block)
        if (cont.isActive) r.fold({ cont.resumeWith(Result.success(it)) }, { cont.resumeWith(Result.failure(it)) })
    }
    cont.invokeOnCancellation { t.interrupt() }
}

/** Reads a reply, with a plain message when the server sent something that isn't JSON (a login page, for example). */
private fun json(service: String, text: String): JSONObject = try {
    JSONObject(text)
} catch (e: org.json.JSONException) {
    throw AiError("$service sent back something Hepi couldn't read. Check the address and your internet connection (some Wi-Fi asks you to sign in first).")
}

private fun friendly(service: String, code: Int, body: String): AiError {
    val detail = runCatching { JSONObject(body).optJSONObject("error")?.optString("message") }.getOrNull().orEmpty().take(200)
    return AiError(
        when (code) {
            401, 403 -> "$service didn't accept your key. Check it in Hepi's settings."
            402 -> "Your $service account is out of credit."
            404 -> "$service doesn't know that model. Pick another in settings. $detail".trim()
            429 -> "$service says you've hit a limit. Wait a minute and try again."
            in 500..599 -> "$service is having trouble right now. Try again shortly."
            else -> "$service error ($code): $detail"
        },
    )
}

// ---------- Claude ----------

class ClaudeClient(private val key: String, private val model: String, private val http: Http = RealHttp, private val base: String = "https://api.anthropic.com") : AiClient {
    override val label = model

    override suspend fun create(system: String, tools: List<Tool>, messages: List<Msg>): AiReply {
        val body = JSONObject()
            .put("model", model)
            .put("max_tokens", 8000)
            .put("system", system)
            .put("messages", JSONArray(messages.map { m -> JSONObject().put("role", m.role).put("content", JSONArray(m.blocks.map(::toClaude))) }))
        // Services refuse an empty tool list, so it's left out when there are none (Guide me).
        if (tools.isNotEmpty()) body.put("tools", JSONArray(tools.map { JSONObject().put("name", it.name).put("description", it.description).put("input_schema", it.schema) }))
        val (code, text) = cancellable { http.post("$base/v1/messages", mapOf("x-api-key" to key, "anthropic-version" to "2023-06-01", "content-type" to "application/json"), body.toString()) }
        if (code !in 200..299) throw friendly("Claude", code, text)
        val j = json("Claude", text)
        val out = mutableListOf<Block>()
        val content = j.getJSONArray("content")
        for (i in 0 until content.length()) {
            val b = content.getJSONObject(i)
            when (b.getString("type")) {
                "text" -> out += Block.Text(b.getString("text"))
                "tool_use" -> out += Block.ToolUse(b.getString("id"), b.getString("name"), b.optJSONObject("input") ?: JSONObject())
            }
        }
        return AiReply(out, j.optString("stop_reason", "end_turn"))
    }

    private fun toClaude(b: Block): JSONObject = when (b) {
        is Block.Text -> JSONObject().put("type", "text").put("text", b.text)
        is Block.ToolUse -> JSONObject().put("type", "tool_use").put("id", b.id).put("name", b.name).put("input", b.input)
        is Block.ToolResult -> JSONObject().put("type", "tool_result").put("tool_use_id", b.toolUseId).put("content", b.content).put("is_error", b.isError)
        is Block.Image -> JSONObject().put("type", "image").put("source", JSONObject().put("type", "base64").put("media_type", b.mediaType).put("data", b.base64))
    }
}

// ---------- OpenAI-compatible services ----------

class OpenAiClient(private val service: Service, private val key: String, private val model: String, private val baseUrl: String = service.url, private val http: Http = RealHttp, override val vision: Boolean = service.vision) : AiClient {
    override val label = "$model (${service.name.substringBefore(" (")})"

    override suspend fun create(system: String, tools: List<Tool>, messages: List<Msg>): AiReply {
        val msgs = JSONArray().put(JSONObject().put("role", "system").put("content", system))
        for (m in messages) {
            val texts = m.blocks.filterIsInstance<Block.Text>().joinToString("\n\n") { it.text }
            val uses = m.blocks.filterIsInstance<Block.ToolUse>()
            val results = m.blocks.filterIsInstance<Block.ToolResult>()
            for (r in results) msgs.put(JSONObject().put("role", "tool").put("tool_call_id", r.toolUseId).put("content", (if (r.isError) "Error: " else "") + r.content))
            if (m.role == "assistant") {
                val o = JSONObject().put("role", "assistant").put("content", texts)
                if (uses.isNotEmpty()) o.put("tool_calls", JSONArray(uses.map { JSONObject().put("id", it.id).put("type", "function").put("function", JSONObject().put("name", it.name).put("arguments", it.input.toString())) }))
                msgs.put(o)
            } else {
                val images = m.blocks.filterIsInstance<Block.Image>()
                if (images.isNotEmpty()) {
                    val parts = JSONArray()
                    if (texts.isNotBlank()) parts.put(JSONObject().put("type", "text").put("text", texts))
                    for (im in images) parts.put(JSONObject().put("type", "image_url").put("image_url", JSONObject().put("url", "data:${im.mediaType};base64,${im.base64}")))
                    msgs.put(JSONObject().put("role", "user").put("content", parts))
                } else if (texts.isNotBlank()) {
                    msgs.put(JSONObject().put("role", "user").put("content", texts))
                }
            }
        }
        val body = JSONObject()
            .put("model", model)
            .put("messages", msgs)
        if (tools.isNotEmpty()) body.put("tools", JSONArray(tools.map { JSONObject().put("type", "function").put("function", JSONObject().put("name", it.name).put("description", it.description).put("parameters", it.schema)) }))
        if (service.openaiStyle) body.put("max_completion_tokens", 8000) else body.put("max_tokens", 8000).put("temperature", 0.2)
        val headers = mutableMapOf("content-type" to "application/json")
        if (key.isNotBlank()) headers["authorization"] = "Bearer $key"
        if (service.id == "openrouter") headers["x-title"] = "Hepi"
        val url = "${baseUrl.trimEnd('/')}/chat/completions"
        if (!url.startsWith("http")) throw AiError("Add the address of your AI server in Hepi's settings.")
        val (code, text) = cancellable { http.post(url, headers, body.toString()) }
        if (code !in 200..299) throw friendly(service.name.substringBefore(" ("), code, text)
        val choice = json(service.name.substringBefore(" ("), text).optJSONArray("choices")?.optJSONObject(0)
            ?: throw AiError("${service.name.substringBefore(" (")} sent an empty reply. Try again, or pick another model.")
        val message = choice.getJSONObject("message")
        val out = mutableListOf<Block>()
        val content = message.optString("content", "").takeIf { it != "null" }.orEmpty()
        if (content.isNotBlank()) out += Block.Text(content)
        val calls = message.optJSONArray("tool_calls") ?: JSONArray()
        for (i in 0 until calls.length()) {
            val c = calls.getJSONObject(i)
            val f = c.getJSONObject("function")
            val args = runCatching { JSONObject(f.optString("arguments", "{}").ifBlank { "{}" }) }.getOrElse { JSONObject() }
            out += Block.ToolUse(c.optString("id").ifBlank { "call_$i" }, f.getString("name"), args)
        }
        val finish = choice.optString("finish_reason", "stop")
        return AiReply(out, if (out.any { it is Block.ToolUse }) "tool_use" else if (finish == "length") "max_tokens" else "end_turn")
    }
}

data class AiSettings(val service: String, val key: String, val model: String, val url: String)

fun makeClient(s: AiSettings, http: Http = RealHttp): AiClient {
    val svc = Services.byId(s.service)
    val model = s.model.ifBlank { svc.model }
    if (svc.id == "claude") {
        if (s.key.isBlank()) throw AiError("Add your Claude key in Hepi's settings.")
        return ClaudeClient(s.key.trim(), model, http)
    }
    if (svc.id != "custom" && s.key.isBlank()) throw AiError("Add your ${svc.name} key in Hepi's settings.")
    // Pictures need a model that can see: the service's default says, and well-known vision model names too.
    val vision = svc.vision && s.model.isBlank() || Regex("vision|\\bvl\\b|-vl|llava|gemma-?3|llama-?4|gpt-4o|gpt-4\\.1|gpt-5|qwen2\\.5-?vl|qwen3-vl|minicpm-v|pixtral|grok-4|gemini|claude", RegexOption.IGNORE_CASE).containsMatchIn(model)
    return OpenAiClient(svc, s.key.trim(), model, if (svc.id == "custom") s.url.trim() else svc.url, http, vision)
}
