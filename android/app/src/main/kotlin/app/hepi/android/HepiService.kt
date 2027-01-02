package app.hepi.android

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.os.Build
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import app.hepi.core.Agent
import app.hepi.core.AgentContext
import app.hepi.core.Device
import app.hepi.core.DeviceAction
import app.hepi.core.Guide
import app.hepi.core.GuidePacer
import app.hepi.core.Memory
import app.hepi.core.Plan
import app.hepi.core.Safety
import app.hepi.core.Screen
import app.hepi.core.makeClient
import app.hepi.core.profileText
import app.hepi.core.rulesText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume

/**
 * Hepi's accessibility service. It shows the floating bubble, and reads the screen and acts only
 * while a task the person started is running, or while they have Guide me turned on.
 */
class HepiService : AccessibilityService(), Device {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var reader: ScreenReader
    private lateinit var overlay: Overlay
    private var job: Job? = null
    private var guideJob: Job? = null
    private var pacer: GuidePacer? = null
    private val screenChanged = Channel<Unit>(Channel.CONFLATED)

    override fun onServiceConnected() {
        reader = ScreenReader(this)
        val prefs = Prefs(this)
        overlay = Overlay(
            this,
            onGoal = ::startTask,
            onStop = { job?.cancel() },
            onGuide = ::setGuide,
            readAloud = { prefs.readAloud },
        )
        overlay.show()
        running = true
        // Follow-up reminder: checked now and every six hours while Hepi is on.
        scope.launch {
            while (true) {
                runCatching { Reminders.check(this@HepiService) }
                kotlinx.coroutines.delay(6 * 60 * 60 * 1000L)
            }
        }
    }

    private fun startTask(goal: String) {
        if (job?.isActive == true) return
        pacer?.used()
        val prefs = Prefs(this)
        job = scope.launch {
            overlay.setRunning(true)
            try {
                val client = makeClient(prefs.ai())
                // Hepi Pro (only when the developer has turned the paywall on).
                val plan = PlanStore(this@HepiService)
                plan.refresh()
                val st = plan.state()
                if (prefs.service == "custom") Plan.lockedMessage(st, Plan.Feature.LOCAL)?.let { error(it) }
                val memory = if (prefs.memory && Plan.Feature.MEMORY !in st.locked) prefs.recipes else null
                // Repeats from memory are free: only a task that needs the AI counts against the free allowance.
                val fromMemory = memory?.let { Memory.find(it.all(), reader.read().packageName, goal) } != null
                if (!fromMemory) plan.useTask(st)?.let { error(it) }
                val ctx = AgentContext(profileText(prefs.profile(), prefs.notes), rulesText(prefs.rules)) { prefs.mode }
                withContext(Dispatchers.Default) { Agent(goal, client, this@HepiService, overlay, ctx, memory = memory, applications = prefs.applications).run() }
            } catch (e: CancellationException) {
                overlay.say("Stopped.")
            } catch (e: Exception) {
                overlay.say(e.message ?: "Something went wrong.")
            } finally {
                overlay.setRunning(false)
            }
        }
    }

    // ---------- Guide me ----------

