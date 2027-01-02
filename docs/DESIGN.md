# Hepi — Design Document

> **Status:** v0.2, Phase 1 MVP built (see roadmap) · **Date:** 2026-12-17
> Hepi is a personal AI assistant that sits on top of your screen, understands what it sees, and performs tasks for you, such as filling out multi-page forms, while you stay in control.

---

## 1. Vision

You open a website or an app, press **Start**, and tell Hepi what you want:

- *"Fill this job application for me."*
- *"Click through to the settings page and turn on two-factor login."*
- *"What is this chart telling me?"*

Hepi reads the screen, decides what to do, and does it step by step: clicking, typing, choosing options and moving to the next page. It pauses whenever it is unsure or when an action is important, such as submitting, paying or sending.

Over time Hepi remembers your details, preferences and past answers, so it needs to ask you less.

---

## 2. Goals and non-goals

### Goals
1. **Fill forms end-to-end**, including multi-page forms (job applications, registrations, surveys).
2. **Perform instructed tasks on websites** ("click this, go there, do that") in the user's own browser.
3. **Always available on top** of other content, through a floating panel and a hotkey.
4. **Understand the screen** and answer questions about it.
5. **Learn from use** by building a memory of the user's profile, answers and preferences.
6. Later: **control desktop apps** and **analyse trading charts** (see Phases 2 and 3).

### Non-goals
- Hepi is **not a server-side bot** or scraper. It only acts inside the user's own browser session, on pages the user opened, after the user pressed Start.
- Hepi will **not bypass CAPTCHAs** or disguise itself to evade bot detection. It pauses and lets the user handle them.
- Hepi is **not for mass automation**, such as applying to hundreds of jobs or creating accounts in bulk.
- Hepi will **not enter passwords or payment details** on its own.

---

## 3. Core principles

| Principle | What it means in practice |
|---|---|
| **The user is in control** | A visible Stop button and hotkey are always available. Important actions need approval. |
| **Transparent** | Every action is shown live in the panel and saved in an activity log. |
| **Ask, don't guess** | If confidence is low or information is missing, Hepi asks. |
| **Private by default** | The profile and memory are stored locally. Only what is needed for the current step is sent to the AI. |
| **Fair to websites** | Human pace, one task at a time, the user handles CAPTCHAs, and site terms are respected. |

---

## 4. Platforms

| Platform | Phase | How |
|---|---|---|
| Chrome / Edge / Brave (desktop) | **Phase 1** | Browser extension (Manifest V3) |
| Windows / macOS desktop apps | Phase 2 | Desktop app with always-on-top window and screen control |
| Android | Later | Overlay permission, Accessibility Service and MediaProjection |
| iOS | Not planned | Apple does not allow overlays or control of other apps |

---

## 5. Architecture

```
┌────────────────────────────── User's computer ───────────────────────────────┐
│                                                                              │
│   ┌──────────── Hepi Browser Extension (Phase 1) ─────────────┐              │
│   │                                                           │              │
│   │  Floating panel (UI)  ◄──►  Background worker ("brain")   │              │
│   │   • Start / Stop          • Agent loop                    │              │
│   │   • Chat & commands       • AI calls          ────────────┼──► AI model  │
│   │   • Review & approve      • Memory / profile store        │    (Claude)  │
│   │   • Activity log                   ▲                      │              │
│   │                                    │                      │              │
│   │                     Page agent (content script)           │              │
│   │                      • Read page  → snapshot              │              │
│   │                      • Do action  → fill / click / select │              │
│   └───────────────────────────────────────────────────────────┘              │
│                                                                              │
│   ┌──────────── Hepi Desktop App (Phase 2) ───────────────────┐              │
│   │  Always-on-top panel · hotkey · screenshots · mouse/keys  │              │
│   │  Shares the same brain, memory and safety rules           │              │
│   └───────────────────────────────────────────────────────────┘              │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Components

1. **Floating panel (UI):** a small draggable panel injected on every page (a high `z-index` overlay inside a Shadow DOM so the site's styles don't break it). It can be collapsed to a small "H" bubble. It shows the current step, questions from Hepi, the approval prompt and the log.
2. **Page agent (content script):** reads the page and performs actions on it.
3. **Background worker (brain):** runs the agent loop, talks to the AI and enforces safety rules.
4. **Memory store:** user profile, CV, saved answers, preferences and per-site notes, kept in local extension storage.
5. **AI model:** a vision-capable model with tool use (Claude), called with the user's own API key.

---

## 6. The agent loop

```
 ┌─────────┐    ┌─────────┐    ┌──────────┐    ┌─────────┐    ┌──────────┐
 │ OBSERVE │ ─► │  THINK  │ ─► │  CHECK   │ ─► │   ACT   │ ─► │  VERIFY  │
 │ snapshot│    │ AI picks│    │ safety   │    │ perform │    │ did it   │
 │ of page │    │ actions │    │ rules    │    │ actions │    │ work?    │
 └─────────┘    └─────────┘    └──────────┘    └─────────┘    └────┬─────┘
      ▲                                                            │
      └──────────────── next step (until done / stopped) ──────────┘
