package app.hepi.android

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.hepi.core.AgentUi
import app.hepi.core.GuideReply
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.abs

/**
 * Hepi's bubble and panel, drawn over every app as accessibility overlays (no extra permission).
 * While a task runs the panel doesn't take keyboard focus, so the app underneath can be typed into.
 */
@SuppressLint("SetTextI18n", "ClickableViewAccessibility")
class Overlay(
    private val ctx: Context,
    private val onGoal: (String) -> Unit,
    private val onStop: () -> Unit,
    private val onGuide: (Boolean) -> Unit,
    private val readAloud: () -> Boolean,
) : AgentUi {
    private val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val night = (ctx.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    private val accent = color(if (night) 0xFF2DD4BF else 0xFF0F766E)
    private val onAccent = color(if (night) 0xFF06201D else 0xFFFFFFFF)
    private val attention = color(if (night) 0xFFFF9F5A else 0xFFB93A0C)
    private val surface = color(if (night) 0xF21C1D1F else 0xF7FFFFFF)
    private val label = color(if (night) 0xFFF4F4F5 else 0xFF18181B)
    private val label2 = color(if (night) 0xFFC2C2C8 else 0xFF4A4A50)
    private val fill = color(if (night) 0x3D787880 else 0x1F787880)

    private val bubble = ImageView(ctx)
    private val panel = LinearLayout(ctx)
    private val log = LinearLayout(ctx)
    private val scroll = ScrollView(ctx)
    private val cardArea = FrameLayout(ctx)
    private val statusLine = TextView(ctx)
    private val input = EditText(ctx)
    private val mic = Button(ctx)
    private val send = Button(ctx)
    private var bubbleParams = params(56, 56, focusable = false)
    private var panelParams = params(360, 480, focusable = true)
    private var panelShown = false
    var running = false
        private set
    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private lateinit var guideButton: Button
    private var guideOn = false
    private var guideBox: View? = null

    fun show() {
        buildBubble()
        buildPanel()
        bubbleParams.gravity = Gravity.END or Gravity.BOTTOM
        bubbleParams.x = dp(16); bubbleParams.y = dp(120)
        wm.addView(bubble, bubbleParams)
    }

    /** Set when the service is turned off: nothing may touch the windows after that. */
    @Volatile private var destroyed = false

    fun hide() {
        destroyed = true
        runCatching { wm.removeView(bubble) }
        if (panelShown) runCatching { wm.removeView(panel) }
        panelShown = false
        recognizer?.destroy()
        tts?.shutdown()
    }

    // ---------- Bubble ----------

    private fun buildBubble() {
        bubble.setImageResource(R.drawable.ic_hepi)
        bubble.setPadding(dp(14), dp(14), dp(14), dp(14))
        bubble.background = round(surface, dp(28).toFloat())
        bubble.elevation = dp(6).toFloat()
        bubble.contentDescription = "Open Hepi assistant"
        var downX = 0f; var downY = 0f; var startX = 0; var startY = 0; var moved = false
        bubble.setOnTouchListener { _, e ->
            when (e.action) {
                MotionEvent.ACTION_DOWN -> { downX = e.rawX; downY = e.rawY; startX = bubbleParams.x; startY = bubbleParams.y; moved = false }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX; val dy = e.rawY - downY
                    if (abs(dx) > dp(6) || abs(dy) > dp(6)) moved = true
                    if (moved) { bubbleParams.x = startX - dx.toInt(); bubbleParams.y = startY - dy.toInt(); wm.updateViewLayout(bubble, bubbleParams) }
                }
                MotionEvent.ACTION_UP -> if (!moved) togglePanel(true)
            }
            true
        }
    }

    // ---------- Panel ----------

    private fun buildPanel() {
        panel.orientation = LinearLayout.VERTICAL
        panel.background = round(surface, dp(24).toFloat())
        panel.elevation = dp(12).toFloat()
        panel.setPadding(dp(14), dp(10), dp(14), dp(12))

        val header = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        header.addView(ImageView(ctx).apply { setImageResource(R.drawable.ic_hepi) }, LinearLayout.LayoutParams(dp(22), dp(22)))
        header.addView(text("Hepi", 16f, label, bold = true).apply { setPadding(dp(8), 0, 0, 0) }, LinearLayout.LayoutParams(0, -2, 1f))
        guideButton = smallButton("Guide me") { onGuide(!guideOn) }
        guideButton.contentDescription = "Guide me: watch my screen and suggest what to do. Off."
        header.addView(guideButton, LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(6) })
        header.addView(smallButton("Minimise") { togglePanel(false) })
        panel.addView(header)

        statusLine.setTextColor(label2); statusLine.textSize = 13f
        statusLine.setPadding(0, dp(4), 0, dp(4))
        statusLine.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        panel.addView(statusLine)

        log.orientation = LinearLayout.VERTICAL
        scroll.addView(log)
        panel.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        panel.addView(cardArea, LinearLayout.LayoutParams(-1, -2))

        val composer = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; background = round(fill, dp(22).toFloat()); setPadding(dp(12), 0, dp(4), 0) }
        input.hint = "Tell Hepi what to do…"
        input.setHintTextColor(label2); input.setTextColor(label); input.textSize = 15f
        input.background = null
        input.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        input.imeOptions = EditorInfo.IME_ACTION_SEND
        input.setOnEditorActionListener { _, id, ev -> if (id == EditorInfo.IME_ACTION_SEND || ev?.keyCode == KeyEvent.KEYCODE_ENTER) { submit(); true } else false }
        composer.addView(input, LinearLayout.LayoutParams(0, dp(48), 1f))
        mic.text = "🎤"; mic.contentDescription = "Talk: type by voice"
        styleRound(mic, fill, label); mic.setOnClickListener { toggleMic() }
        composer.addView(mic, LinearLayout.LayoutParams(dp(44), dp(44)))
        send.text = "→"; send.contentDescription = "Send"
        styleRound(send, accent, onAccent); send.setOnClickListener { tts?.stop(); if (running) onStop() else submit() }
        composer.addView(send, LinearLayout.LayoutParams(dp(44), dp(44)).apply { leftMargin = dp(4) })
        panel.addView(composer, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })

        chips()
    }

    private fun chips() {
        val row = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
        row.addView(text("I can read what's on screen, fill in forms, write messages and tap through apps for you. I ask before anything important.", 14f, label2))
        for ((title, goal) in listOf(
            "What's on my screen?" to "What's on my screen? Explain it briefly.",
            "Fill this form" to "Fill in the form on this screen using my profile. Ask me for anything missing, and let me check before it's sent.",
            "Write a reply" to "Read this conversation and write a natural reply in my voice in the message box. Don't send it.",
        )) row.addView(smallButton(title) { start(goal) }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
        log.addView(row)
    }

    private fun togglePanel(open: Boolean) {
        if (open && !panelShown) {
            val dm = ctx.resources.displayMetrics
            // Tablets get a roomier panel; phones keep it compact so the app stays visible.
            val tablet = ctx.resources.configuration.smallestScreenWidthDp >= 600
            panelParams.width = minOf(dp(if (tablet) 460 else 380), dm.widthPixels - dp(24))
            panelParams.height = minOf(dp(if (tablet) 720 else 520), (dm.heightPixels * if (tablet) 0.7 else 0.6).toInt())
            panelParams.gravity = Gravity.END or Gravity.BOTTOM
            panelParams.x = dp(12); panelParams.y = dp(24)
            setFocusable(!running)
            if (runCatching { wm.addView(panel, panelParams) }.isFailure) return
            panelShown = true
            bubble.visibility = View.GONE
            bubble.contentDescription = "Open Hepi assistant"
        } else if (!open && panelShown) {
            runCatching { wm.removeView(panel) }
            panelShown = false
            bubble.visibility = View.VISIBLE
        }
    }

    private fun setFocusable(on: Boolean) {
        panelParams.flags = if (on) WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL else WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        if (panelShown) runCatching { wm.updateViewLayout(panel, panelParams) }
    }

    private fun submit() {
        val goal = input.text.toString().trim()
        if (goal.isEmpty()) return
        input.setText("")
        start(goal)
    }

    private fun start(goal: String) {
        if (running) return
        tts?.stop()
        log.removeAllViews()
        guideBox = null
        addLine(goal, user = true)
        onGoal(goal)
    }

    /** Called by the service when a task starts or ends. */
    fun setRunning(on: Boolean) = post {
        running = on
        send.text = if (on) "■" else "→"
        send.contentDescription = if (on) "Stop Hepi" else "Send"
        input.isEnabled = !on
        mic.isEnabled = !on
        if (!on) statusLine.text = ""
        setFocusable(!on)
        togglePanel(true)
    }

    // ---------- AgentUi ----------

    override fun status(text: String) = post { statusLine.text = text }

    override fun say(text: String) = post {
        addLine(text, user = false)
        speak(text)
    }

    // ---------- Guide me ----------

    /** Called by the service when Guide me turns on or off, or has news. */
    fun guideState(on: Boolean, note: String) = post {
        guideOn = on
        guideButton.text = if (on) "Guide me: on" else "Guide me"
        guideButton.background = round(if (on) accent else fill, dp(22).toFloat())
        guideButton.setTextColor(if (on) onAccent else label)
        guideButton.contentDescription = "Guide me: watch my screen and suggest what to do. ${if (on) "On" else "Off"}."
        if (!running && note.isNotBlank()) statusLine.text = note
        else if (!running && on) statusLine.text = ""
    }

    /** Shows what Guide me thinks of the screen, with a Do it button for each suggestion. */
    fun guide(r: GuideReply, onUse: () -> Unit) = post {
        if (running) return@post
        guideBox?.let { log.removeView(it) }
        val box = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL; background = round(fill, dp(16).toFloat()); setPadding(dp(12), dp(10), dp(12), dp(10)) }
        box.addView(text("Guide me", 12f, label2, bold = true))
        box.addView(text(r.summary, 15f, label).apply { setTextIsSelectable(true) })
        for (sugg in r.suggestions) {
            val line = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(6), 0, 0) }
            line.addView(text(sugg, 14f, label), LinearLayout.LayoutParams(0, -2, 1f))
            line.addView(smallButton("Do it", primary = true) { onUse(); start(sugg) }.apply { contentDescription = "Do it: $sugg" })
            box.addView(line)
        }
        log.addView(box, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
        guideBox = box
        scrollDown()
        if (!panelShown) bubble.contentDescription = "Hepi has suggestions for this screen. Tap to see them."
        box.announceForAccessibility("Guide me: ${r.summary}")
    }

    // ---------- Read aloud ----------

    private fun speak(text: String) {
        if (destroyed || !readAloud()) return
        val clean = text.replace(Regex("[*_#`>]"), "").take(3000)
        val engine = tts
        if (engine == null) {
            tts = TextToSpeech(ctx) { status ->
                ttsReady = status == TextToSpeech.SUCCESS
                if (ttsReady) tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "hepi")
            }
        } else if (ttsReady) {
            engine.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "hepi")
        }
    }

    override fun step(title: String, detail: String, state: String) = post {
        val mark = when (state) { "done" -> "✓"; "failed" -> "!"; "skipped" -> "–"; else -> "○" }
        val v = text("$mark  $title${if (detail.isNotBlank()) "\n    ${detail.take(140)}" else ""}", 13f, if (state == "waiting") attention else label2)
        v.setPadding(0, dp(3), 0, dp(3))
        log.addView(v); scrollDown()
    }

    override suspend fun approve(title: String, detail: String): Boolean {
        val answer = CompletableDeferred<Boolean>()
        post {
            card(title, detail) { box ->
                box.addView(row(smallButton("Approve", primary = true) { answer.complete(true) }, smallButton("Don't do it") { answer.complete(false) }))
            }
        }
        // finally: a stopped task (cancelled while waiting) mustn't leave the card on screen.
        try {
            return answer.await()
        } finally {
            post { cardArea.removeAllViews() }
        }
    }

    override suspend fun ask(question: String): String? {
        val answer = CompletableDeferred<String?>()
        post {
            setFocusable(true)
            card("Hepi needs to know", question) { box ->
                val field = EditText(ctx).apply { setTextColor(label); hint = "Your answer"; setHintTextColor(label2) }
                box.addView(field)
                box.addView(row(smallButton("Send", primary = true) { answer.complete(field.text.toString()) }, smallButton("Skip") { answer.complete(null) }))
                field.requestFocus()
            }
        }
        try {
            return answer.await()
        } finally {
            post { cardArea.removeAllViews(); setFocusable(!running) }
        }
    }

    override suspend fun handOver(reason: String) {
        val done = CompletableDeferred<Unit>()
        post {
            card("Your turn", "$reason\n\nHepi will wait. Press Continue when you're done.") { box ->
                box.addView(row(smallButton("Continue", primary = true) { done.complete(Unit) }))
            }
            togglePanel(false) // get out of the way; the bubble shows a dot
            bubble.background = round(attention, dp(28).toFloat())
            bubble.contentDescription = "Hepi is waiting for you. Tap to continue."
        }
        try {
            done.await()
        } finally {
            post { cardArea.removeAllViews(); bubble.background = round(surface, dp(28).toFloat()); bubble.contentDescription = "Open Hepi assistant" }
        }
    }

    /** Hides the bubble and panel while a picture of the screen is taken. */
    suspend fun hideAll(hide: Boolean) = withContext(Dispatchers.Main) {
        val v = if (hide) View.INVISIBLE else View.VISIBLE
        panel.visibility = v
        if (!panelShown) bubble.visibility = v
    }

    /** Hides the panel for a moment so a finger-like tap lands on the app, not on Hepi. */
    suspend fun hideForGesture(hide: Boolean) = withContext(Dispatchers.Main) {
        panel.visibility = if (hide) View.INVISIBLE else View.VISIBLE
    }

    // ---------- Voice ----------

    private fun toggleMic() {
        recognizer?.let { it.stopListening(); return }
        if (!SpeechRecognizer.isRecognitionAvailable(ctx)) return status("Voice typing isn't available on this device.")
        val r = SpeechRecognizer.createSpeechRecognizer(ctx)
        recognizer = r
        mic.background = round(attention, dp(22).toFloat())
        status("Listening… tap the mic again when you're done.")
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(b: Bundle) {
                val words = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                if (words.isNotBlank()) input.append((if (input.text.isNotBlank()) " " else "") + words)
                end("")
            }
            override fun onError(error: Int) = end(if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) "Allow the microphone in the Hepi app first." else "I didn't catch that. Try again.")
            override fun onPartialResults(b: Bundle) { b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let { statusLine.text = "“$it”" } }
            override fun onReadyForSpeech(p: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(v: Float) {}
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(t: Int, p: Bundle?) {}
        })
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM).putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true))
    }

    private fun end(note: String) {
        recognizer?.destroy(); recognizer = null
        styleRound(mic, fill, label)
        statusLine.text = note
    }

    // ---------- Helpers ----------

    private fun addLine(s: String, user: Boolean) {
        val v = text(s, 15f, if (user) onAccent else label)
        v.background = round(if (user) accent else fill, dp(16).toFloat())
        v.setPadding(dp(12), dp(8), dp(12), dp(8))
        v.setTextIsSelectable(!user)
        log.addView(v, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(6); gravity = if (user) Gravity.END else Gravity.START })
        scrollDown()
    }

    private fun card(title: String, detail: String, fill: (LinearLayout) -> Unit) {
        cardArea.removeAllViews()
        val box = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(12), dp(10), dp(12), dp(10)) }
        box.background = GradientDrawable().apply { cornerRadius = dp(16).toFloat(); setStroke(dp(1), attention); setColor(surface) }
        box.addView(text(title, 15f, label, bold = true))
        if (detail.isNotBlank()) box.addView(text(detail, 14f, label2).apply { setPadding(0, dp(4), 0, dp(6)) })
        fill(box)
        cardArea.addView(box)
        box.announceForAccessibility("Hepi needs you. $title")
        togglePanel(true)
    }

    private fun row(vararg b: View) = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; b.forEach { addView(it, LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(8) }) } }

    private fun smallButton(t: String, primary: Boolean = false, onClick: () -> Unit) = Button(ctx).apply {
        text = t; isAllCaps = false; textSize = 14f; minHeight = dp(44); minimumHeight = dp(44)
        setTextColor(if (primary) onAccent else label)
        background = round(if (primary) accent else fill, dp(22).toFloat())
        setPadding(dp(16), 0, dp(16), 0)
        setOnClickListener { onClick() }
    }

    private fun styleRound(b: Button, bg: Int, fg: Int) { b.background = round(bg, dp(22).toFloat()); b.setTextColor(fg); b.isAllCaps = false; b.setPadding(0, 0, 0, 0) }

    private fun text(s: String, size: Float, c: Int, bold: Boolean = false) = TextView(ctx).apply {
        text = s; textSize = size; setTextColor(c); if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
        setLineSpacing(0f, 1.15f)
    }

    private fun round(c: Int, r: Float) = GradientDrawable().apply { setColor(c); cornerRadius = r }
    private fun scrollDown() = scroll.post { scroll.fullScroll(View.FOCUS_DOWN) }
    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), ctx.resources.displayMetrics).toInt()
    private fun color(v: Long) = v.toInt()
    private val main = Handler(Looper.getMainLooper())
    private fun post(block: () -> Unit) { main.post { if (!destroyed) runCatching(block) } }

    private fun params(w: Int, h: Int, focusable: Boolean) = WindowManager.LayoutParams(
        dp(w), dp(h),
        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or (if (focusable) 0 else WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE),
        PixelFormat.TRANSLUCENT,
    )
}