    /** Guide me: look again when the screen changes (at most once per interval) and suggest next steps. */
    private fun setGuide(on: Boolean) {
        guideJob?.cancel()
        guideJob = null
        pacer = null
        if (!on) return overlay.guideState(false, "")
        val prefs = Prefs(this)
        val locked = PlanStore(this).state().let { Plan.lockedMessage(it, Plan.Feature.GUIDE) ?: if (prefs.service == "custom") Plan.lockedMessage(it, Plan.Feature.LOCAL) else null }
        if (locked != null) return overlay.guideState(false, locked)
        val p = GuidePacer(prefs.guideSeconds * 1000L)
        pacer = p
        overlay.guideState(true, "Guide me is on. I'll look when your screen changes.")
        guideJob = scope.launch {
            val client = try {
                makeClient(prefs.ai())
            } catch (e: Exception) {
                overlay.guideState(false, e.message ?: "Set up your AI in the Hepi app first.")
                return@launch
            }
            val ctx = AgentContext("", rulesText(prefs.rules)) { prefs.mode }
            val guide = Guide(client)
            while (isActive) {
                if (job?.isActive != true) {
                    val s = reader.read()
                    if (p.paused) {
                        overlay.guideState(false, "Guide me paused itself after ${p.unused} updates you didn't use, to save cost. Turn it on again any time.")
                        break
                    }
                    // Banking, payment, password and authenticator apps: Guide me says nothing and sends nothing.
                    if (Safety.privateApp(s) != null) {
                        overlay.guideState(true, "Guide me is quiet in ${s.appName.ifBlank { "this app" }}: Hepi stays out of banking, payment and password apps.")
                    } else if (s.nodes.isNotEmpty() && p.shouldLook(s)) {
                        p.looked(s)
                        overlay.guideState(true, "Looking at your screen…")
                        try {
                            val picture = if (Guide.wantsPicture(s)) screenshot() else null
                            val r = withContext(Dispatchers.Default) { guide.look(s, picture, ctx) }
                            overlay.guide(r) { p.used() }
                            overlay.guideState(true, "")
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            overlay.guideState(true, e.message ?: "Guide me couldn't look just now.")
                        }
                    }
                }
                // Wake early when the app in front changes, then give it a moment to settle.
                withTimeoutOrNull(5_000) { screenChanged.receive() }
                delay(1_500)
            }
        }
    }

    // ---------- Device ----------

    override suspend fun screen(): Screen = withContext(Dispatchers.Main) { reader.read() }

    override suspend fun perform(action: DeviceAction): String = withContext(Dispatchers.Main) {
        reader.perform(action) { hide -> overlay.hideForGesture(hide) }
    }

    override suspend fun apps(): List<String> = withContext(Dispatchers.Main) { reader.apps() }

    /** A picture of the screen without Hepi's own bubble and panel (Android 11 and later). */
    override suspend fun screenshot(): ByteArray? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        overlay.hideAll(true)
        delay(150) // let the bubble and panel disappear before the picture
        try {
            val bitmap = withContext(Dispatchers.Main) {
                suspendCancellableCoroutine<Bitmap?> { cont ->
                    takeScreenshot(Display.DEFAULT_DISPLAY, mainExecutor, object : TakeScreenshotCallback {
                        override fun onSuccess(result: ScreenshotResult) {
                            val buffer = result.hardwareBuffer
                            val bmp = runCatching { Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)?.copy(Bitmap.Config.ARGB_8888, false) }.getOrNull()
                            buffer.close()
                            if (cont.isActive) cont.resume(bmp)
                        }
                        // Fails on apps that block pictures (FLAG_SECURE), or when asked too often.
                        override fun onFailure(errorCode: Int) { if (cont.isActive) cont.resume(null) }
                    })
                }
            } ?: return null
            return withContext(Dispatchers.Default) { jpeg(bitmap) }
        } finally {
            overlay.hideAll(false)
        }
    }

    /** Smaller pictures are cheaper and fast to send: at most 1280 pixels on the long side. */
    private fun jpeg(b: Bitmap): ByteArray {
        val scale = minOf(1f, 1280f / maxOf(b.width, b.height))
        val small = if (scale < 1f) Bitmap.createScaledBitmap(b, (b.width * scale).toInt(), (b.height * scale).toInt(), true) else b
        val out = ByteArrayOutputStream()
        small.compress(Bitmap.CompressFormat.JPEG, 72, out)
        if (small !== b) small.recycle()
        b.recycle()
        return out.toByteArray()
    }

    // ---------- Lifecycle ----------

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Only Guide me listens, to know when the app in front changed. Nothing is read here.
        if (guideJob?.isActive == true && event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && event.packageName != packageName) {
            screenChanged.trySend(Unit)
        }
    }

    override fun onInterrupt() {
        job?.cancel()
    }

    override fun onDestroy() {
        running = false
        job?.cancel()
        guideJob?.cancel()
        if (::overlay.isInitialized) overlay.hide()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        /** True while the service is on (for the setup screen). */
        @Volatile var running = false
    }
}
