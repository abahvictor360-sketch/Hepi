package app.hepi.core

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private val loginScreen = Screen(
    "com.example.shop", "Shop", "Checkout",
    listOf(
        ScreenNode("n1", "text_field", "Email", editable = true),
        ScreenNode("n2", "text_field", "Password", editable = true, password = true),
        ScreenNode("n3", "text_field", "Card number", editable = true),
        ScreenNode("n4", "button", "Place order", clickable = true),
        ScreenNode("n5", "button", "Show details", clickable = true),
        ScreenNode("n6", "checkbox", "Remember me", checkable = true, clickable = true),
    ),
)

class SafetyTest {
    @Test fun neverTypesPasswordsOrCardNumbers() {
        assertTrue(Safety.check(DeviceAction.Type("n2", "hunter2"), loginScreen, ControlMode.AUTO) is Verdict.Block)
        assertTrue(Safety.check(DeviceAction.Type("n3", "4111"), loginScreen, ControlMode.AUTO) is Verdict.Block)
        assertEquals(Verdict.Allow, Safety.check(DeviceAction.Type("n1", "a@b.c"), loginScreen, ControlMode.AUTO))
    }

    @Test fun alwaysAsksBeforeImportantTaps() {
        val v = Safety.check(DeviceAction.Tap("n4"), loginScreen, ControlMode.AUTO)
        assertTrue(v is Verdict.Confirm && v.important)
        assertEquals(Verdict.Allow, Safety.check(DeviceAction.Tap("n5"), loginScreen, ControlMode.AUTO))
        val c = Safety.check(DeviceAction.Tap("n5"), loginScreen, ControlMode.CONFIRM)
        assertTrue(c is Verdict.Confirm && !c.important)
        assertEquals("ticking boxes doesn't need a question", Verdict.Allow, Safety.check(DeviceAction.Tap("n6"), loginScreen, ControlMode.CONFIRM))
    }

    @Test fun watchModeNeverActs() {
        assertTrue(Safety.check(DeviceAction.Back, loginScreen, ControlMode.WATCH) is Verdict.Block)
    }

    @Test fun staysOutOfPermissionsInstallersAndItsOwnSettings() {
        for (pkg in listOf("com.google.android.permissioncontroller", "com.android.packageinstaller", "app.hepi.android")) {
            val s = Screen(pkg, "X", "", listOf(ScreenNode("n1", "button", "Allow", clickable = true)))
            assertTrue(pkg, Safety.check(DeviceAction.Tap("n1"), s, ControlMode.AUTO) is Verdict.Block)
            assertEquals(Verdict.Allow, Safety.check(DeviceAction.Back, s, ControlMode.AUTO))
        }
    }

    @Test fun marksSensitiveScreensAndHidesValues() {
        val text = ScreenText.render(loginScreen.copy(nodes = loginScreen.nodes.map { if (it.id == "n2") it.copy(text = "secret!") else it }))
        assertTrue(text.contains("[n2] text_field \"Password\" SENSITIVE"))
        assertFalse(text.contains("secret!"))
        assertTrue(text.contains("NOTE: this screen has payment details"))
        val captcha = Screen("a", "A", "", listOf(ScreenNode("n1", "checkbox", "I'm not a robot", checkable = true)))
        assertEquals("a CAPTCHA (\"I'm not a robot\" check)", Safety.sensitiveScreen(captcha))
    }
}

// ---------- The agent, with a fake phone, panel and AI ----------

private class FakeDevice(var current: Screen) : Device {
    val done = mutableListOf<DeviceAction>()
    var next: ((DeviceAction) -> Screen)? = null
    override suspend fun screen() = current
    override suspend fun perform(action: DeviceAction): String {
        done += action
        next?.let { current = it(action) }
        return "OK: $action"
    }
    override suspend fun apps() = listOf("Messages", "Settings")
}

private class FakeUi(val approveAll: Boolean = true, val answer: String? = "Ada") : AgentUi {
    val said = mutableListOf<String>()
    val approvals = mutableListOf<String>()
    val handovers = mutableListOf<String>()
    override fun status(text: String) {}
    override fun say(text: String) { said += text }
    override fun step(title: String, detail: String, state: String) {}
    override suspend fun approve(title: String, detail: String): Boolean { approvals += title; return approveAll }
    override suspend fun ask(question: String) = answer
    override suspend fun handOver(reason: String) { handovers += reason }
}

