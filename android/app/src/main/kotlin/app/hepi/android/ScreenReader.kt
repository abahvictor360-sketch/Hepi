package app.hepi.android

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import app.hepi.core.DeviceAction
import app.hepi.core.Screen
import app.hepi.core.ScreenNode
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * Turns the app in front into a [Screen] (numbered elements) and carries out actions on it.
 * Element ids are valid until the next read.
 */
class ScreenReader(private val service: AccessibilityService) {
    private var nodes = mapOf<String, AccessibilityNodeInfo>()
    /** What each element was called when the screen was read, to check it's still the same thing before acting. */
    private var labels = mapOf<String, String>()

    fun read(): Screen {
        val root = appWindowRoot() ?: return Screen("", "", "", emptyList()).also { nodes = emptyMap() }
        val pkg = root.packageName?.toString().orEmpty()
        val out = mutableListOf<ScreenNode>()
        val map = mutableMapOf<String, AccessibilityNodeInfo>()
        val names = mutableMapOf<String, String>()
        var title = ""
        val targetWords = HashMap<AccessibilityNodeInfo, String>()
        // clicker: the nearest tappable ancestor, which is what a tap on this text really presses.
        fun walk(n: AccessibilityNodeInfo, depth: Int, clicker: AccessibilityNodeInfo?) {
            if (depth > 40 || out.size >= 400) return
            if (!n.isVisibleToUser) return
            val cls = n.className?.toString().orEmpty()
            val text = n.text?.toString().orEmpty().trim()
            val desc = n.contentDescription?.toString().orEmpty().trim()
            // A "→" button whose description says "Send": keep the description where the safety check sees it.
            val descHint = if (text.isNotEmpty() && desc.isNotEmpty() && desc != text) desc else ""
            val hint = n.hintText?.toString().orEmpty().trim()
            val labelledBy = n.labeledBy?.text?.toString().orEmpty().trim()
            val editable = n.isEditable
            val interesting = n.isClickable || editable || n.isCheckable || n.isScrollable || text.isNotEmpty() || desc.isNotEmpty()
            if (title.isEmpty() && n.isHeading && text.isNotEmpty()) title = text
            if (interesting) {
                val id = "n${out.size + 1}"
                val label = when {
                    editable -> labelledBy.ifEmpty { hint }.ifEmpty { desc }.ifEmpty { resourceName(n) }
                    // Many buttons (Compose, React Native) keep their words in a child: use them, so the
                    // AI knows what the button does and the safety check sees "Pay" or "Send".
                    else -> text.ifEmpty { desc }.ifEmpty { labelledBy }.ifEmpty { if (n.isClickable) innerText(n) else "" }.ifEmpty { resourceName(n) }
                }
                val target = if (!n.isClickable && clicker != null) targetWords.getOrPut(clicker) {
                    (clicker.text ?: clicker.contentDescription)?.toString()?.trim().orEmpty().ifEmpty { innerText(clicker) }
                } else ""
                out += ScreenNode(
                    id = id,
                    role = roleOf(cls, n),
                    label = label.take(300),
                    text = if (editable && !n.isPassword) text else "",
                    hint = hint.ifEmpty { descHint },
                    editable = editable,
                    clickable = n.isClickable,
                    checkable = n.isCheckable,
                    checked = n.isChecked,
                    scrollable = n.isScrollable,
                    password = n.isPassword,
                    enabled = n.isEnabled,
                    focused = n.isFocused,
                    target = target.take(120),
                )
                map[id] = n
                names[id] = label
            }
            val nextClicker = if (n.isClickable && n.isEnabled) n else clicker
            for (i in 0 until n.childCount) n.getChild(i)?.let { walk(it, depth + 1, nextClicker) }
        }
        walk(root, 0, null)
        nodes = map
        labels = names
        val app = runCatching { service.packageManager.getApplicationLabel(service.packageManager.getApplicationInfo(pkg, 0)).toString() }.getOrDefault(pkg)
        return Screen(pkg, app, title.ifEmpty { root.paneTitle?.toString().orEmpty() }, out)
    }

