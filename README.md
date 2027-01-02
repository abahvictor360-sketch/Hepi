<img src="brand/hepi-logo.svg" alt="Hepi" width="240">

Hepi is a personal AI assistant that sits on top of your screen, understands what it sees, and does tasks for you, such as filling out multi-page job applications, while you stay in control.

- **Phase 1:** Hepi browser extension (Chrome, Edge, Brave): form filling and website tasks
- **Phase 2:** Hepi desktop app: always-on-top panel and control of desktop apps
- **Phase 2b:** Hepi for Android: a bubble over every app that reads the screen and taps or types for you
- **Phase 3:** Trading assistant: chart reading, alerts and demo-account trading

See the full plan in [docs/DESIGN.md](docs/DESIGN.md).

## Status

Phase 1 is working: the browser extension is in [extension/](extension/). See [extension/README.md](extension/README.md) to install and use it. It fills multi-page forms (including ones embedded from other sites), uses the CV and documents you upload, and has a **Guide me** mode that watches the page and suggests what to do next. It can also listen to audio or video on a page and type out what's said, fix mistakes in text that's already there (you approve each change), move between pages, follow **your own rules**, and run on a **free offline model** (one click to install) or **another AI service** (OpenAI, Gemini, Grok, Groq, OpenRouter, Mistral, DeepSeek: just paste a key) if you don't use Claude. New users get a step-by-step setup. It can **read a whole page** (it scrolls through it) and give a detailed summary or answer questions from what it read, **research a topic** across many pages and write a report with sources, write in a **natural, human voice**, and you can **talk to it** with the mic in the chat box.

Phase 2 has started: **Hepi Desktop** is in [desktop/](desktop/). It's an always-on-top button that sees your screen and uses the mouse and keyboard for you (Windows and Linux; macOS can look and guide). It includes the browser extension, pops up to add it when you open a browser without it, and can do the setup clicks for you. The extension works on its own, or **with the desktop app**, handing it jobs outside the browser (you approve each one). See [desktop/README.md](desktop/README.md). To have browsers offer "Add Hepi?" themselves, publish the extension: [docs/STORES.md](docs/STORES.md).

**Hepi for Android** is in [android/](android/): a bubble over every app that reads the screen and taps, types and scrolls for you through Android's accessibility features, with the same safety rules. See [android/README.md](android/README.md) and the Google Play guide [docs/ANDROID_PLAY.md](docs/ANDROID_PLAY.md).

**Task memory:** when Hepi finishes a task, it remembers the steps. Ask for the same thing on the same site, or in the same app on Android, and it repeats them without calling the AI, so a repeat is free, quick and works offline. Every remembered step still goes through the safety checks and approvals, and the AI takes over if the page or screen has changed.

**Spending limits:** Hepi asks before one task costs more than your limit ($1 by default) and can stop for the month at a cap you set. It also notices when it's going round in circles and stops to ask you.

**Hepi Pro (off for now):** a paywall you can switch on later without a database. Sign a small plan file, put it on your website, and free users are asked to upgrade for the features you choose. Licence keys are checked offline. Until then everything is free. See [licensing/README.md](licensing/README.md).

Using Grok, online or on your own server: [docs/GROK.md](docs/GROK.md).

The logo and icons are in [brand/](brand/).

<img src="docs/screens/light-busy.png" alt="The Hepi panel floating over a colourful web page" width="440"> <img src="docs/screens/dark-white.png" alt="The Hepi panel in dark mode" width="440">

## About

Hepi is made by **letvicdoit**: [letvicdoit.com](https://letvicdoit.com).