private class ScriptedAi(val script: (turn: Int, msgs: List<Msg>) -> AiReply) : AiClient {
    override val label = "fake"
    val seen = mutableListOf<List<Msg>>()
    override suspend fun create(system: String, tools: List<Tool>, messages: List<Msg>): AiReply {
        seen += messages.toList()
        return script(seen.size - 1, messages)
    }
}

private fun use(name: String, vararg args: Pair<String, Any>) = Block.ToolUse("t${name.hashCode()}", name, JSONObject(args.toMap()))
private fun tools(vararg b: Block.ToolUse) = AiReply(b.toList(), "tool_use")

class AgentTest {
    private val messages = Screen(
        "com.example.messages", "Messages", "New message",
        listOf(ScreenNode("n1", "text_field", "To", editable = true), ScreenNode("n2", "text_field", "Message", editable = true), ScreenNode("n3", "button", "Send", clickable = true)),
    )
    private val ctx = AgentContext(profileText(mapOf("Full name" to "Ada Obi"), ""), rulesText("Sign off with 'A.'"), { ControlMode.CONFIRM })

    @Test fun typesThenAsksBeforeSending() = runTest {
        val device = FakeDevice(messages)
        val ai = ScriptedAi { turn, _ ->
            when (turn) {
                0 -> tools(use("type_text", "element_id" to "n1", "text" to "Sam"), use("type_text", "element_id" to "n2", "text" to "Running late. A."), use("tap", "element_id" to "n3"))
                else -> tools(use("finish", "summary" to "Sent your message to Sam."))
            }
        }
        val ui = FakeUi()
        val out = Agent("Text Sam that I'm running late", ai, device, ui, ctx, settle = 0).run()
        assertEquals("Sent your message to Sam.", out)
        assertEquals(3, device.done.size)
        assertEquals(listOf("Tap \"Send\"?"), ui.approvals)
        val first = (ai.seen[0][0].blocks[0] as Block.Text).text
        assertTrue(first.contains("Full name: Ada Obi"))
        assertTrue(first.contains("<my_rules>"))
        assertTrue(first.contains("[n3] button \"Send\""))
        assertTrue("a fresh screen follows actions", ai.seen[1].last().blocks.any { it is Block.Text && it.text.contains("<screen>") })
    }

    @Test fun declinedStepsAreNotDone() = runTest {
        val device = FakeDevice(messages)
        val ai = ScriptedAi { turn, msgs ->
            if (turn == 0) tools(use("tap", "element_id" to "n3"))
            else {
                val r = msgs.last().blocks.filterIsInstance<Block.ToolResult>().first()
                assertTrue(r.isError && r.content.contains("declined"))
                AiReply(listOf(Block.Text("Okay, I didn't send it.")), "end_turn")
            }
        }
        val ui = FakeUi(approveAll = false)
        Agent("Send it", ai, device, ui, ctx, settle = 0).run()
        assertTrue(device.done.isEmpty())
        assertEquals(listOf("Okay, I didn't send it."), ui.said)
    }

    @Test fun blocksPasswordsEvenIfTheAiTries() = runTest {
        val device = FakeDevice(loginScreen)
        val ai = ScriptedAi { turn, msgs ->
            if (turn == 0) tools(use("type_text", "element_id" to "n2", "text" to "hunter2"))
            else tools(use("hand_over", "reason" to "Please type your password."))
        }
        val ui = FakeUi()
        val agent = Agent("Sign in", ai, device, ui, ctx, maxTurns = 2, settle = 0)
        agent.run()
        assertTrue(device.done.none { it is DeviceAction.Type })
        assertEquals(listOf("Please type your password."), ui.handovers)
    }

    @Test fun handsOverCaptchasBeforeTheAiActs() = runTest {
        val captcha = Screen("b", "Browser", "Check", listOf(ScreenNode("n1", "checkbox", "I'm not a robot", checkable = true)))
        val device = FakeDevice(captcha)
        val ui = FakeUi()
        val ai = ScriptedAi { _, _ -> AiReply(listOf(Block.Text("Thanks, all clear.")), "end_turn") }
        Agent("Go on", ai, device, ui, ctx, settle = 0).run()
        assertEquals(1, ui.handovers.size)
    }

