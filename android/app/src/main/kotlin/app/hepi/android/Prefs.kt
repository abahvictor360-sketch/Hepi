package app.hepi.android

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.hepi.core.AiSettings
import app.hepi.core.ControlMode
import app.hepi.core.ApplicationBook
import app.hepi.core.Applications
import app.hepi.core.Memory
import app.hepi.core.RecipeBook
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hepi's settings, on this device only. API keys are encrypted with a key from Android's Keystore,
 * which never leaves the device. Backups are off (allowBackup=false), so nothing goes to the cloud.
 */
class Prefs(context: Context) {
    private val p = context.getSharedPreferences("hepi", Context.MODE_PRIVATE)

    var service: String
        get() = p.getString("service", "claude")!!
        set(v) = p.edit().putString("service", v).apply()
    /** Each service keeps its own model name: a Claude model means nothing to OpenAI. */
    fun model(service: String = this.service): String =
        p.getString("model_$service", null) ?: (if (service == this.service) p.getString("model", "")!! else "")
    fun setModel(service: String, v: String) = p.edit().putString("model_$service", v).apply()
    var url: String
        get() = p.getString("url", "")!!
        set(v) = p.edit().putString("url", v).apply()
    var mode: ControlMode
        get() = runCatching { ControlMode.valueOf(p.getString("mode", "CONFIRM")!!) }.getOrDefault(ControlMode.CONFIRM)
        set(v) = p.edit().putString("mode", v.name).apply()
    /** Task memory: repeat finished tasks without the AI. */
    var memory: Boolean
        get() = p.getBoolean("memory", true)
        set(v) = p.edit().putBoolean("memory", v).apply()

    /** Remembered tasks, on this phone only. */
    val recipes = object : RecipeBook {
        override fun all() = Memory.fromJson(p.getString("recipes", null))
        override fun put(all: List<Memory.Recipe>) = p.edit().putString("recipes", Memory.toJson(all)).apply()
    }

    /** Job applications, on this phone only. */
    val applications = object : ApplicationBook {
        override fun all() = Applications.fromJson(p.getString("applications", null))
        override fun put(all: List<Applications.Entry>) = p.edit().putString("applications", Applications.toJson(all)).apply()
    }

    /** The day the follow-up reminder was last shown (once a day at most). */
    var askedNotifications: Boolean
        get() = p.getBoolean("askedNotifications", false)
        set(v) = p.edit().putBoolean("askedNotifications", v).apply()

    var followUpNoticeDay: String
        get() = p.getString("followUpNoticeDay", "")!!
        set(v) = p.edit().putString("followUpNoticeDay", v).apply()

    var readAloud: Boolean
        get() = p.getBoolean("readAloud", false)
        set(v) = p.edit().putBoolean("readAloud", v).apply()
    /** Guide me looks again at most this often. */
    var guideSeconds: Int
        get() = p.getInt("guideSeconds", 30)
        set(v) = p.edit().putInt("guideSeconds", v).apply()
    var disclosureAccepted: Boolean
        get() = p.getBoolean("disclosure", false)
        set(v) = p.edit().putBoolean("disclosure", v).apply()
    var rules: String
        get() = p.getString("rules", "")!!
        set(v) = p.edit().putString("rules", v).apply()
    var notes: String
        get() = p.getString("notes", "")!!
        set(v) = p.edit().putString("notes", v).apply()

    fun profile(): Map<String, String> = linkedMapOf(
        "Full name" to p.getString("name", "")!!,
        "Email" to p.getString("email", "")!!,
        "Phone" to p.getString("phone", "")!!,
    )

    fun saveProfile(name: String, email: String, phone: String) = p.edit().putString("name", name).putString("email", email).putString("phone", phone).apply()

    /** Each service keeps its own key. */
    fun key(service: String = this.service): String = p.getString("key_$service", null)?.let(::decrypt).orEmpty()
    /** Saves a key, encrypted. False if the phone's secure key store refused (rare, but it mustn't crash). */
    fun setKey(service: String, key: String): Boolean = runCatching {
        p.edit().putString("key_$service", if (key.isBlank()) null else encrypt(key.trim())).apply()
    }.isSuccess

    fun ai() = AiSettings(service, key(), model(), url)

    // ---------- Keystore ----------

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, secretKey()) }
        val out = c.iv + c.doFinal(plain.toByteArray())
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    private fun decrypt(enc: String): String? = runCatching {
        val all = Base64.decode(enc, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, all, 0, 12)) }
        String(c.doFinal(all, 12, all.size - 12))
    }.getOrNull()

    private companion object { const val ALIAS = "hepi-keys" }
}
