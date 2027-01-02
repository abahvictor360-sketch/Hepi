package app.hepi.android

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.RadioGroup
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import app.hepi.core.ControlMode
import app.hepi.core.Services
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** Setup: choose the AI, turn on the accessibility service (after a clear explanation), voice, profile. */
class MainActivity : Activity() {
    private lateinit var prefs: Prefs
    private val scope = MainScope()
    private val service by lazy { findViewById<Spinner>(R.id.service) }
    private val key by lazy { findViewById<EditText>(R.id.key) }
    private val url by lazy { findViewById<EditText>(R.id.url) }
    private val model by lazy { findViewById<EditText>(R.id.model) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        prefs = Prefs(this)

        service.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, Services.ALL.map { it.name })
        service.setSelection(Services.ALL.indexOfFirst { it.id == prefs.service }.coerceAtLeast(0))
        service.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(p: AdapterView<*>?, v: View?, pos: Int, id: Long) = showService()
            override fun onNothingSelected(p: AdapterView<*>?) {}
        }
        url.setText(prefs.url)
        showService()
        // A pasted key picks its service.
        key.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable?) {
                val guess = Services.guess(s.toString()) ?: return
                val i = Services.ALL.indexOfFirst { it.id == guess }
                if (i >= 0 && i != service.selectedItemPosition) service.setSelection(i)
            }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        findViewById<Button>(R.id.saveAi).setOnClickListener { saveAi() }
        findViewById<Button>(R.id.getKey).setOnClickListener {
            val page = selected().keyPage
            if (page.isNotBlank()) startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(page)))
        }
        findViewById<Button>(R.id.turnOn).setOnClickListener { askForAccessibility() }
        findViewById<Button>(R.id.allowMic).setOnClickListener { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1) }

        val p = prefs.profile()
        findViewById<EditText>(R.id.name).setText(p["Full name"])
        findViewById<EditText>(R.id.email).setText(p["Email"])
        findViewById<EditText>(R.id.phone).setText(p["Phone"])
        findViewById<EditText>(R.id.notes).setText(prefs.notes)
        findViewById<EditText>(R.id.rules).setText(prefs.rules)
        findViewById<RadioGroup>(R.id.mode).check(when (prefs.mode) { ControlMode.WATCH -> R.id.modeWatch; ControlMode.AUTO -> R.id.modeAuto; else -> R.id.modeConfirm })
        findViewById<CheckBox>(R.id.memory).apply {
            isChecked = prefs.memory
            setOnCheckedChangeListener { _, on -> prefs.memory = on }
        }
        findViewById<Button>(R.id.forgetMemory).setOnClickListener {
            val n = prefs.recipes.all().size
            prefs.recipes.put(emptyList())
            Toast.makeText(this, if (n == 0) "Nothing remembered yet." else "Forgot $n remembered task${if (n == 1) "" else "s"}.", Toast.LENGTH_SHORT).show()
        }
        findViewById<CheckBox>(R.id.readAloud).apply {
            isChecked = prefs.readAloud
            setOnCheckedChangeListener { _, on -> prefs.readAloud = on }
        }
        findViewById<Spinner>(R.id.guideEvery).apply {
            adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_dropdown_item, GUIDE_SECONDS.map { if (it < 60) "$it seconds" else "${it / 60} minute${if (it > 60) "s" else ""}" })
            setSelection(GUIDE_SECONDS.indexOf(prefs.guideSeconds).takeIf { it >= 0 } ?: 1)
        }
        findViewById<Button>(R.id.saveYou).setOnClickListener { saveYou() }
        findViewById<Button>(R.id.openApplications).setOnClickListener { startActivity(Intent(this, ApplicationsActivity::class.java)) }
        findViewById<Button>(R.id.useLicense).setOnClickListener {
            val box = findViewById<EditText>(R.id.licenseKey)
            val problem = PlanStore(this).activate(box.text.toString())
            Toast.makeText(this, problem ?: "Licence key saved.", Toast.LENGTH_LONG).show()
            if (problem == null) box.setText("")
            showPlan()
        }
        val version = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull().orEmpty()
        findViewById<TextView>(R.id.aboutVersion).text = getString(R.string.about_version, version)
    }

    /** Hepi Pro card: only in builds that can have a paywall. */
    private fun showPlan() {
        val store = PlanStore(this)
        findViewById<View>(R.id.proCard).visibility = if (store.possible) View.VISIBLE else View.GONE
        if (!store.possible) return
        val s = store.state()
        findViewById<TextView>(R.id.proStatus).text = when {
            !s.paywall -> "Everything in Hepi is included for everyone right now."
            s.pro -> "You have Hepi Pro${if (s.license?.label.isNullOrBlank()) "" else " (${s.license!!.label})"}. Everything is included."
            else -> "You're on the free plan" + (if (s.freeTasksPerDay > 0) ": ${store.usedToday()} of ${s.freeTasksPerDay} tasks used today." else ".") +
                (if (s.locked.isNotEmpty()) " Pro adds: ${s.locked.joinToString("; ") { it.title }}." else "") + (s.licenseProblem?.let { " $it" } ?: "")
        }
        findViewById<Button>(R.id.buyPro).apply {
            visibility = if (s.paywall && !s.pro && s.buyUrl.isNotEmpty()) View.VISIBLE else View.GONE
            setOnClickListener { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(s.buyUrl))) }
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        showPlan()
        prefs.applications.all().takeIf { it.isNotEmpty() }?.let { findViewById<TextView>(R.id.appsSummary).text = app.hepi.core.Applications.summary(it) }
        lifecycleScopeRefresh()
        findViewById<TextView>(R.id.status).setText(if (HepiService.running) R.string.status_on else R.string.status_off)
        findViewById<Button>(R.id.allowMic).isEnabled = checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
    }

    private fun selected() = Services.ALL[service.selectedItemPosition.coerceAtLeast(0)]

    private fun showService() {
        val s = selected()
        val custom = s.id == "custom"
        url.visibility = if (custom) View.VISIBLE else View.GONE
        findViewById<View>(R.id.urlLabel).visibility = url.visibility
        findViewById<Button>(R.id.getKey).visibility = if (s.keyPage.isBlank()) View.GONE else View.VISIBLE
        key.hint = if (custom) "Only if your server needs one" else "Paste your ${s.name.substringBefore(" (")} key"
        if (key.text.isBlank()) key.setText("")
        model.hint = s.model
        model.setText(prefs.model(s.id))
    }

    private fun saveAi() {
        val s = selected()
        prefs.service = s.id
        if (key.text.isNotBlank() && !prefs.setKey(s.id, key.text.toString())) {
            Toast.makeText(this, "This phone's secure storage refused to save the key. Restart the phone and try again.", Toast.LENGTH_LONG).show()
            return
        }
        prefs.url = url.text.toString().trim()
        prefs.setModel(s.id, model.text.toString().trim())
        key.setText("")
        Toast.makeText(this, if (prefs.key(s.id).isNotBlank() || s.id == "custom") getString(R.string.saved) else "Add a key to use ${s.name}", Toast.LENGTH_SHORT).show()
    }

    private fun saveYou() {
        prefs.saveProfile(text(R.id.name), text(R.id.email), text(R.id.phone))
        prefs.notes = text(R.id.notes)
        prefs.rules = text(R.id.rules)
        prefs.guideSeconds = GUIDE_SECONDS[findViewById<Spinner>(R.id.guideEvery).selectedItemPosition.coerceAtLeast(0)]
        prefs.mode = when (findViewById<RadioGroup>(R.id.mode).checkedRadioButtonId) { R.id.modeWatch -> ControlMode.WATCH; R.id.modeAuto -> ControlMode.AUTO; else -> ControlMode.CONFIRM }
        Toast.makeText(this, R.string.saved, Toast.LENGTH_SHORT).show()
    }

    /**
     * Google Play's rule for accessibility: explain clearly what's read and why, and get a clear yes,
     * before sending the person to the system switch.
     */
    private fun askForAccessibility() {
        AlertDialog.Builder(this)
            .setTitle(R.string.disclosure_title)
            .setMessage(R.string.disclosure_body)
            .setPositiveButton(R.string.disclosure_agree) { _, _ ->
                prefs.disclosureAccepted = true
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
            .setNegativeButton(R.string.disclosure_decline, null)
            .show()
    }

    /** Reads a new plan file in the background when one is due, then updates the card. */
    private fun lifecycleScopeRefresh() {
        val store = PlanStore(this)
        if (!store.possible) return
        scope.launch {
            store.refresh()
            if (!isFinishing) showPlan()
        }
    }

    private fun text(id: Int) = findViewById<EditText>(id).text.toString().trim()

    private companion object {
        val GUIDE_SECONDS = listOf(15, 30, 60, 120)
    }
}