    /** The app the person is using: the top application window that isn't Hepi's own panel. */
    private fun appWindowRoot(): AccessibilityNodeInfo? {
        val own = service.packageName
        val windows = runCatching { service.windows }.getOrDefault(emptyList())
        fun AccessibilityWindowInfo.appRoot() = root?.takeIf { it.packageName?.toString() != own }
        // The status and navigation bars are TYPE_SYSTEM windows layered above every app, so a system
        // window only counts when it's the one in use (e.g. the notification shade pulled down).
        val active = windows
            .filter { it.isActive && (it.type == AccessibilityWindowInfo.TYPE_APPLICATION || it.type == AccessibilityWindowInfo.TYPE_SYSTEM) }
            .firstNotNullOfOrNull { it.appRoot() }
        val app = active ?: windows
            .filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
            .sortedByDescending { it.layer }
            .firstNotNullOfOrNull { it.appRoot() }
        return app ?: service.rootInActiveWindow?.takeIf { it.packageName?.toString() != own }
    }

    /** The words inside a node (its children's text and descriptions), for buttons with no text of their own. */
    private fun innerText(n: AccessibilityNodeInfo): String {
        val parts = mutableListOf<String>()
        fun collect(c: AccessibilityNodeInfo, depth: Int) {
            if (depth > 4 || parts.size >= 6) return
            for (i in 0 until c.childCount) {
                val k = c.getChild(i) ?: continue
                if (!k.isVisibleToUser) continue
                (k.text ?: k.contentDescription)?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.let { parts += it }
                collect(k, depth + 1)
            }
        }
        collect(n, 0)
        return parts.joinToString(" ").take(120)
    }

    private fun resourceName(n: AccessibilityNodeInfo) = n.viewIdResourceName?.substringAfterLast('/')?.replace('_', ' ').orEmpty()

    private fun roleOf(cls: String, n: AccessibilityNodeInfo): String = when {
        n.isEditable -> "text_field"
        cls.endsWith("CheckBox") -> "checkbox"
        cls.endsWith("Switch") || cls.endsWith("SwitchCompat") || cls.endsWith("ToggleButton") -> "switch"
        cls.endsWith("RadioButton") -> "radio"
        cls.endsWith("Button") || cls.endsWith("ImageButton") -> "button"
        cls.endsWith("RecyclerView") || cls.endsWith("ListView") || cls.endsWith("ScrollView") || cls.endsWith("GridView") -> "list"
        cls.endsWith("TabWidget") || cls.contains("Tab") -> "tab"
        cls.endsWith("ImageView") -> if (n.isClickable) "button" else "image"
        n.isClickable -> "button"
        else -> "text"
    }

