package app.hepi.core

enum class ControlMode { WATCH, CONFIRM, AUTO }

/** What Hepi wants to do on the screen. */
sealed class DeviceAction {
    data class Tap(val id: String) : DeviceAction()
    data class Type(val id: String, val text: String) : DeviceAction()
    data class Scroll(val down: Boolean, val id: String?) : DeviceAction()
    object Back : DeviceAction()
    object Home : DeviceAction()
    data class OpenApp(val name: String) : DeviceAction()
}

sealed class Verdict {
    object Allow : Verdict()
    data class Confirm(val reason: String, val important: Boolean) : Verdict()
    data class Block(val reason: String) : Verdict()
}

/**
 * Hepi's safety rules, checked in code before every action (the AI can't talk its way past them):
 * never passwords, card numbers or CAPTCHAs; always ask before submitting, paying, buying, sending,
 * deleting, installing or agreeing; Watch mode never acts; Hepi never changes its own permissions.
 */
object Safety {
    private val IMPORTANT = Regex(
        "\\b(submit|send|pay|buy|purchase|order|checkout|check out|place order|confirm|delete|remove|erase|reset|transfer|withdraw|" +
            "agree|accept|sign|sign up|register|publish|post|share|install|uninstall|subscribe|book|reserve|donate|apply|grant|allow|allow all|factory|call|dial|video call)\\b",
        RegexOption.IGNORE_CASE,
    )
    private val PAYMENT = Regex("card number|cvv|cvc|security code|expir|iban|account number|routing|sort code|\\bpin\\b", RegexOption.IGNORE_CASE)
    private val LOGIN = Regex("password|passcode|one.time code|otp|verification code|2fa|two.factor", RegexOption.IGNORE_CASE)
    private val CAPTCHA = Regex("captcha|i'?m not a robot|verify you are human|select all images", RegexOption.IGNORE_CASE)

    /** Apps where Hepi never acts: its own settings, permission screens and app installers. */
    private val OFF_LIMITS = listOf(
        "app.hepi.android",
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.android.permissioncontroller",
        "com.google.android.permissioncontroller",
    )

    fun isSensitive(n: ScreenNode): Boolean =
        n.password || (n.editable && (PAYMENT.containsMatchIn("${n.label} ${n.hint}") || LOGIN.containsMatchIn("${n.label} ${n.hint}")))

    /** "a password field", "payment details" or "a CAPTCHA", or null. */
    fun sensitiveScreen(s: Screen): String? {
        if (s.nodes.any { CAPTCHA.containsMatchIn(it.label) }) return "a CAPTCHA (\"I'm not a robot\" check)"
        if (s.nodes.any { it.editable && PAYMENT.containsMatchIn("${it.label} ${it.hint}") }) return "payment details"
        if (s.nodes.any { it.password || (it.editable && LOGIN.containsMatchIn("${it.label} ${it.hint}")) }) return "a password or sign-in code"
        return null
    }

    fun check(action: DeviceAction, screen: Screen, mode: ControlMode): Verdict {
        if (mode == ControlMode.WATCH) return Verdict.Block("Hepi is in Watch mode, so it only reads and explains. Switch to Confirm or Auto to let it act.")
        if (OFF_LIMITS.any { screen.packageName == it } && action !is DeviceAction.Back && action !is DeviceAction.Home) {
            return Verdict.Block("Hepi doesn't act in ${screen.appName.ifBlank { "this app" }}: permissions, installs and Hepi's own settings are yours to change.")
        }
        val node = when (action) {
            is DeviceAction.Tap -> screen.node(action.id) ?: return Verdict.Block("There's no element ${action.id} on the screen now.")
            is DeviceAction.Type -> screen.node(action.id) ?: return Verdict.Block("There's no element ${action.id} on the screen now.")
            else -> null
        }
        if (node != null && CAPTCHA.containsMatchIn(node.label)) return Verdict.Block("That's a CAPTCHA. Only you can do it.")
        when (action) {
            is DeviceAction.Type -> {
                if (isSensitive(node!!)) return Verdict.Block("Hepi never types passwords, codes or payment details. Please type that yourself.")
                if (!node.editable) return Verdict.Block("\"${node.label}\" isn't a text box.")
                return Verdict.Allow
            }
            is DeviceAction.Tap -> {
                val words = "${node!!.label} ${node.text}"
                if (IMPORTANT.containsMatchIn(words)) return Verdict.Confirm("Tap \"${node.label.take(60)}\"", important = true)
                if (mode == ControlMode.CONFIRM && !node.editable && !node.checkable) return Verdict.Confirm("Tap \"${node.label.take(60)}\"", important = false)
                return Verdict.Allow
            }
            is DeviceAction.OpenApp -> return if (mode == ControlMode.CONFIRM) Verdict.Confirm("Open ${action.name}", important = false) else Verdict.Allow
            else -> return Verdict.Allow
        }
    }
}
