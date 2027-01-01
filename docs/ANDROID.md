# Hepi on Android tablets: how it can work

> Status: the Hepi Android app (option 2) is built: see [../android/README.md](../android/README.md) and the Google Play guide in [ANDROID_PLAY.md](ANDROID_PLAY.md). The Firefox build (option 1) is still a plan.

An Android tablet can get Hepi in two ways. They can ship one after the other.

## 1. In the browser: Firefox for Android (quickest)

Chrome for Android still doesn't support extensions. **Firefox for Android does**, and it runs Manifest V3 extensions, so most of the Hepi extension can run there as it is.

| Works as on the computer | Needs changes |
|---|---|
| The floating panel (Shadow DOM), reading pages, filling forms, embedded forms, corrections, rules, documents | **Listening:** Firefox has no offscreen documents, so transcription runs in a hidden extension page or uses a speech server |
| Claude, other AI services, and a local model on the same network (for example Ollama on a PC at `http://192.168.x.x:11434`) | **Guide me screenshots:** `captureVisibleTab` behaves differently; fall back to page text |
| Approvals, safety rules, site notes | **Touch:** bigger targets (44 px), the panel as a bottom sheet on narrow screens, long-press instead of right-click menus |

Steps: a Firefox build (`browser_specific_settings`, background script instead of a service worker where needed), the touch layout, then publishing on addons.mozilla.org, where Android users install it from Firefox's add-ons menu.

Edge for Android also has extensions, but only a small, hand-picked list, so Hepi can't count on being allowed there.

## 2. Across all apps: a Hepi Android app (like Hepi Desktop)

This gives Hepi on top of every app, not only the browser.

| Piece | Android feature | What it does |
|---|---|---|
| Floating bubble and panel | "Display over other apps" (`SYSTEM_ALERT_WINDOW`) | The H bubble stays on top of every app, like the desktop one |
| Reading the screen | Accessibility service | Reads the text and buttons of the app on screen as a structured list, better than a screenshot for filling forms |
| Acting | Accessibility actions | Tap, type, scroll and go back, with the same approvals and safety rules as the desktop |
| Seeing charts and images | Screen capture (`MediaProjection`) | Screenshots for Guide me; Android shows its own "Hepi is capturing your screen" notice |
| Listening | On-device speech, or Whisper | Transcribes audio, offline if the tablet has the model |
| AI | Claude, other services, or an offline model | Offline: small models (about 3 to 4B, for example Qwen3 4B) run on tablets with 8 GB of memory or more; slower and less accurate than on a PC |

Things to plan for:
- **Google Play rules:** apps that use the accessibility service must explain why, show a clear notice, and get the person's consent; Play reviews these apps closely. Hepi's use (helping people do tasks with approval for every important step) has to be described honestly in the listing.
- **Android 13 and later** hide the accessibility switch for apps installed outside Play until the person allows "restricted settings" in the app's info page.
- **Safety stays the same:** never passwords, payment details or CAPTCHAs; always ask before submit, pay, delete, send or agree.
- **Battery:** Guide me looks again only when the screen changes, as on the desktop.

Suggested build: a native Kotlin app that reuses Hepi's prompts, tool definitions and safety rules, with the agent loop ported from the desktop app.

## Order

1. Touch-friendly panel and a Firefox build of the extension.
2. Hepi Android app: bubble, accessibility reading and acting, approvals.
3. Screenshots for Guide me, listening, offline models on the tablet.