    @Test fun answersQuestionsWithoutActing() = runTest {
        val device = FakeDevice(messages)
        val ai = ScriptedAi { _, _ -> AiReply(listOf(Block.Text("You're writing a new message.")), "end_turn") }
        val ui = FakeUi()
        assertEquals("You're writing a new message.", Agent("What's this?", ai, device, ui, ctx).run())
        assertTrue(device.done.isEmpty())
    }
}

// ---------- AI services ----------

class AiTest {
    @Test fun claudeRequestAndToolCalls() = runTest {
        var sent: JSONObject? = null
        var headers: Map<String, String> = emptyMap()
        val http = Http { url, h, body ->
            assertEquals("https://api.anthropic.com/v1/messages", url)
            sent = JSONObject(body); headers = h
            200 to """{"content":[{"type":"text","text":"On it."},{"type":"tool_use","id":"tu1","name":"tap","input":{"element_id":"n3"}}],"stop_reason":"tool_use"}"""
        }
        val c = makeClient(AiSettings("claude", "sk-ant-x", "", ""), http)
        val r = c.create("sys", HepiTools.ALL, listOf(Msg("user", listOf(Block.Text("hi")))))
        assertEquals("sk-ant-x", headers["x-api-key"])
        assertEquals("claude-opus-5-5", sent!!.getString("model"))
        assertEquals("tap", sent!!.getJSONArray("tools").getJSONObject(0).getString("name"))
        assertEquals(Block.Text("On it."), r.blocks[0])
        assertEquals("n3", (r.blocks[1] as Block.ToolUse).input.getString("element_id"))
    }

    @Test fun openAiCompatibleServices() = runTest {
        var sent: JSONObject? = null
        var url = ""
        var auth: String? = null
        val http = Http { u, h, body ->
            url = u; sent = JSONObject(body); auth = h["authorization"]
            200 to """{"choices":[{"finish_reason":"tool_calls","message":{"content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"type_text","arguments":"{\"element_id\":\"n1\",\"text\":\"Sam\"}"}}]}}]}"""
        }
        val history = listOf(
            Msg("user", listOf(Block.Text("go"))),
            Msg("assistant", listOf(Block.ToolUse("c0", "tap", JSONObject().put("element_id", "n9")))),
            Msg("user", listOf(Block.ToolResult("c0", "Tapped"), Block.Text("<screen>…</screen>"))),
        )
        val r = makeClient(AiSettings("groq", "gsk_1", "", ""), http).create("sys", HepiTools.ALL, history)
        assertEquals("https://api.groq.com/openai/v1/chat/completions", url)
        assertEquals("Bearer gsk_1", auth)
        val msgs = sent!!.getJSONArray("messages")
        assertEquals("system", msgs.getJSONObject(0).getString("role"))
        assertEquals("c0", msgs.getJSONObject(2).getJSONArray("tool_calls").getJSONObject(0).getString("id"))
        assertEquals("tool", msgs.getJSONObject(3).getString("role"))
        assertEquals("function", sent!!.getJSONArray("tools").getJSONObject(0).getString("type"))
        assertEquals("tool_use", r.stopReason)
        assertEquals("Sam", (r.blocks[0] as Block.ToolUse).input.getString("text"))

        // OpenAI's newer models want max_completion_tokens; your own server needs no key.
        makeClient(AiSettings("openai", "sk-1", "", ""), http).create("s", emptyList(), history)
        assertTrue(sent!!.has("max_completion_tokens"))
        makeClient(AiSettings("custom", "", "qwen3:8b", "http://192.168.1.20:11434/v1"), http).create("s", emptyList(), history)
        assertEquals("http://192.168.1.20:11434/v1/chat/completions", url)
        assertEquals(null, auth)
    }

    @Test fun friendlyErrorsAndKeyDetection() = runTest {
        val http = Http { _, _, _ -> 401 to """{"error":{"message":"bad key"}}""" }
        val e = runCatching { makeClient(AiSettings("xai", "xai-1", "", ""), http).create("s", emptyList(), emptyList()) }.exceptionOrNull()
        assertEquals("xAI didn't accept your key. Check it in Hepi's settings.", e?.message)
        assertEquals("groq", Services.guess("gsk_abc"))
        assertEquals("claude", Services.guess("sk-ant-abc"))
        assertEquals("openrouter", Services.guess("sk-or-v1"))
        assertEquals(null, Services.guess("hello"))
        assertTrue(runCatching { makeClient(AiSettings("openai", "", "", "")) }.exceptionOrNull()?.message!!.contains("Add your OpenAI key"))
    }
}