    /** Carries out an action. Throws with a plain-language reason if it can't. */
    suspend fun perform(a: DeviceAction, hidePanel: suspend (Boolean) -> Unit): String = when (a) {
        is DeviceAction.Tap -> {
            val n = fresh(a.id)
            val target = clickableSelfOrParent(n)
            if (target?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) "Tapped \"${label(n)}\"."
            else {
                // Some apps draw their own buttons: tap the middle of it like a finger would.
                val r = Rect().also { n.getBoundsInScreen(it) }
                val dm = service.resources.displayMetrics
                val x = r.exactCenterX().coerceIn(1f, dm.widthPixels - 1f)
                val y = r.exactCenterY().coerceIn(1f, dm.heightPixels - 1f)
                val ok = withPanelHidden(hidePanel) { gesture(x, y, x, y, 60) }
                if (ok) "Tapped \"${label(n)}\"." else error("Couldn't tap \"${label(n)}\".")
            }
        }
        is DeviceAction.Type -> {
            val n = fresh(a.id)
            if (n.isPassword) error("Hepi never types passwords.")
            n.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, a.text) }
            if (n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) "Typed into \"${label(n)}\"." else error("That box didn't accept text.")
        }
        is DeviceAction.Scroll -> {
            val n = a.id?.let { nodes[it] } ?: nodes.values.firstOrNull { it.isScrollable }
            val act = if (a.down) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
            if (n?.performAction(act) == true) "Scrolled ${if (a.down) "down" else "up"}."
            else {
                val dm = service.resources.displayMetrics
                val x = dm.widthPixels / 2f
                val (y1, y2) = if (a.down) dm.heightPixels * 0.7f to dm.heightPixels * 0.3f else dm.heightPixels * 0.3f to dm.heightPixels * 0.7f
                val ok = withPanelHidden(hidePanel) { gesture(x, y1, x, y2, 350) }
                if (ok) "Scrolled ${if (a.down) "down" else "up"}." else error("Couldn't scroll here.")
            }
        }
        DeviceAction.Back -> if (service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)) "Pressed Back." else error("Back didn't work.")
        DeviceAction.Home -> if (service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)) "Went to the home screen." else error("Home didn't work.")
        is DeviceAction.OpenApp -> openApp(a.name)
    }

    /**
     * The element as it is now. It must still be on screen and still be the same thing: in a scrolling
     * list a recycled row can show something else, and the safety check approved the old one.
     */
    private fun fresh(id: String): AccessibilityNodeInfo {
        val n = nodes[id] ?: error("That element isn't on the screen any more.")
        if (!n.refresh() || !n.isVisibleToUser) error("That element isn't on the screen any more. Look again.")
        val now = (if (n.isEditable) null else (n.text ?: n.contentDescription))?.toString()?.trim().orEmpty()
        val then = labels[id].orEmpty()
        if (now.isNotEmpty() && then.isNotEmpty() && now != then && !then.contains(now) && !now.contains(then)) error("That part of the screen changed (it now says \"${now.take(40)}\"). Look again.")
        return n
    }

    /** Hides Hepi for a finger-like gesture, waits a frame so the tap can't land on Hepi, and always shows it again. */
    private suspend fun <T> withPanelHidden(hidePanel: suspend (Boolean) -> Unit, block: suspend () -> T): T {
        hidePanel(true)
        try {
            kotlinx.coroutines.delay(120)
            return block()
        } finally {
            hidePanel(false)
        }
    }

    fun apps(): List<String> {
        val pm = service.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return pm.queryIntentActivities(intent, 0).map { it.loadLabel(pm).toString() }.distinct().sorted()
    }

    private fun openApp(name: String): String {
        val pm = service.packageManager
        val wanted = name.trim().lowercase()
        if (wanted.isEmpty()) error("Say which app to open.")
        val all = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        val match = all.firstOrNull { it.loadLabel(pm).toString().lowercase() == wanted }
            ?: all.firstOrNull { it.loadLabel(pm).toString().lowercase().contains(wanted) }
            ?: error("There's no app called \"$name\". Installed apps include: ${all.take(25).joinToString { it.loadLabel(pm) }}.")
        val launch = pm.getLaunchIntentForPackage(match.activityInfo.packageName) ?: error("$name can't be opened directly.")
        service.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return "Opened ${match.loadLabel(pm)}."
    }

    private fun clickableSelfOrParent(n: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var cur: AccessibilityNodeInfo? = n
        var depth = 0
        while (cur != null && depth < 6) {
            if (cur.isClickable && cur.isEnabled) return cur
            cur = cur.parent
            depth++
        }
        return null
    }

    private fun label(n: AccessibilityNodeInfo) = (n.text ?: n.contentDescription ?: n.hintText ?: "").toString().take(50)

    private suspend fun gesture(x1: Float, y1: Float, x2: Float, y2: Float, ms: Long): Boolean = suspendCancellableCoroutine { cont ->
        val path = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        val g = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, ms)).build()
        val ok = service.dispatchGesture(g, object : AccessibilityService.GestureResultCallback() {
            override fun onCompleted(d: GestureDescription?) { if (cont.isActive) cont.resume(true) }
            override fun onCancelled(d: GestureDescription?) { if (cont.isActive) cont.resume(false) }
        }, null)
        if (!ok && cont.isActive) cont.resume(false)
    }
}
