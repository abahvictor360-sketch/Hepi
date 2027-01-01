# Hepi for Android (phones and tablets)

Hepi floats over every app as a small **H** bubble. Tap it, say or type what you want, and Hepi reads the screen and taps, types and scrolls for you through Android's accessibility features. It asks before anything important and never touches passwords, payment details or CAPTCHAs.

> Status: first version. It builds, passes lint, and its brain (agent, safety rules, AI clients) is covered by tests. It hasn't been tried on a real device yet.

## What it can do

- **Answer questions about the screen** ("What's on my screen?").
- **Do tasks across apps:** open an app, fill in a form, write a message, move through screens. Each tap and word shows in the panel.
- **Type by voice:** the mic in the panel uses Android's own speech recognition.
- **Use your AI:** Claude, OpenAI, Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI (Grok), or your own server (for example Ollama on your computer at `http://192.168.1.20:11434/v1`). Paste a key and Hepi recognises the service.
- **Follow your rules** and use your profile (name, email, phone, notes) for forms.
- **Control modes:** Watch (only reads), Confirm (asks before each tap), Auto (asks only before important steps).

**Always, in code:** Hepi asks before sending, paying, buying, deleting, installing, agreeing or submitting. It never types passwords, sign-in codes or card details. It hands CAPTCHAs to you. It won't act in permission screens, app installers or its own settings. It reads the screen only while a task runs.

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

- Screenshots (for charts and images) with Android's screen capture, shown with Android's own notice.
- Reading replies aloud; on-device speech-to-text.
- Working with Hepi Desktop and the browser extension (hand tasks between devices).
- A tablet layout for the panel.

## About

Hepi is made by **letvicdoit**: [letvicdoit.com](https://letvicdoit.com).