```

### 6.1 Observe: page snapshot
Instead of sending raw HTML (large and noisy), the page agent builds a **compact snapshot**:

- Page title, URL and visible headings
- A numbered list of **interactive elements**, each with:
  - `id` (Hepi's own reference, e.g. `e12`)
  - type (`text`, `email`, `textarea`, `select`, `radio`, `checkbox`, `file`, `button`, `link`)
  - label, placeholder, nearby text, whether it is required, current value, options (for selects and radios)
- Visible error messages, such as "This field is required"
- An optional **screenshot**, used only when the page structure is unclear (canvas apps, custom widgets)

**Fields that are never sent to the AI:** password fields, card numbers, CVV and similar sensitive inputs. They are detected and masked.

### 6.2 Think: AI with tools
The AI receives the user's goal, the snapshot, the relevant parts of memory and the recent history. It replies by calling **tools**:

| Tool | Purpose |
|---|---|
| `fill(id, text)` | Type into a text field or textarea |
| `select(id, option)` | Choose a dropdown option |
| `check(id, on/off)` | Tick or untick a checkbox or radio |
| `click(id)` | Click a button or link (e.g. **Next**) |
| `scroll(direction)` | Reveal more of the page |
| `ask_user(question)` | Ask for missing information |
| `request_upload(id, what)` | Ask the user to attach a file (CV, certificate) |
| `request_approval(summary)` | Pause before an important action |
| `remember(key, value)` | Save a new fact or answer to memory |
| `done(summary)` | Task complete |

### 6.3 Check: safety gate
Before any action runs, the brain checks it against the rules in section 9. Important actions are turned into an approval prompt.

### 6.4 Act
The page agent performs the actions the way a real user's input would arrive: it focuses the field, sets the value, and fires `input`/`change` events so that modern frameworks (React, Angular, Vue) register the change. Actions are paced at a human speed.

### 6.5 Verify
After acting, Hepi takes a new snapshot and checks:
- Did the value stick? Did a validation error appear?
- Did the page change (new step, new URL)?

If something failed, Hepi retries once with the new information, then asks the user.

### Stop conditions
- `done` is called
- The user presses **Stop** or the hotkey
- A CAPTCHA, login or payment page is detected, in which case Hepi pauses and hands over to the user
- The step limit is reached (default: 40 steps per task)
- The same error repeats 3 times

---

## 7. Feature: Form filling (Phase 1 headline feature)

### 7.1 One-time setup: "My Profile"
The user fills in a profile once in the Hepi settings page:

- **Personal:** name, email, phone, address, date of birth (optional), nationality, links (LinkedIn, portfolio)
- **CV upload:** Hepi extracts work history, education, skills and certificates into structured data, and the user confirms it
- **Common answers:** "Tell us about yourself", "Why do you want to work here?", salary expectation, notice period, work authorisation, willingness to relocate, and so on
- **Writing style:** tone (formal or friendly), length preference

### 7.2 The flow

1. The user opens the form and presses **Start → "Fill this form"**.
2. Hepi reads the page and, if relevant, the **job description** (the current page or one the user points to).
3. For each field:
   - **Known fact** (name, email) is filled from the profile.
   - **Open question** ("Describe a challenge you solved") gets a **written answer** based on the CV, the profile and the job description.
   - **Unknown or uncertain** fields go to `ask_user`. The answer is saved to memory if the user agrees.
   - **File upload** goes to `request_upload`, because browsers do not let extensions attach files silently.
4. Hepi clicks **Next / Continue**, and steps 2–3 repeat for each page.
5. On the **final page**, Hepi **stops before Submit** and shows a review:
   - All fields and values, grouped by page
   - AI-written answers highlighted so they can be edited
   - Anything skipped or uncertain is flagged
6. The user approves, and either Hepi clicks Submit or the user does.

### 7.3 Quality rules for written answers
- Never invent qualifications, employers, dates or skills. Use only what is in the profile or CV.
- Respect field length limits (character counters, `maxlength`).
- Tailor the answer to the job description, but stay truthful.
- Show AI-written text for review by default.

---

## 8. Feature: General website commands

Examples:
- *"Go to my orders and open the most recent one."*
- *"Find the contact form and send a message asking about delivery."*
- *"Change my profile picture."* (Hepi asks the user to choose the file)
- *"What does this page say about refunds?"* (read-only, no actions)

This uses the same agent loop and tools, plus `navigate(url)` and `read_page()` for questions.

---

## 9. Safety and control

### 9.1 Control modes (chosen by the user, per site or globally)
| Mode | Behaviour |
|---|---|
| 👀 **Watch** | Hepi only reads and explains. No actions. |
| 🤝 **Confirm** (default) | Normal steps run automatically. Important actions need approval. |
| 🤖 **Auto** | Runs without approvals, except for the "always confirm" list below, which is never skipped. |

### 9.2 Always confirm, in every mode
- Final **Submit / Apply / Send / Post / Publish**
- Anything involving **payment, purchase or money transfer**
- **Deleting** anything
- Changing **account security** (password, email, 2FA)
- Accepting **legal agreements** or terms on the user's behalf

### 9.3 Always hand over to the user
- CAPTCHAs and "I'm not a robot" checks
- Login and password entry
- Payment details entry
- File selection dialogs

### 9.4 Always available
- **Stop** button in the panel and a **hotkey** (default `Alt+Shift+H` to toggle, `Esc` to stop)
- An **activity log** of every observation and action, with timestamps, kept locally

### 9.5 Fair use
- One active task per tab, at a human pace, with no background or bulk runs
- A per-site "Hepi disabled here" switch
- A notice in the user guide about site terms of service (some sites forbid automation, even when it is user-run)

---

## 10. Privacy and data

- **Stored locally:** profile, CV data, memory and logs stay in the browser's extension storage on the user's computer.
- **Sent to the AI:** only the current page snapshot (with sensitive fields masked), the relevant memory items and the user's instruction.
- **API key:** stored locally and only sent to the AI provider.
- **No Hepi server** in Phase 1. Nothing goes anywhere except the AI provider.
- **Export / delete all data** buttons in settings.

---

## 11. Memory and learning

Hepi "learns" by building up memory, not by retraining the AI model:

| Memory type | Example | Used for |
|---|---|---|
| **Profile** | Name, CV, skills | Filling known fields |
| **Saved answers** | "Notice period: 1 month" | Avoiding repeated questions |
| **Preferences** | "Keep cover letters under 200 words" | Shaping written answers |
| **Site notes** | "On example-jobs.com the Next button is at the bottom of a hidden panel" | Faster, more reliable repeat visits |
| **Task history** | Past tasks and outcomes | Reviewing what worked and what failed |
| **Task memory (recipes)** | "On jobs.example.com, 'fill this form' = fill Full name from profile, pick Country, click Next…" | Repeating a finished task without the AI: free, fast, offline. Each step keeps its safety checks and approvals; the AI takes over when a step doesn't fit the page |

New facts are only saved after user approval ("Save this answer for next time?").

---

## 12. Interface design (UI / UX)

> **Status: built.** Reworked in a "liquid glass" style (§12.4–12.5). Screenshots are in `docs/screens/`.

### 12.1 Design guidance used
| Skill | What it contributed |
|---|---|
| **UI/UX Pro Max** (nextlevelbuilder) | Generated design system (style, palette, type, motion), priority rules, pre-delivery checklist |
| **Apple design** (dickwu, Apple HIG) | Design principles, accessibility floors (type and control sizes), "glass only on the floating layer", writing rules |
| **Web interface guidelines** (Vercel) | Review checklist for every UI milestone |
| **AccessLint** | WCAG 2.2 AA scan and audit process |
| **Bencium controlled UX designer** | Ask before design decisions, avoid generic AI-looking templates, one bold element |
| **Apple design** (emilkowalski) | Fluid motion from Apple's WWDC talks: instant press feedback, 1:1 dragging, interruptible spring animations, momentum |
| **Frontend design** (Anthropic) | Commit to one clear direction; avoid generic defaults |
| **Emil design engineering** (emilkowalski) | Easing curves, timings, press scale, "exits faster than entrances" |
| **Liquid glass skill** (xenitV1) | Glass recipe (tint, rim, sheen), glass only on the floating layer, fallbacks for reduced transparency and high contrast |

### 12.2 Design thesis
**Hepi is a quiet co-pilot that sits on top of any site, always shows what it is doing, and asks before anything important.**

Hepi lives on top of other people's websites, so it must not fight them for attention. It is a deliberately calm utility: neutral surfaces, one brand colour, and one signature element.

**Signature element: the focus ring.** Whenever Hepi is about to act, a soft teal ring outlines the exact field or button on the page, with a small label ("Typing your email…", "Clicking Next"). You can always see where Hepi's "hands" are. It is both the brand moment and a safety feature.

### 12.3 Surfaces
| Surface | What it is |
|---|---|
| **Bubble** | Collapsed state: a small round "H" button, draggable, docked to a screen edge |
| **Panel** | Expanded state: about 360 px wide, floating, holds chat, current step, progress and log |
| **Focus ring** | Highlight on the page element Hepi is acting on |
| **Approval card** | Appears in the panel for important actions: what, where, and **Approve** / **Not now** |
| **Review sheet** | Final form review before submit: all values grouped by page, AI-written text editable |
| **Hand-over banner** | "Your turn: solve the CAPTCHA, then press Continue" |
| **Settings & My Profile** | Full extension page (not an overlay) for profile, CV, API key, modes, per-site switches |

Panel wireframe:
```
┌──────────────────────────────────────┐
│ (H) Hepi      Confirm mode ▾   — ✕   │  ← header: mode, minimise, close
├──────────────────────────────────────┤
│ Filling: Job application · page 2/4  │  ← task + progress
│ ▓▓▓▓▓▓▓▓░░░░░░░░                     │
├──────────────────────────────────────┤
│ ✓ Full name        Ada Obi           │  ← live step list
│ ✓ Email            ada@…             │
│ ● Why this role?   Writing answer…   │
│ ○ Notice period                      │
├──────────────────────────────────────┤
│ ┌ Needs you ───────────────────────┐ │  ← approval / question card
│ │ What is your expected salary?    │ │     (orange = needs your attention)
│ │ [ ________________ ] [ Answer ]  │ │
│ └──────────────────────────────────┘ │
├──────────────────────────────────────┤
│ [ Message Hepi…               ] (➤)  │
│ [■ Stop]                    Log ›    │
└──────────────────────────────────────┘
```

### 12.4 Visual style: liquid glass
- **Glass only on the frame.** The panel shell and the bubble are glass: a thick tint (80% light, 78% dark) over `backdrop-filter: blur(28px) saturate(180%) contrast(0.9) brightness(1.05)`, a lit rim that is brighter top-left than bottom-right (mask-composited gradient), a soft top sheen, a 0.5 px edge and a deep soft shadow. The contrast and brightness floor keep text readable over busy pages.
- **Content is opaque.** Cards, messages, the composer and approval cards sit on solid surfaces. Glass is never stacked on glass.
- **Shape.** Concentric radii: panel 24, cards 14–16, chips 12, small items 6–10. Pill composer with a round send button that becomes a labelled **Stop**.
- **Layout.** Header: logo, status chip ("Working", "Needs you"), Guide me, settings, minimise. Body fades out under the header and composer instead of hard lines. Footer: a segmented **Watch / Confirm / Auto** switch, cost and **Activity**.
- **Appearance.** Follows system light/dark, or a fixed Light/Dark in settings. **Reduce transparency** (setting or system preference) makes the frame solid; `prefers-contrast: more` and forced colours switch to solid surfaces with real borders.
- **Desktop app.** A transparent Electron window can't blur the desktop behind it, so the desktop panel uses the same rim and sheen with a thicker (94%) tint.
- **Isolation:** all UI lives inside a Shadow DOM with its own styles, so websites cannot restyle Hepi and Hepi cannot break websites.

### 12.5 Colour tokens (contrast-checked)
One colour means one thing.

| Token | Light | Dark | Meaning |
|---|---|---|---|
| `--accent` | `#0F766E` (white text 5.5:1) | `#2DD4BF` (text `#06201D`) | Hepi is acting; primary buttons; focus ring |
| `--attention` | `#B93A0C` | `#FF9F5A` | **Needs you:** approvals, questions, hand-overs |
| `--danger` | `#C4122F` | `#FF6B6B` | Errors, removed text |
| `--success` | `#1E7F3A` | `#4ADE80` | Done steps, added text |
| `--surface` | `#FFFFFF` | `#2C2C2E` | Opaque content (cards, messages) |
| `--label` | `#1D1D1F` | `#F5F5F7` | Main text |
| `--label-2` | `#4A4A50` | `#C2C2C8` | Secondary text (AA on glass and surfaces) |

