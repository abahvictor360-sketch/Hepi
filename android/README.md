# Hepi for Android (phones and tablets)

Hepi floats over every app as a small **H** bubble. Tap it, say or type what you want, and Hepi reads the screen and taps, types and scrolls for you through Android's accessibility features. It asks before anything important and never touches passwords, payment details or CAPTCHAs.

> Status: first version. It builds, passes lint, and its brain (agent, safety rules, AI clients) is covered by tests. It hasn't been tried on a real device yet.

## What it can do

- **Answer questions about the screen** ("What's on my screen?").
- **Do tasks across apps:** open an app, fill in a form, write a message, move through screens. Each tap and word shows in the panel.
- **Read charts and pictures:** when the text on screen isn't enough (a price chart, a photo, a map, a game), Hepi takes a picture of the screen and looks at it (Android 11 and later). Never on screens with passwords, payment details or CAPTCHAs. On charts it describes what it sees and says it's not financial advice; on betting and crash games it says plainly that results are random.
- **Guide me:** tap **Guide me** in the panel and Hepi watches as you use your phone. When the screen changes (at most every 30 seconds by default, set in the app), it explains what's there, what's likely to happen next, and suggests up to three things to do, each with a **Do it** button. It only suggests. It pauses itself after 20 updates you didn't use, and it sends only your rules, not your profile.
- **Type by voice and listen:** the mic in the panel uses Android's own speech recognition, and Hepi can read its replies aloud (turn it on in the app).
- **Tablets:** the panel is roomier on tablets.
- **Use your AI:** Claude, OpenAI, Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI (Grok), or your own server (for example Ollama on your computer at `http://192.168.1.20:11434/v1`). Paste a key and Hepi recognises the service.
- **Follow your rules** and use your profile (name, email, phone, notes) for forms.
- **Control modes:** Watch (only reads), Confirm (asks before each tap), Auto (asks only before important steps).
- **Task memory:** finished tasks are remembered per app. Ask again and Hepi repeats the steps without the AI, with the usual checks and approvals. The AI takes over if the screen has changed. Turn it off or forget everything in the app.
- **Stays out of private apps:** in banking, payment, wallet, password and authenticator apps, Hepi reads nothing, sends nothing and does nothing except Back and Home. Guide me goes quiet there too.
- **Notices when it's stuck:** if the same step on the same screen doesn't work three times, it tries something else or stops and asks you.

**Always, in code:** Hepi asks before sending, paying, buying, deleting, installing, agreeing or submitting. It never types passwords, sign-in codes or card details. It hands CAPTCHAs to you. It won't act in permission screens, app installers or its own settings. It reads the screen only while a task runs or Guide me is on.

### Job applications
Every job application Hepi sends from an app is added to **Job applications** (open it from the main screen). The AI records it when it finishes, and if it forgets, Hepi adds it as soon as you approve the final Submit on an application screen. You can add your own, set a status, keep notes, see **Follow up** after a week with no news, and share the list as a spreadsheet through email, Drive or any app. The list stays on your phone.

When an application has had no news for a week, Hepi sends you a notification (at most once a day; Android asks you to allow notifications the first time you open Job applications). **Draft follow-ups** writes short follow-up emails you can copy or share. Hepi never sends them.

## Build

Needs JDK 17 or newer and the Android SDK (platform 36).

```bash
cd android
echo "sdk.dir=/path/to/Android/Sdk" > local.properties
./gradlew :core:test          # the agent, safety rules and AI clients (runs anywhere, no phone needed)
./gradlew :app:assembleDebug  # app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:lintDebug
```

## Install and turn on

1. Install the APK (`adb install app/build/outputs/apk/debug/app-debug.apk`, or open the file on the device).
2. Open **Hepi**, paste your AI key and press **Save**.
3. Press **Turn on**. Hepi explains what it reads and why; press **Agree and open settings**, then turn on **Hepi assistant**.
   - If the switch is greyed out (Android 13 and later, for apps installed outside Google Play): open **Settings → Apps → Hepi**, tap **⋮**, choose **Allow restricted settings**, then try again.
4. Optional: **Allow the microphone** to type by voice.
5. The H bubble appears on every screen. Drag it anywhere; tap it to open the panel.

## How it's built

| Part | Where | What it does |
|---|---|---|
| `core/` | plain Kotlin | The agent loop, tools, system prompt, safety rules, screen-to-text and AI clients. Tested on any computer. |
| `HepiService` | accessibility service | Shows the bubble and panel, reads the screen and acts only while a task runs. |
| `ScreenReader` | accessibility | Turns the app in front into numbered elements; taps (or a finger-like tap when an app draws its own buttons), types, scrolls, Back, Home, opens apps. |
| `Overlay` | accessibility overlay | The bubble and panel: steps, approvals, questions, "Your turn" hand-over, mic. No "display over other apps" permission needed. |
| `Prefs` | on the device | Settings, with API keys encrypted by the Android Keystore. Nothing is backed up to the cloud. |

## Google Play

Apps that use the accessibility service are reviewed closely. The listing, the in-app explanation and the declaration answers are in [../docs/ANDROID_PLAY.md](../docs/ANDROID_PLAY.md).

## Next

- On-device speech-to-text.
- Working with Hepi Desktop and the browser extension (hand tasks between devices).
- Trying it on real phones and tablets.

## About

Hepi is made by **letvicdoit**: [letvicdoit.com](https://letvicdoit.com).
