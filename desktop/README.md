# Hepi Desktop

Hepi Desktop is a small round **H** button that floats on top of every app. Click it (or press **Alt+Shift+H**) and tell Hepi what to do. It looks at your screen, then uses your mouse and keyboard to do it, asking you first in the default Confirm mode. Or press the **eye** and Hepi watches your screen and tells you what it is and what to do next.

It's Phase 2 of Hepi (see [../docs/DESIGN.md](../docs/DESIGN.md)). For web forms, the [browser extension](../extension/) is faster and more precise, because it reads the page directly; the desktop app works with any app.

## What works where

| | Windows | Linux (X11) | macOS |
|---|---|---|---|
| Look at the screen, explain it, Guide me | ✅ | ✅ | ✅ (allow Screen Recording) |
| Use the mouse and keyboard | ✅ built in (SendInput via PowerShell) | ✅ needs `xdotool` | ✅ built in (allow Accessibility) |
| Tested here | ❌ Not yet on a real Windows PC | ✅ Automated test on a virtual screen | ❌ |

Multiple monitors: Hepi works on the main monitor.

## Install and run (from source)

1. Install [Node.js](https://nodejs.org) 20 or newer. On Linux also install xdotool (`sudo apt install xdotool`).
2. In this folder:
   ```bash
   npm install
   npm start
   ```
3. Click the **H** button, then the gear. Add your Claude API key and press **Test connection**.
4. Fill in **My profile**, or press **Import from Hepi for your browser…** and choose the file you got from the extension's **Export my data**.

To make an installer: `npm run dist` (on Windows it makes a setup `.exe` and a zip in `release/`). `npm run dist:win-zip` builds a Windows zip from any computer. Builds aren't code-signed yet, so Windows SmartScreen will warn the first time.

## Hepi for your browser

Hepi Desktop includes the browser extension, so there's nothing else to download. **When you open Chrome, Edge or Brave and Hepi isn't in it, Hepi pops up** and offers to add it (**Set it up** / **Not now**); you can also do it any time in settings under **Hepi for your browser**.

- **Once Hepi is in the Chrome Web Store / Edge Add-ons:** pressing **Add** registers it with the browser through the browser's official route, so the browser itself asks "Add Hepi?" the next time it opens, and the store page opens right away. Browsers never let programs install extensions silently, so you always confirm in the browser.
- **Until then, and on Linux:** Hepi copies the extension to a folder, opens the browser's extensions page and shows three steps: turn on **Developer mode**, press **Load unpacked**, choose the folder. Or press **Let Hepi do the clicks**: Hepi does those steps with your mouse and keyboard while you watch (the folder's address is already copied).

**Working together:** the app registers itself with your browsers so the extension can reach it (Chrome's "native messaging"; only Hepi's own extension is allowed). The extension then hands the app jobs outside the browser: you approve in the browser, and the app shows the exact task and asks again in its own window before it touches the mouse or keyboard, and can copy your profile and Claude key from the app (the app asks first). If the app is closed, the extension can start it.

For maintainers: after publishing, put the store IDs in `store-ids.json` (see [../docs/STORES.md](../docs/STORES.md)). `npm run dist` builds the extension and bundles it into the installer.

## Use

- **Tell Hepi what to do:** "Open Notepad and write a shopping list: eggs, rice, tomatoes". Hepi works step by step and shows each one.
- **What's on my screen?** A quick explanation; nothing is touched.
- **Guide me (eye button):** Hepi looks again when your screen changes (at most every 30 seconds by default), and suggests up to three next steps. **Do it** turns one into a task. It pauses itself after 20 updates if you aren't using Hepi, to save cost. It won't give financial advice, and on betting or crash games (like Aviator) it says plainly that results are random and can't be predicted.
- **Stop:** press **Alt+Shift+X** anywhere, the Stop button, or Esc in the panel.

### Control modes
| Mode | What Hepi does |
|---|---|
| Watch | Only looks and explains. The mouse and keyboard are off, enforced in code. |
| Confirm (default) | Asks before **every** click, keypress and bit of typing, with a close-up of the exact spot. **Approve all** skips the questions for the rest of that task. |
| Auto | Works on its own, but asks before important steps (submit, send, pay, delete, install, agree…). |

