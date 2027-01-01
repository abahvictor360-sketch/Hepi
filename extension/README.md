# Hepi browser extension

Hepi sits on top of any web page, reads it, and fills in forms or does tasks for you. It asks before anything important. See [../docs/DESIGN.md](../docs/DESIGN.md) for the full design.

## Install (Chrome, Edge or Brave)

1. Install [Node.js](https://nodejs.org) 20 or newer.
2. In this folder, run:
   ```bash
   npm install
   npm run build
   ```
3. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
4. Turn on **Developer mode** (top right).
5. Click **Load unpacked** and choose the `extension/dist` folder.
6. The Hepi settings page opens. Add your Claude API key, press **Test connection**, then fill in **My profile** (paste your CV or read it from a PDF).

Get an API key at [console.anthropic.com](https://console.anthropic.com) → API keys. You pay Anthropic directly; the panel shows an estimated cost per task.

## Use

1. Open a page, for example a job application form.
2. Click the round **H** button in the corner, or press **Alt+Shift+H**.
3. Choose **Fill this form**, or type what you want ("Click through to the settings page and turn on dark mode").
4. Hepi fills fields and moves through the pages. It shows a **Needs you** card when it has a question, needs a file, hits a CAPTCHA or login, or wants approval.
5. Before a final submit, Hepi shows everything it filled in for review. Nothing is submitted until you press **Approve**.
6. Press **Stop** or **Esc** at any time.

### Local models (no API key)
In settings, under **Getting started**, choose **Local model** instead of Claude. Hepi then works with an AI running on your own computer, free and offline:

1. Install [Ollama](https://ollama.com) (or LM Studio, llama.cpp or Jan, which use the OpenAI-style address).
2. Download a model that can use tools, for example `ollama pull qwen3:8b`.
3. Press **Find my models**, pick it, then **Test connection**.

Local models are slower and make more mistakes on hard pages than Claude; the safety rules are the same. Tick **This model can see screenshots** only for vision models (for example qwen2.5-vl or gemma3). If Ollama refuses the extension, start it with `OLLAMA_ORIGINS=chrome-extension://*`.

### Listening and transcribing
Hepi can pay attention to audio and video on a page. Say "Transcribe the recording into the Transcript box", press **Transcribe audio**, or right-click a player and choose **Transcribe with Hepi**. It downloads the recording (or records it while it plays) and turns speech into text:

- **In this browser** (default): a Whisper model runs inside Chrome. It downloads once (about 80 to 250 MB, your choice of size in **Listening**) and then works offline. Audio never leaves your computer.
- **Speech server**: any OpenAI-style `/audio/transcriptions` address, for example a local faster-whisper server.

Hepi never transcribes audio CAPTCHAs; it hands those to you.

### Fixing text that's already there
Ask "Fix the mistakes in my answer", press **Fix my writing**, or right-click a text box and choose **Fix my writing with Hepi**. Hepi reads the text and proposes small, exact corrections, shown as crossed-out and new words with a reason. Press **Approve changes** or **Keep my text**. Changes keep the box's formatting, and you can undo them with Ctrl+Z.

### Moving around
Hepi can press keys (Enter, Tab, Escape, arrows), open another page, go back and wait for slow pages. Opening a page on a different site, or pressing Enter where it would send a form, asks you first.

### My rules
In settings, under **My rules**, tell Hepi how you want it to work ("Always write in British English", "Never tick marketing boxes"), for every site or for one site. Hepi follows them on every task and in Guide me. Your rules can't switch off its safety rules.

### Look
Hepi follows your system's light or dark setting; choose **Light** or **Dark** under **Control → Appearance** to fix it. The panel is a frosted-glass sheet that stays readable over any page. Turn on **Reduce transparency** for a solid panel (Hepi also does this automatically when your system asks for less transparency or more contrast).

### My documents
In settings, under **My documents**, add your CV, resume, cover letter or certificates (PDF, Word .docx or .txt, up to 10 MB). Hepi reads their text to answer questions, and when a form has an upload field ("Upload your CV") it attaches the right document for you. Word and text files are read in your browser; a PDF is sent to Claude once to read its text. Your first CV or resume also fills **Your CV** in the profile if that's empty.

### Guide me
Press the **eye** button in the panel header. Hepi watches the page and tells you, in a few lines, what the page is, what's likely to happen next, and up to three things you could do. **Show me** highlights the element on the page; **Do it** starts that as a task (with the usual approvals). Hepi looks again when the page changes, at most every 30 seconds (change it in settings), and pauses itself after 20 updates if you're not using the page, to save cost. Turn it off with the eye button.

Guide me only advises; it never clicks. It won't give financial advice, and on betting or crash games (such as Aviator) it will say plainly that the results are random and can't be predicted. It won't suggest bets or strategies.

### Embedded forms
Many job sites show their application form inside a frame from another company (an "applicant tracking system"). Hepi reads and fills those too, and clicks Next inside them. CAPTCHA and ad frames are skipped.

### Control modes
| Mode | What Hepi does |
|---|---|
| Watch | Only reads and explains. No actions. |
| Confirm (default) | Fills fields and clicks Next/Continue on its own; asks before other clicks. |
| Auto | Works on its own, but still asks before submitting, paying, deleting, sending or agreeing to terms. |

Always, in every mode: Hepi never types passwords or card details and never solves CAPTCHAs. It hands those to you. It only attaches files you added under **My documents**; for anything else it asks you to pick the file.

### Dropdowns and dates
Hepi handles normal dropdowns and the custom "type to search" ones many sites use (the list appears as you type and you pick from it). It types, waits for the list and clicks the right choice in one step. Date and time fields get the format they need: "7 March 1995" becomes 1995-03-07. If a date is unclear, like 03/04/1995 (March or April?), Hepi won't guess; it asks.

### Site notes
When Hepi learns something about how a website works ("Country is a searchable dropdown", "scroll down to find Next"), it can save a short note and use it on your next visit. Notes are checked in code so they never contain your name, email, phone or other details. See and delete them in settings under **Site notes**.

## Develop

```bash
npm run watch      # rebuild on change, then press reload on chrome://extensions
npm run typecheck  # TypeScript
npm test           # unit tests (page reading, actions, safety rules, motion)
npm run e2e        # end-to-end: loads the extension in Chromium and fills a 3-page
                   # job application against a scripted fake Claude API (no cost)
npm run package    # build and zip to release/hepi-<version>.zip (for sharing or a store upload)
```

The end-to-end test also runs an axe accessibility scan (WCAG 2.2 AA) on the panel in light and dark mode and on the settings page, and saves screenshots to `test-results/`.

## How it works

```
src/
├── background/   the "brain" (service worker)
│   ├── agent.ts    agent loop: observe → Claude decides → safety check → act → verify
│   ├── ai.ts       Claude client, tools, instructions
│   ├── tabs.ts     connection to each tab's page agent
│   └── index.ts    wiring: tasks per tab, hotkey, toolbar button
├── content/      runs in each page
│   ├── snapshot.ts reads the page into a compact list of fields and buttons
│   ├── actions.ts  fills, selects, ticks and clicks like real input
│   ├── panel.ts    bubble, panel and focus ring (Shadow DOM)
│   └── spring.ts   interruptible spring motion for the bubble
├── options/      settings page (API key, profile, answers, control, log, data)
└── shared/       types, storage, safety rules, snapshot formatting
```

- **AI model:** Claude Opus 5.5 by default (`claude-opus-5-5`), with Sonnet 5.5 and Haiku 5.5 as cheaper options. Server-side refusal fallbacks are turned on for Opus and Sonnet.
- **Safety rules are code** (`src/shared/safety.ts`), not AI judgement. Page text is marked as untrusted data in the prompt.
- **Privacy:** password and card fields are masked before anything is sent; the profile, answers and log stay in `chrome.storage.local`.

## Known limits (next steps)

- Frames inside frames (nested two levels or more) are read, but ones Chrome doesn't allow extensions into (for example `about:blank` frames written by script on some sites) may be missed.
- Guide me screenshots the visible tab only while it's the active tab; otherwise it works from the page text.
- Calendar-style date pickers that don't use a real date field, and drag-and-drop-only upload areas, may need your help.
- Site notes are read for the site the task starts on.
- If Chrome restarts the background worker in the middle of a task (rare), the task stops and you can start it again.
- The in-browser Whisper download comes from huggingface.co; it's tested with a fake speech server here, not the real model download.
- Local models need tool calling; very small models (under about 7B) often get lost on long forms.
- Not tested yet against a live Claude API key in this repository's test suite (the e2e test uses a scripted fake).
