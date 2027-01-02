package app.hepi.android

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import app.hepi.core.Applications
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

/** Job applications: what Hepi sent and what you added, with status, notes and follow-up nudges. */
class ApplicationsActivity : Activity() {
    private val prefs by lazy { Prefs(this) }
    private lateinit var list: LinearLayout
    private lateinit var summary: TextView
    private lateinit var followUp: Button
    private val scope = kotlinx.coroutines.MainScope()

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun text(s: String, size: Float = 15f, bold: Boolean = false, color: Int = R.color.label) = TextView(this).apply {
        text = s
        textSize = size
        setTextColor(getColor(color))
        if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
        setPadding(0, dp(4), 0, dp(4))
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        minHeight = dp(48)
        setOnClickListener { onClick() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = getString(R.string.applications_title)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(32))
        }
        root.addView(text(getString(R.string.applications_title), 26f, bold = true).apply { isAccessibilityHeading = true })
        root.addView(text(getString(R.string.applications_lead), 14f, color = R.color.label2))
        summary = text("", 15f, bold = true, color = R.color.accent).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
        root.addView(summary)
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(button(getString(R.string.add_application)) { addDialog() })
            addView(button(getString(R.string.share_spreadsheet)) { share() })
        })
        followUp = button(getString(R.string.draft_followups)) { draftFollowUps() }
        root.addView(followUp)
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(list)
        setContentView(ScrollView(this).apply {
            setBackgroundColor(getColor(R.color.bg))
            addView(root)
        })
        render()
    }

    private fun render() {
        val all = prefs.applications.all()
        summary.text = Applications.summary(all)
        followUp.visibility = if (Applications.dueForFollowUp(all).isEmpty()) View.GONE else View.VISIBLE
        // Ask once for the follow-up reminder, when there's something to be reminded about.
        if (all.isNotEmpty() && !Reminders.allowed(this) && !prefs.askedNotifications) {
            prefs.askedNotifications = true
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        list.removeAllViews()
        val date = DateFormat.getDateInstance(DateFormat.MEDIUM)
        for (e in all) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundResource(R.drawable.card)
                setPadding(dp(16), dp(12), dp(16), dp(12))
                layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(12) }
            }
            card.addView(text(e.title, 16f, bold = true))
            val meta = buildString {
                append(if (e.status == Applications.Status.SAVED) "Saved " else "Applied ").append(date.format(Date(e.appliedAt)))
                if (e.where.isNotBlank() && !e.where.startsWith("http")) append(" · ").append(e.where)
                if (e.byHepi) append(" · by Hepi")
                if (Applications.needsFollowUp(e)) append(" · Follow up")
            }
            card.addView(text(meta, 13f, color = R.color.label2))
            if (e.where.startsWith("https://") || e.where.startsWith("http://")) {
                card.addView(button(getString(R.string.open_job)) { runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(e.where))) } })
            }
            val statuses = Applications.Status.entries
            card.addView(Spinner(this).apply {
                contentDescription = "Status of ${e.title}"
                adapter = ArrayAdapter(this@ApplicationsActivity, android.R.layout.simple_spinner_dropdown_item, statuses.map { it.label })
                setSelection(statuses.indexOf(e.status))
                minimumHeight = dp(48)
                onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                    override fun onItemSelected(p: AdapterView<*>?, v: View?, pos: Int, id: Long) {
                        if (statuses[pos] == e.status) return
                        prefs.applications.put(Applications.update(prefs.applications.all(), e.id, status = statuses[pos]))
                        render()
                    }
                    override fun onNothingSelected(p: AdapterView<*>?) {}
                }
            })
            if (e.notes.isNotBlank()) card.addView(text(e.notes, 14f))
            card.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(button(getString(R.string.edit_notes)) { notesDialog(e) })
                addView(button(getString(R.string.remove)) {
                    AlertDialog.Builder(this@ApplicationsActivity)
                        .setMessage("Remove ${e.title} from your list?")
                        .setPositiveButton(R.string.remove) { _, _ ->
                            prefs.applications.put(prefs.applications.all().filterNot { it.id == e.id })
                            render()
                        }
                        .setNegativeButton(android.R.string.cancel, null)
                        .show()
                })
            })
            list.addView(card)
        }
    }

    private fun field(hint: String, type: Int = InputType.TYPE_CLASS_TEXT) = EditText(this).apply {
        this.hint = hint
        inputType = type
        minHeight = dp(48)
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
    }

    private fun addDialog() {
        val company = field("Company")
        val role = field("Job title")
        val link = field("Link to the job (optional)", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), 0)
            addView(company)
            addView(role)
            addView(link)
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.add_application)
            .setView(box)
            .setPositiveButton(R.string.add_application) { _, _ ->
                val url = link.text.toString().trim()
                val where = if (url.startsWith("https://") || url.startsWith("http://")) url else ""
                val e = Applications.new(company.text.toString(), role.text.toString(), where, byHepi = false)
                if (e.company.isBlank() && e.role.isBlank()) {
                    Toast.makeText(this, "Add the company or the job title.", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                prefs.applications.put(Applications.upsert(prefs.applications.all(), e))
                render()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun notesDialog(e: Applications.Entry) {
        val notes = field("Interview date, contact, salary…", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES).apply {
            setText(e.notes)
            minLines = 3
        }
        AlertDialog.Builder(this)
            .setTitle(e.title)
            .setView(LinearLayout(this).apply { setPadding(dp(20), dp(8), dp(20), 0); addView(notes, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)) })
            .setPositiveButton(R.string.save) { _, _ ->
                prefs.applications.put(Applications.update(prefs.applications.all(), e.id, notes = notes.text.toString()))
                render()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /** One AI call, no screen: drafts emails the person sends themselves. */
    private fun draftFollowUps() {
        followUp.isEnabled = false
        followUp.text = getString(R.string.drafting)
        scope.launch {
            val text = try {
                val plan = PlanStore(this@ApplicationsActivity)
                plan.refresh()
                plan.useTask()?.let { throw app.hepi.core.AiError(it) }
                Applications.draftFollowUps(app.hepi.core.makeClient(prefs.ai()), prefs.applications.all(), app.hepi.core.profileText(prefs.profile(), prefs.notes))
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                "Couldn't draft them: ${e.message ?: "something went wrong"}"
            }
            followUp.isEnabled = true
            followUp.text = getString(R.string.draft_followups)
            showDrafts(text)
        }
    }

    private fun showDrafts(text: String) {
        AlertDialog.Builder(this)
            .setTitle(R.string.draft_followups)
            .setMessage(text)
            .setPositiveButton(R.string.copy) { _, _ ->
                getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("Follow-ups", text))
                Toast.makeText(this, "Copied.", Toast.LENGTH_SHORT).show()
            }
            .setNeutralButton(R.string.share) { _, _ ->
                startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), getString(R.string.share)))
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /** Shares the list as a spreadsheet (CSV text) with any app: email, Drive, Sheets. */
    private fun share() {
        val all = prefs.applications.all()
        if (all.isEmpty()) return Toast.makeText(this, "No applications to share yet.", Toast.LENGTH_SHORT).show()
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/csv"
            putExtra(Intent.EXTRA_SUBJECT, "My job applications")
            putExtra(Intent.EXTRA_TEXT, Applications.csv(all))
        }
        startActivity(Intent.createChooser(send, getString(R.string.share_spreadsheet)))
    }
}
