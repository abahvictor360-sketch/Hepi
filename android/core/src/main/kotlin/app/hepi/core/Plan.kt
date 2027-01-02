package app.hepi.core

import org.json.JSONObject
import java.math.BigInteger
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/**
 * Hepi Pro: a paywall that is OFF until the developer turns it on with a signed plan file (see
 * licensing/ in the repository). Same rules as the extension and desktop app (shared/plan.ts).
 *
 * No key built in, no plan file, a plan that doesn't verify, or an expired plan all mean
 * "everything is free". Licence keys are checked offline against the same key.
 */
object Plan {
    enum class Feature(val id: String, val title: String) {
        RESEARCH("research", "Deep research"),
        GUIDE("guide", "Guide me"),
        MEMORY("memory", "Repeating tasks from memory"),
        COMPUTER("computer", "Handing tasks to the Hepi desktop app"),
        LOCAL("local", "Offline models on your own computer"),
        VOICE("voice", "Microphone and transcription"),
    }

    data class Config(
        val paywall: Boolean,
        val issued: Long,
        val expires: Long,
        val pro: List<Feature>,
        val freeTasksPerDay: Int,
        val buyUrl: String,
        val message: String,
        val revoked: Set<String>,
    )

    data class License(val id: String, val expires: Long, val label: String)

    data class State(
        val paywall: Boolean = false,
        val pro: Boolean = false,
        val locked: List<Feature> = emptyList(),
        val freeTasksPerDay: Int = 0,
        val buyUrl: String = "",
        val message: String = "",
        val license: License? = null,
        val licenseProblem: String? = null,
    )

    val FREE_FOR_ALL = State()

    private fun b64url(s: String): ByteArray = Base64.getUrlDecoder().decode(s.trimEnd('='))

    /** Checks "HEPI1.<payload>.<signature>" against the public key; the payload JSON if genuine. */
    fun verify(token: String, publicKey: String): JSONObject? {
        if (publicKey.isBlank()) return null
        val parts = token.trim().replace(Regex("\\s+"), "").split('.')
        if (parts.size != 3 || parts[0] != "HEPI1") return null
        return try {
            val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(b64url(publicKey.trim())))
            val sig = Signature.getInstance("SHA256withECDSA")
            sig.initVerify(key)
            sig.update("${parts[0]}.${parts[1]}".toByteArray(Charsets.US_ASCII))
            if (!sig.verify(rawToDer(b64url(parts[2])))) null else JSONObject(String(b64url(parts[1]), Charsets.UTF_8))
        } catch (e: Exception) {
            null
        }
    }

    /** The signature is r||s (64 bytes, as WebCrypto makes it); Java wants it DER-encoded. */
    internal fun rawToDer(raw: ByteArray): ByteArray {
        require(raw.size == 64) { "bad signature" }
        fun int(b: ByteArray): ByteArray {
            val v = BigInteger(1, b).toByteArray() // adds a leading 0 when the top bit is set
            return byteArrayOf(0x02, v.size.toByte()) + v
        }
        val body = int(raw.copyOfRange(0, 32)) + int(raw.copyOfRange(32, 64))
        return byteArrayOf(0x30, body.size.toByte()) + body
    }

    fun config(j: JSONObject?): Config? {
        if (j == null || j.optInt("v") != 1 || j.optString("kind") != "plan" || !j.has("paywall")) return null
        val pro = j.optJSONArray("pro") ?: return null
        val features = (0 until pro.length()).mapNotNull { i -> Feature.entries.firstOrNull { it.id == pro.optString(i) } }
        val revoked = j.optJSONArray("revoked")?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } ?: emptySet()
        return Config(j.optBoolean("paywall"), j.optLong("issued"), j.optLong("expires"), features, j.optInt("freeTasksPerDay"), j.optString("buyUrl"), j.optString("message").take(200), revoked)
    }

    fun license(j: JSONObject?): License? {
        if (j == null || j.optInt("v") != 1 || j.optString("kind") != "license" || j.optString("plan") != "pro" || j.optString("id").isBlank()) return null
        return License(j.optString("id"), j.optLong("expires"), j.optString("label").take(60))
    }

    /** What the person can use, from the verified plan and licence (either may be missing). */
    fun decide(plan: Config?, license: License?, nowSeconds: Long = System.currentTimeMillis() / 1000): State {
        if (plan == null || !plan.paywall || (plan.expires > 0 && plan.expires < nowSeconds)) return State(license = license)
        var problem: String? = null
        var pro = false
        if (license != null) {
            when {
                license.expires > 0 && license.expires < nowSeconds -> problem = "This licence key has expired."
                license.id in plan.revoked -> problem = "This licence key is no longer valid. Contact support if you think that's a mistake."
                else -> pro = true
            }
        }
        return State(
            paywall = true,
            pro = pro,
            locked = if (pro) emptyList() else plan.pro,
            freeTasksPerDay = if (pro) 0 else plan.freeTasksPerDay.coerceAtLeast(0),
            buyUrl = plan.buyUrl.takeIf { it.startsWith("https://") }.orEmpty(),
            message = plan.message,
            license = license,
            licenseProblem = problem,
        )
    }

    /** A newer genuine plan replaces an older one, never the reverse. */
    fun newer(current: Config?, incoming: Config?): Config? = when {
        incoming == null -> current
        current == null -> incoming
        incoming.issued >= current.issued -> incoming
        else -> current
    }

    fun buyLine(s: State) = if (s.buyUrl.isNotEmpty()) " Get it at ${s.buyUrl}, then enter your licence key in the Hepi app." else " Enter a licence key in the Hepi app to unlock it."

    fun lockedMessage(s: State, f: Feature): String? = if (f in s.locked) "${f.title} is part of Hepi Pro.${buyLine(s)}" else null

    fun overLimitMessage(s: State) = "You've used today's ${s.freeTasksPerDay} free tasks. The count starts again tomorrow. Hepi Pro has unlimited tasks.${buyLine(s)}"
}
