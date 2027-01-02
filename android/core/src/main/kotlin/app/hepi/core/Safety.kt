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
        "com.miui.packageinstaller",
        "com.miui.securitycenter",
        "com.samsung.android.packageinstaller",
        "com.oplus.securitypermission",
        "com.coloros.safecenter",
        "com.huawei.systemmanager",
    )
    private fun offLimits(pkg: String) = pkg in OFF_LIMITS || pkg.contains("packageinstaller") || pkg.contains("permissioncontroller")

    /** The system Settings app holds accessibility, install and admin switches: every step there is asked first. */
    private fun isSettings(pkg: String) = pkg == "com.android.settings" || pkg.endsWith(".settings") || pkg.contains("securitycenter")

    /** Buttons whose words say nothing by themselves: on a small dialog they do whatever the dialog says. */
    private val GENERIC = Regex("^\\s*(ok|okay|yes|done|proceed|continue|got it|confirm|sure)\\s*$", RegexOption.IGNORE_CASE)
    private val SETTINGS_APP = Regex("settings|security|install|permission|device admin|accessibility|developer", RegexOption.IGNORE_CASE)

    /**
     * Banking, payment, password-manager and authenticator apps: Hepi doesn't read, picture or act in
     * them. Matched by well-known package names and by words in the package or app name.
     */
    private val PRIVATE_PACKAGES = setOf(
        "com.paypal.android.p2pmobile", "com.venmo", "com.squareup.cash", "com.revolut.revolut", "com.transferwise.android",
        "com.google.android.apps.walletnfcrel", "com.samsung.android.spay", "com.x8bit.bitwarden", "com.onepassword.android",
        "com.agilebits.onepassword", "com.lastpass.lpandroid", "com.dashlane", "keepass2android.keepass2android", "com.kunzisoft.keepass.free",
        "com.google.android.apps.authenticator2", "com.azure.authenticator", "com.authy.authy", "org.fedorahosted.freeotp", "com.beemdevelopment.aegis",
        "com.coinbase.android", "com.binance.dev", "piuk.blockchain.android", "io.metamask", "com.opay.merchant", "team.opay.pay", "com.palmpay",
    )
    private val PRIVATE_WORDS = Regex("bank|banking|wallet|\\bpay\\b|payments?|authenticator|password|passkey|keepass|vault|crypto|finance|\\bloan", RegexOption.IGNORE_CASE)

    /** "a banking or payment app", "a password or authenticator app", or null. */
    fun privateApp(s: Screen): String? {
        val pkg = s.packageName.lowercase()
        val name = s.appName
        if (pkg in PRIVATE_PACKAGES || PRIVATE_WORDS.containsMatchIn(pkg.replace('.', ' ')) || PRIVATE_WORDS.containsMatchIn(name)) {
            return if (Regex("auth|pass|keepass|vault|bitwarden|lastpass|dashlane|otp|aegis", RegexOption.IGNORE_CASE).containsMatchIn("$pkg $name")) "a password or authenticator app" else "a banking or payment app"
        }
        return null
    }

    fun isSensitive(n: ScreenNode): Boolean =
        n.password || (n.editable && (PAYMENT.containsMatchIn("${n.label} ${n.hint}") || LOGIN.containsMatchIn("${n.label} ${n.hint}")))

    /** "a password field", "payment details" or "a CAPTCHA", or null. */
    fun sensitiveScreen(s: Screen): String? {
        privateApp(s)?.let { return it }
        if (s.nodes.any { CAPTCHA.containsMatchIn(it.label) }) return "a CAPTCHA (\"I'm not a robot\" check)"
        if (s.nodes.any { it.editable && PAYMENT.containsMatchIn("${it.label} ${it.hint}") }) return "payment details"
        if (s.nodes.any { it.password || (it.editable && LOGIN.containsMatchIn("${it.label} ${it.hint}")) }) return "a password or sign-in code"
        return null
    }

    fun check(action: DeviceAction, screen: Screen, mode: ControlMode): Verdict {
        if (mode == ControlMode.WATCH) return Verdict.Block("Hepi is in Watch mode, so it only reads and explains. Switch to Confirm or Auto to let it act.")
        if (offLimits(screen.packageName) && action !is DeviceAction.Back && action !is DeviceAction.Home) {
            return Verdict.Block("Hepi doesn't act in ${screen.appName.ifBlank { "this app" }}: permissions, installs and Hepi's own settings are yours to change.")
        }
        privateApp(screen)?.let {
            if (action !is DeviceAction.Back && action !is DeviceAction.Home) return Verdict.Block("This is $it. Hepi stays out of those: please do this part yourself, or press Back.")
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
                if (isSettings(screen.packageName)) return Verdict.Confirm("Type in Settings", important = true)
                return Verdict.Allow
            }
            is DeviceAction.Tap -> {
                // The words of what a tap really presses: the element, its description and the button it sits in.
                val words = "${node!!.label} ${node.text} ${node.hint} ${node.target}"
                val name = node.label.ifBlank { node.target }.take(60)
                if (IMPORTANT.containsMatchIn(words)) return Verdict.Confirm("Tap \"$name\"", important = true)
                if (isSettings(screen.packageName)) return Verdict.Confirm("Tap \"$name\" in Settings", important = true)
                if (GENERIC.containsMatchIn(node.label.ifBlank { node.target }) && screen.nodes.size <= 20 &&
                    screen.nodes.any { it.id != node.id && IMPORTANT.containsMatchIn("${it.label} ${it.text}") }
                ) return Verdict.Confirm("Tap \"$name\"", important = true)
                if (mode == ControlMode.CONFIRM && !node.editable && !node.checkable) return Verdict.Confirm("Tap \"${node.label.take(60)}\"", important = false)
                return Verdict.Allow
            }
            is DeviceAction.OpenApp -> return when {
                action.name.isBlank() -> Verdict.Block("Say which app to open.")
                SETTINGS_APP.containsMatchIn(action.name) -> Verdict.Confirm("Open ${action.name}", important = true)
                mode == ControlMode.CONFIRM -> Verdict.Confirm("Open ${action.name}", important = false)
                else -> Verdict.Allow
            }
            else -> return Verdict.Allow
        }
    }
}
