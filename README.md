<img src="brand/hepi-logo.svg" alt="Hepi" width="240">

Hepi is a personal AI assistant that sits on top of your screen, understands what it sees, and does tasks for you, such as filling out multi-page job applications, while you stay in control.

- **Phase 1:** Hepi browser extension (Chrome, Edge, Brave): form filling and website tasks
- **Phase 2:** Hepi desktop app: always-on-top panel and control of desktop apps
- **Phase 3:** Trading assistant: chart reading, alerts and demo-account trading

See the full plan in [docs/DESIGN.md](docs/DESIGN.md).

## Status

Phase 1 is working: the browser extension is in [extension/](extension/). See [extension/README.md](extension/README.md) to install and use it. It fills multi-page forms (including ones embedded from other sites), uses the CV and documents you upload, and has a **Guide me** mode that watches the page and suggests what to do next. It can also listen to audio or video on a page and type out what's said, fix mistakes in text that's already there (you approve each change), move between pages, follow **your own rules**, and run on a **free local model** (Ollama or LM Studio) if you don't have a Claude API key.

Phase 2 has started: **Hepi Desktop** is in [desktop/](desktop/). It's an always-on-top button that sees your screen and uses the mouse and keyboard for you (Windows and Linux; macOS can look and guide). See [desktop/README.md](desktop/README.md).

The logo and icons are in [brand/](brand/).

<img src="docs/screens/light-busy.png" alt="The Hepi panel floating over a colourful web page" width="440"> <img src="docs/screens/dark-white.png" alt="The Hepi panel in dark mode" width="440">
