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
    private const val MAX_NODES = 250
    private const val MAX_TEXT = 200

    /** The screen as short lines for the AI: `[n12] button "Send"`. Sensitive fields are marked, never read out. */
    fun render(s: Screen): String = buildString {
        append("App: ").append(s.appName.ifBlank { s.packageName })
        if (s.title.isNotBlank()) append(" — ").append(s.title.take(120))
        append('\n')
        val sensitive = Safety.sensitiveScreen(s)
        if (sensitive != null) append("NOTE: this screen has ").append(sensitive).append(". Hepi doesn't fill these in.\n")
        for (n in s.nodes.take(MAX_NODES)) {
            append("  [").append(n.id).append("] ").append(n.role)
            append(" \"").append(n.label.take(MAX_TEXT).replace('"', '\'')).append('"')
            if (n.password || Safety.isSensitive(n)) append(" SENSITIVE")
            else if (n.editable && n.text.isNotBlank()) append(" value=\"").append(n.text.take(MAX_TEXT).replace('"', '\'')).append('"')
            if (n.hint.isNotBlank() && n.hint != n.label) append(" hint=\"").append(n.hint.take(80)).append('"')
            if (n.checkable) append(if (n.checked) " checked" else " unchecked")
            if (n.scrollable) append(" scrollable")
            if (!n.enabled) append(" disabled")
            if (n.focused) append(" focused")
            append('\n')
        }
        if (s.nodes.size > MAX_NODES) append("  … ").append(s.nodes.size - MAX_NODES).append(" more (scroll to see them)\n")
    }
}
