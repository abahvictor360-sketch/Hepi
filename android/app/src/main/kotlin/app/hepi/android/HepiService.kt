package app.hepi.android

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import app.hepi.core.Agent
import app.hepi.core.AgentContext
import app.hepi.core.Device
import app.hepi.core.DeviceAction
import app.hepi.core.Screen
import app.hepi.core.makeClient
import app.hepi.core.profileText
import app.hepi.core.rulesText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Hepi's accessibility service. It shows the floating bubble, and reads the screen and acts only
 * while a task the person started is running. It ignores accessibility events in the background.
 */
class HepiService : AccessibilityService(), Device {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var reader: ScreenReader
    private lateinit var overlay: Overlay
    private var job: Job? = null

    override fun onServiceConnected() {
        reader = ScreenReader(this)
        overlay = Overlay(this, onGoal = ::startTask, onStop = { job?.cancel() })
        overlay.show()
        running = true
    }

    private fun startTask(goal: String) {
        if (job?.isActive == true) return
        val prefs = Prefs(this)
        job = scope.launch {
            overlay.setRunning(true)
            try {
                val client = makeClient(prefs.ai())
                val ctx = AgentContext(profileText(prefs.profile(), prefs.notes), rulesText(prefs.rules)) { prefs.mode }
                withContext(Dispatchers.Default) { Agent(goal, client, this@HepiService, overlay, ctx).run() }
            } catch (e: kotlinx.coroutines.CancellationException) {
                overlay.say("Stopped.")
            } catch (e: Exception) {
                overlay.say(e.message ?: "Something went wrong.")
            } finally {
                overlay.setRunning(false)
            }
        }
    }

    // ---------- Device ----------

    override suspend fun screen(): Screen = withContext(Dispatchers.Main) { reader.read() }

    override suspend fun perform(action: DeviceAction): String = withContext(Dispatchers.Main) {
        reader.perform(action) { hide -> overlay.hideForGesture(hide) }
    }

    override suspend fun apps(): List<String> = withContext(Dispatchers.Main) { reader.apps() }

    // ---------- Lifecycle ----------

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Nothing: Hepi reads the screen only when a task asks for it.
    }

    override fun onInterrupt() {
        job?.cancel()
    }

    override fun onDestroy() {
        running = false
        job?.cancel()
        if (::overlay.isInitialized) overlay.hide()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        /** True while the service is on (for the setup screen). */
        @Volatile var running = false
    }
}