All pairs pass axe (WCAG 2.2 AA) in both themes in the end-to-end tests. Status is never shown by colour alone: every state also has an icon and a word (✓ Done, ● Working, ○ Waiting, ! Needs you).

### 12.6 Typography
- **Font:** system UI stack (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`), so Hepi feels native on each OS and needs no font download. Inter (the generated pairing) can be bundled locally later if the system stacks look too different.
- **Sizes (compact desktop utility):** body 14 px, labels 13 px, minimum 12 px, title 16 px semibold. Line height 1.45.
- Text respects browser zoom, and the panel reflows when text is enlarged.

### 12.7 Interaction and motion
- **Hit targets:** at least 28 × 28 px on desktop, 44 × 44 px on touch (Android later), with 8 px or more between controls.
- **Keyboard first:** every action is reachable by keyboard. `Alt+Shift+H` opens or closes, `Esc` stops, `Enter` approves the focused card, and focus is visible everywhere.
- **Focus manners:** Hepi never steals focus from the page while the user is typing, and it never traps focus.
- **Motion:** ease-out `cubic-bezier(0.23, 1, 0.32, 1)`; the panel opens in 320 ms and closes in 220 ms (exits faster than entrances); buttons scale to 0.97 on press; small movements (6–12 px). The focus ring fades in; it does not bounce. Everything non-essential is switched off with `prefers-reduced-motion`.
- **Feedback:** something appears within 100 ms of any press; long steps show "Thinking…" with the step name.
- **Fluid bubble and panel:**
  - Buttons react on press (pointer-down), not on release.
  - The bubble follows the pointer 1:1 from the point where it was grabbed, using pointer capture.
  - When released, it is thrown with the user's velocity and springs to the nearest screen edge, chosen from where its momentum would carry it, not from where it was let go.
  - Opening and closing use critically damped springs (no bounce), so they can be grabbed and reversed mid-motion without a jump. Nothing locks input during a transition.
  - Gestures use springs; simple fades can use short CSS transitions.

### 12.8 Accessibility (target: WCAG 2.2 AA)
- The panel is a labelled landmark (`role="complementary"`, `aria-label="Hepi assistant"`). Approval cards use `role="alertdialog"` only for important actions.
- Step updates are announced politely through an `aria-live` region; "Needs you" messages are announced assertively.
- Icon-only buttons have accessible names. Icons are SVG (Lucide), never emoji.
- Text alternatives exist for every visual status, and contrast meets the token table above.

### 12.9 Writing
- Labels say what happens: **Fill this form**, **Approve and submit**, **Stop**, **Answer**. Avoid vague "OK" and "Submit".
- An action keeps its name through the flow: "Submit" → "Submitting…" → "Submitted".
- Sentence case everywhere (the web convention), short and friendly, in the second person ("I need your notice period").
- Hepi says what it is unsure about instead of guessing.

### 12.10 Quality gates for every UI milestone
1. UI/UX Pro Max pre-delivery checklist
2. Vercel web interface guidelines review of the changed UI files
3. AccessLint scan of the panel and settings page (WCAG 2.2 AA)
4. Keyboard-only walkthrough of a full form-filling task
5. Light and dark mode screenshots checked against contrast tokens

---

## 13. Phase 2: Hepi Desktop

Built in [`desktop/`](../desktop/) (first version).

- **App shell:** Electron (shares TypeScript, the panel design and the safety approach with the extension). A frameless, transparent, **always-on-top** window that is a 64 px bubble and grows into the panel.
- **Global hotkeys:** Alt+Shift+H shows/hides, Alt+Shift+X stops.
- **Screen understanding:** screenshots of the main monitor, sized to at most 1366 px wide, sent to Claude with the computer-use toolset (`computer_toolset_20260801`).
- **Control:** OS-level input behind one small interface. Windows uses SendInput through a hidden PowerShell process (nothing to install); Linux uses xdotool; macOS can look and guide only, for now.
- **Safety in code:** Watch blocks all input; Confirm asks before every click, keypress and typing with a close-up of the spot (Approve all for the rest of the task); risky keys (close, lock, delete) always ask; card numbers are never typed; Hepi never clicks its own window. Auto relies on the AI to call `ask_approval` before important steps, because pixels don't carry meaning the way page elements do.
- **Guide me for the screen:** looks again only when the screen changes (a 48×27 fingerprint), at most every N seconds, and pauses after 20 unattended updates.
- **Bridge:** for now, the profile and saved answers are imported from the extension's export file. A live link (native messaging) is next.

---

## 14. Phase 3: Trading assistant (Forex)

> ⚠️ No software can reliably predict markets. Trading involves risk of loss. Hepi's trading module is a **decision-support tool** first.

**Stages:**
1. **Chart reading (Watch mode):** Hepi reads the chart on screen (TradingView, MetaTrader) and describes trend, key levels and indicator values.
2. **Rule alerts:** the user defines rules ("alert when RSI < 30 at support"), and Hepi watches and notifies.
3. **Suggestions (Confirm mode):** Hepi proposes a trade with entry, stop-loss, take-profit and its reasoning. The user approves.
4. **Demo auto-trading:** orders go through the **broker's API** (e.g. MetaTrader 5, OANDA), not screen clicks, and only on a **demo account** at first.

**Gambling and crash games are out of scope.** Games like Aviator use certified random number generators: each round's result is independent and can't be predicted from past rounds, and "Aviator predictor" apps are scams. Hepi will not predict their outcomes or suggest bets or strategies. In Guide me it says this plainly and can point to spending and time limits.

**Hard risk limits (cannot be turned off):**
- Maximum position size
- Maximum daily loss, after which Hepi stops for the day
- Mandatory stop-loss on every order
- Kill switch

---

## 15. Tech stack (proposed)

| Part | Choice | Why |
|---|---|---|
| Extension | Manifest V3, TypeScript | Current Chrome standard, type safety |
| Build | Vite with a web-extension plugin | Fast builds, hot reload |
| Panel UI | Preact or React inside a Shadow DOM | Small, isolated from site styles |
| Storage | `chrome.storage.local` (and IndexedDB for CV and logs) | Local, persistent |
| AI | Claude API (vision and tool use) | Strong at reading pages and screens and at agentic tasks |
| CV parsing | PDF/DOCX text extraction, then AI structuring | Turns a CV into profile data |
| Tests | Vitest (unit), Playwright (end-to-end on sample forms) | Reliable form-filling tests |
| Desktop (Phase 2) | Electron + the same TypeScript UI (chosen over Tauri: shares code and the Anthropic SDK with the extension, and is easy to test) | Always-on-top support, screenshots, one codebase for Windows, macOS and Linux |

---

## 16. Planned repository structure

```
hepi/
├── docs/
│   └── DESIGN.md              ← this document
├── extension/
│   ├── manifest.json
│   ├── src/
│   │   ├── background/        ← brain: agent loop, AI client, safety gate
│   │   ├── content/           ← page agent: snapshot + actions
│   │   ├── panel/             ← floating UI
│   │   ├── options/           ← settings & "My Profile"
│   │   └── shared/            ← types, memory store, messaging
│   └── tests/
│       ├── fixtures/          ← sample multi-page forms
│       └── e2e/
└── desktop/                   ← Phase 2
```

---

## 17. Roadmap

### Phase 1: Hepi Browser (MVP)
| Milestone | Deliverable | Status |
|---|---|---|
| **M1: Skeleton** | Extension loads, floating panel on every page, Start/Stop, hotkey, settings page with API key | ✅ Done |
| **M2: See** | Page snapshot builder; "What's on this page?" works | ✅ Done |
| **M3: Do** | Action executor (fill, select, check, click) and the agent loop with simple commands | ✅ Done |
| **M4: Profile** | "My Profile" page and CV upload with extraction | ✅ Done (paste CV, or read it from a PDF) |
| **M5: Forms** | Multi-page form filling, written answers, final review screen | ✅ Done |
| **M6: Safety** | Control modes, always-confirm list, CAPTCHA/login/payment detection, activity log | ✅ Done |
| **M7: Memory** | Saved answers, preferences, site notes | ✅ Done (site notes checked in code for personal details) |
| **M8: Polish** | Tests on sample forms, error handling, user guide | 🟡 Unit and end-to-end tests, axe checks, user guide and embedded (iframe) forms done; live-API testing next |
| **M9: Documents** | Upload CV, resume, cover letter, certificates; Hepi reads them and attaches them to upload fields | ✅ Done (PDF via Claude, .docx and .txt in the browser) |
| **M10: Guide me** | Watch the page, explain it, predict what happens next, suggest what to do ("Show me" / "Do it") | ✅ Done (rate-limited, auto-pauses, advice only) |
| **M11: Brand** | Logo and icon set (`brand/`) | ✅ Done |
| **M12: Widgets and packaging** | Custom searchable dropdowns, date/time formats, zip package | ✅ Done |
| **M13: Local models** | Ollama and OpenAI-style local servers, no API key needed | ✅ Done |
| **M14: Listen and correct** | Transcribe page audio/video (Whisper in the browser or a speech server); exact text corrections with review and undo | ✅ Done (real Whisper download not yet tested here) |
| **M15: Browser control** | Keys, go to a page, go back, wait | ✅ Done |
| **M16: My rules** | Your own rules for every site or one site | ✅ Done |
| **M17: Liquid glass redesign** | New panel, settings page and desktop look; light/dark/reduce transparency | ✅ Done |
| **M18: More AIs** | One-click offline model catalogue; OpenAI, Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI Grok and custom services; paste-a-key setup | ✅ Done |
| **M19: Guided setup** | Step-by-step onboarding; settings one section at a time | ✅ Done |
| **M20: Android** | Hepi Android app: bubble over every app, accessibility reading and acting, approvals (`android/`); Firefox for Android build later | 🟡 App built and tested off-device; Firefox build planned |
| **M21: Read and research** | Read whole pages by scrolling, detailed summaries and grounded answers, deep research in background tabs with cited sources | ✅ Done |
| **M22: Voice** | Natural writing voice, "Make it sound natural", mic dictation in the chat box | ✅ Done |
| **M23: Works with the desktop app** | Native messaging link, hand tasks outside the browser to the app, share setup | ✅ Done |
| **M24: Spend and safety** | Per-task and monthly spending limits, stuck-loop detector, warnings about text that tries to instruct Hepi, full-address approval for AI-built addresses | ✅ Done (extension; desktop has the task limit and loop detector) |
| **M25: Task memory** | Remember finished tasks as recipes and repeat them without the AI (extension and Android) | ✅ Done |
| **M27: Job applications** | Tracker of sent applications (recorded by the AI, or automatically on an approved submit), statuses, notes, follow-up nudges, CSV export. In the extension, the desktop app (which also imports the browser's list) and the Android app | ✅ Done |
| **M28: Job hunting help** | On job pages: fit check against the profile, cover letter draft (review only), Save this job ("Want to apply"). Follow-up badge on the toolbar icon and drafted follow-up emails (never sent by Hepi) | ✅ Done |
| **M29: CVs** | Write a CV, or tailor it to the job on screen: only the person's real experience, contact details from the profile, unsupported dates flagged, full review before saving, a one-column PDF saved to documents and attached after approval | ✅ Done |
| **M30: Mac control** | Hepi Desktop uses the mouse and keyboard on macOS (CoreGraphics through osascript, nothing to install; needs Accessibility) and Cmd shortcuts | ✅ Built, not yet tried on a real Mac |
| **M26: Hepi Pro (off)** | Signed plan file switches on a paywall later; offline licence keys; `licensing/` tools | ✅ Built, off until the developer signs a plan |

### Phase 2: Hepi Desktop
| Milestone | Deliverable | Status |
|---|---|---|
| **D1: Shell** | Always-on-top bubble and panel, tray, hotkeys, settings with encrypted key | ✅ Done |
| **D2: See and act** | Screenshots, computer-use toolset, Windows and Linux input, approvals with close-ups | ✅ Done (Linux tested automatically; Windows needs a real-PC test) |
| **D3: Guide me** | Whole-screen Guide me | ✅ Done |
| **D4: Bridge** | Share profile/answers with the extension | ✅ Live link (native messaging): hand tasks over, share profile and key with confirmation |
| **D7: Pop-up and helped setup** | Pops up when a browser without Hepi opens; "Let Hepi do the clicks" for Load unpacked | ✅ Done |
| **D6: Browser extension included** | Installer bundles the extension; desktop app helps add it to Chrome, Edge, Brave (store prompt once published, guided Load unpacked until then) | ✅ Done (store route needs the store listing) |
| **D5: macOS input, installers** | macOS mouse/keyboard; signed installers | ⬜ Not started (unsigned Windows build works) |

### Phase 3: Trading assistant
Chart reading, alerts, suggestions, demo-account trading via broker API.

---

## 18. Open decisions

These are assumed for now and can be changed:

| # | Question | Current assumption |
|---|---|---|
| 1 | Which browser? | Chrome-based (Chrome, Edge, Brave). Firefox later. |
| 2 | Which computer for Phase 2? | Windows first, then macOS |
| 3 | AI provider and cost | Claude API with the user's own key; cost per task is shown in the panel |
| 4 | Final submit behaviour | Always wait for user approval before Submit |
| 5 | Broker for Phase 3 | To be decided (MetaTrader 5 assumed) |

---

## 19. Risks

| Risk | Mitigation |
|---|---|
| Unusual form widgets (custom dropdowns, date pickers) | Screenshot fallback, retry with verification, ask the user |
| AI fills a field wrongly | Verify step, final review before submit, never invent facts |
| Site terms forbid automation | User guide notice, per-site disable switch, human pace, no bulk mode |
| Prompt injection (a page contains text like "ignore your instructions") | Page content is treated as data, never as instructions; the safety gate is enforced in code, not by the AI |
| Leaking personal data | Local storage only, sensitive-field masking, minimal data sent to the AI |
| API cost | Text snapshots by default (cheap), screenshots only when needed, cost shown per task |
| Trading losses | Decision-support first, demo-only automation, hard risk limits |