Always, in every mode:
- Keys that close, lock or delete (Alt+F4, Ctrl+W, Delete, Win+L, Ctrl+Alt+Del…) need your OK, even in Auto and after Approve all.
- Hepi never types card numbers (checked in code), never types passwords, and hands CAPTCHAs, sign-ins and security prompts to you.
- Hepi never clicks on its own window.
- Text on screen (web pages, emails, chats) is treated as data, not instructions.

**Be aware:** on the desktop, Hepi can't read the *meaning* of buttons the way the browser extension can. In Auto mode it relies on the AI to recognise important steps and ask first. Use Confirm for anything that matters.

### Job applications
When Hepi sends a job application for you, it adds it to **Job applications** in settings. You can add your own, set each one's status, keep notes, and save the list as a spreadsheet (CSV). After a week with no news, an application is marked **Follow up**. **Import from Hepi for your browser** brings in the applications tracked in your browser too, and the same job only appears once. The list stays on this computer.

### On a Mac
Hepi can use the mouse and keyboard on a Mac too. The first time, macOS asks you to allow it: open **System Settings > Privacy & Security > Accessibility**, turn on Hepi, then restart Hepi. Screen Recording needs the same kind of OK so Hepi can see the screen. To type, Hepi pastes the text and then puts your clipboard back, so accents and symbols like ₦ come out right. On a Mac Hepi uses Cmd shortcuts (Cmd+C, Cmd+Tab).

**Follow-ups.** When a job application has had no news for a week, the tray icon says so and you get a notification (at most once a day). **Draft follow-ups** in settings writes short emails for you to send yourself.

## Privacy and cost

- Screenshots go only to Anthropic's API, with your own key. Nothing is stored on any Hepi server; there isn't one.
- Your key is encrypted with your system's keychain (Windows DPAPI, macOS Keychain). On Linux without a keyring it's stored unencrypted in the settings file, and the settings view says so.
- Settings, profile, saved answers and a 500-line activity log are in one file in your user folder (`%APPDATA%\hepi-desktop\hepi.json` on Windows). **Delete all Hepi data** in settings clears it.
- **Spending limit:** Hepi asks before one task costs more than your limit ($1 by default; change it in settings under Control). It also stops if it keeps repeating the same step.
- Each step sends a screenshot (about 1,400 tokens). Each step resends the earlier screenshots (mostly from cache), so a simple 5-step task is roughly $0.05–$0.20 on Claude Opus 5.5. The panel shows a running estimate.

## Develop

```bash
npm run build      # bundle to dist/
npm run typecheck  # TypeScript
npm test           # unit tests: safety rules, scaling, actions, key maps, agent loop
npm run e2e        # Linux: real Chromium + Hepi on a virtual screen (Xvfb), real mouse and
                   # keyboard via xdotool, scripted fake Claude API (no cost)
```

```
src/
├── main/            ← Electron main process ("brain")
│   ├── main.ts      ← window, tray, hotkeys, IPC
│   ├── agent.ts     ← agent loop: screenshot → Claude → safety check → act
│   ├── computer.ts  ← runs computer-toolset actions (click, type, key, zoom…)
│   ├── safety.ts    ← rules enforced in code
│   ├── guide.ts     ← Guide me for the whole screen
│   ├── screen.ts    ← screenshots (sized to the model's limits)
│   ├── input/       ← mouse and keyboard: windows.ts (SendInput), linux.ts (xdotool)
│   ├── ai.ts        ← Claude client, prompts, tools
│   └── store.ts     ← settings, profile, answers, log (key encrypted with safeStorage)
├── preload.ts       ← the only bridge to the panel (context isolation, sandbox)
└── renderer/        ← the bubble and panel UI
```

The AI uses Claude's computer-use toolset (`computer_toolset_20260801`) with Claude Opus 5.5 by default, adaptive thinking with progress updates, and server-side refusal fallbacks.

## About

Hepi is made by **letvicdoit**: [letvicdoit.com](https://letvicdoit.com).
