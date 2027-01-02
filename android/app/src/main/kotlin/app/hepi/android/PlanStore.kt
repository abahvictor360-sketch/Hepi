package app.hepi.android

import android.content.Context
import app.hepi.core.Plan
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Hepi Pro on the phone: keeps the signed plan file and the licence key, and counts free tasks.
 * With no public key built in (BuildConfig.PLAN_KEY is empty by default) nothing is fetched and
 * everything is free. See licensing/README.md in the repository.
 */
class PlanStore(context: Context) {
    private val p = context.getSharedPreferences("hepi_plan", Context.MODE_PRIVATE)
    private val key = BuildConfig.PLAN_KEY
    private val url = BuildConfig.PLAN_URL

    val possible get() = key.isNotBlank() && url.startsWith("https://")

    /** Reads the plan file at most twice a day (unless forced). Never throws. */
    suspend fun refresh(force: Boolean = false) {
        if (!possible) return
        if (!force && System.currentTimeMillis() - p.getLong("checkedAt", 0) < 12 * 3600_000L) return
        p.edit().putLong("checkedAt", System.currentTimeMillis()).apply()
        val token = withContext(Dispatchers.IO) {
            runCatching {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 10_000
                c.readTimeout = 10_000
                c.useCaches = false
                try {
                    if (c.responseCode in 200..299) c.inputStream.bufferedReader().use { it.readText().trim().take(8000) } else null
                } finally {
                    c.disconnect()
                }
            }.getOrNull()
        } ?: return
        val incoming = Plan.config(Plan.verify(token, key)) ?: return
        val current = p.getString("plan", null)?.let { Plan.config(Plan.verify(it, key)) }
        if (Plan.newer(current, incoming) === incoming) p.edit().putString("plan", token).apply()
    }

    fun state(): Plan.State {
        if (!possible) return Plan.FREE_FOR_ALL
        val plan = p.getString("plan", null)?.let { Plan.config(Plan.verify(it, key)) }
        val license = p.getString("license", null)?.let { Plan.license(Plan.verify(it, key)) }
        return Plan.decide(plan, license)
    }

    /** Saves a genuine licence key; the problem in plain words otherwise. */
    fun activate(token: String): String? {
        val t = token.trim().replace(Regex("\\s+"), "")
        if (!possible) return "This copy of Hepi doesn't use licence keys: everything is already included."
        val license = Plan.license(Plan.verify(t, key)) ?: return "That licence key isn't valid. Check you copied all of it."
        if (license.expires > 0 && license.expires < System.currentTimeMillis() / 1000) return "That licence key has expired."
        p.edit().putString("license", t).apply()
        return null
    }

    fun removeLicense() = p.edit().remove("license").apply()

    private fun today() = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    fun usedToday(): Int = if (p.getString("day", "") == today()) p.getInt("tasks", 0) else 0

    /** Counts a task against the free daily allowance; the message when it's used up. */
    fun useTask(s: Plan.State = state()): String? {
        if (!s.paywall || s.pro || s.freeTasksPerDay <= 0) return null
        val used = usedToday()
        if (used >= s.freeTasksPerDay) return Plan.overLimitMessage(s)
        p.edit().putString("day", today()).putInt("tasks", used + 1).apply()
        return null
    }
}
