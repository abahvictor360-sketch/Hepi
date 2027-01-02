package app.hepi.core

/** One thing on the screen, read through Android's accessibility service. */
data class ScreenNode(
    val id: String,
    val role: String, // button, text_field, checkbox, switch, link, image, text, list, tab…
    val label: String,
    val text: String = "",
    val hint: String = "",
    val editable: Boolean = false,
    val clickable: Boolean = false,
    val checkable: Boolean = false,
    val checked: Boolean = false,
    val scrollable: Boolean = false,
    val password: Boolean = false,
    val enabled: Boolean = true,
    val focused: Boolean = false,
    /** What a tap really presses: the words of the button this text sits inside, if it isn't a button itself. */
    val target: String = "",
)

/** What's on the screen: the app in front and its parts. */
data class Screen(
    val packageName: String,
    val appName: String,
    val title: String,
    val nodes: List<ScreenNode>,
) {
    fun node(id: String): ScreenNode? = nodes.firstOrNull { it.id == id }
}

object ScreenText {
    /** Screen text is one line of data: no line breaks, quotes or tags that could look like Hepi's own text. */
    fun clean(s: String): String = s.replace(Regex("\\s+"), " ").replace('"', '\'').replace("<", "‹").replace(">", "›").trim()

    private const val MAX_NODES = 250
    private const val MAX_TEXT = 200

    /** The screen as short lines for the AI: `[n12] button "Send"`. Sensitive fields are marked, never read out. */
    fun render(s: Screen): String = buildString {
        append("App: ").append(clean(s.appName.ifBlank { s.packageName }))
        if (s.title.isNotBlank()) append(" — ").append(clean(s.title).take(120))
        append('\n')
        // Nothing from banking, payment, password or authenticator apps goes to the AI.
        Safety.privateApp(s)?.let {
            append("NOTE: this is ").append(it).append(". Hepi doesn't read or act in it. Ask the user to do this part themselves, or press Back.\n")
            return@buildString
        }
        val sensitive = Safety.sensitiveScreen(s)
        if (sensitive != null) append("NOTE: this screen has ").append(sensitive).append(". Hepi doesn't fill these in.\n")
        for (n in s.nodes.take(MAX_NODES)) {
            append("  [").append(n.id).append("] ").append(n.role)
            append(" \"").append(clean(n.label).take(MAX_TEXT)).append('"')
            if (n.target.isNotBlank() && n.target != n.label) append(" in=\"").append(clean(n.target).take(80)).append('"')
            if (n.password || Safety.isSensitive(n)) append(" SENSITIVE")
            else if (n.editable && n.text.isNotBlank()) append(" value=\"").append(clean(n.text).take(MAX_TEXT)).append('"')
            if (n.hint.isNotBlank() && n.hint != n.label) append(" hint=\"").append(clean(n.hint).take(80)).append('"')
            if (n.checkable) append(if (n.checked) " checked" else " unchecked")
            if (n.scrollable) append(" scrollable")
            if (!n.enabled) append(" disabled")
            if (n.focused) append(" focused")
            append('\n')
        }
        if (s.nodes.size > MAX_NODES) append("  … ").append(s.nodes.size - MAX_NODES).append(" more (scroll to see them)\n")
    }
}
