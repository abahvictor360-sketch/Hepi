package app.hepi.core

import org.json.JSONArray
import org.json.JSONObject

/**
 * Task memory on the phone (same idea as the browser extension's shared/memory.ts): when a task
 * finishes, Hepi keeps its steps (which button, which box, what went in) for that app and request.
 * Asked again, it repeats them without the AI. Every step still goes through Safety.check and
 * approvals; the AI takes over at the first step that doesn't fit the screen.
 *
 * Elements are found again by what they are and what they say, never by position. Long text is
 * never replayed (the AI writes it fresh), and nothing is kept from banking or password apps.
 */
object Memory {
    val RECORDABLE = setOf("tap", "type_text", "scroll", "press_back", "go_home", "open_app")
    private const val LONG_TEXT = 300
    const val MAX = 60

    data class Step(val tool: String, val input: JSONObject, val role: String = "", val label: String = "", val aiText: Boolean = false, val title: String = "")

    data class Recipe(val app: String, val goal: String, val goalKey: String, val steps: List<Step>, val summary: String, val uses: Int = 0, val at: Long = System.currentTimeMillis())

    private val STOP = "a an the this that these those my me i please for to of on in at and or with from it its is are be can you your hepi here app screen".split(" ").toSet()

    fun goalKey(goal: String): String =
        goal.lowercase().replace(Regex("[^\\p{L}\\p{N}\\s]"), " ").split(Regex("\\s+")).filter { it.isNotBlank() && it !in STOP }.toSortedSet().joinToString(" ")

    private fun similarity(a: String, b: String): Double {
        val x = a.split(" ").filter { it.isNotBlank() }.toSet()
        val y = b.split(" ").filter { it.isNotBlank() }.toSet()
        if (x.isEmpty() || y.isEmpty()) return 0.0
        return x.intersect(y).size.toDouble() / x.union(y).size
    }

    fun find(recipes: List<Recipe>, app: String, goal: String): Recipe? {
        val key = goalKey(goal)
        if (key.isBlank()) return null
        return recipes.filter { it.app == app }
            .map { it to if (it.goalKey == key) 1.0 else similarity(it.goalKey, key) }
            .filter { it.second >= 0.85 }
            .maxByOrNull { it.second }?.first
    }

    /** The element on this screen that is the same thing, or null unless exactly one clearly matches. */
    fun match(screen: Screen, role: String, label: String): ScreenNode? {
        if (label.isBlank()) return null
        val norm = label.trim().lowercase()
        val hits = screen.nodes.filter { it.role == role && it.enabled && !it.password && it.label.trim().lowercase() == norm }
        return hits.singleOrNull()
    }

    /** A step worth remembering, or null. */
    fun record(tool: String, input: JSONObject, screen: Screen, title: String): Step? {
        if (tool !in RECORDABLE || Safety.privateApp(screen) != null) return null
        val rest = JSONObject(input.toString()).apply { remove("element_id") }
        val id = input.optString("element_id")
        val node = if (id.isNotBlank()) screen.node(id) ?: return null else null
        if (node != null && (node.password || node.label.isBlank())) return null
        var aiText = false
        if (tool == "type_text" && input.optString("text").length > LONG_TEXT) {
            aiText = true
            rest.put("text", "")
        }
        return Step(tool, rest, node?.role.orEmpty(), node?.label.orEmpty().take(200), aiText, title.take(120))
    }

    fun save(list: List<Recipe>, r: Recipe): List<Recipe> = (listOf(r) + list.filterNot { it.app == r.app && it.goalKey == r.goalKey }).take(MAX)

    fun toJson(list: List<Recipe>): String = JSONArray(list.map { r ->
        JSONObject().put("app", r.app).put("goal", r.goal).put("goalKey", r.goalKey).put("summary", r.summary).put("uses", r.uses).put("at", r.at)
            .put("steps", JSONArray(r.steps.map { s -> JSONObject().put("tool", s.tool).put("input", s.input).put("role", s.role).put("label", s.label).put("aiText", s.aiText).put("title", s.title) }))
    }).toString()

    fun fromJson(text: String?): List<Recipe> = runCatching {
        val a = JSONArray(text ?: "[]")
        (0 until a.length()).map { i ->
            val o = a.getJSONObject(i)
            val st = o.getJSONArray("steps")
            Recipe(
                o.getString("app"), o.optString("goal"), o.getString("goalKey"),
                (0 until st.length()).map { j -> st.getJSONObject(j).let { s -> Step(s.getString("tool"), s.optJSONObject("input") ?: JSONObject(), s.optString("role"), s.optString("label"), s.optBoolean("aiText"), s.optString("title")) } },
                o.optString("summary"), o.optInt("uses"), o.optLong("at"),
            )
        }
    }.getOrDefault(emptyList())
}

/** Where the app keeps recipes (SharedPreferences on the phone, a list in tests). */
interface RecipeBook {
    fun all(): List<Memory.Recipe>
    fun put(all: List<Memory.Recipe>)
}
