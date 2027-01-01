# Publishing the browser extension (so browsers offer "Add Hepi?" themselves)

Browsers never let another program install an extension silently. What the Hepi desktop app can do depends on whether Hepi is in the browser stores:

| | Before publishing | After publishing |
|---|---|---|
| When a browser opens without Hepi | Hepi pops up: "Add Hepi to Chrome?" | Same |
| **Set it up** | Copies the extension to a folder, opens the extensions page, shows 3 steps; **Let Hepi do the clicks** does them while you watch | The browser itself asks "Add Hepi?" next time it starts (Windows and macOS), and the store page opens now |
| Linux | Same as before publishing | Same (the browser route needs admin rights there) |

## Steps

1. Build the store package: `cd extension && npm run package`. This writes two zips to `extension/release/`:
   - `hepi-<version>.zip`: for Load unpacked and the desktop app (keeps the fixed ID from the manifest `key`).
   - `hepi-<version>-store.zip`: for the stores (no `key`; the stores give their own ID).
2. Upload `hepi-<version>-store.zip`:
   - **Chrome Web Store:** [Developer Dashboard](https://chrome.google.com/webstore/devconsole) (one-time developer fee).
   - **Edge Add-ons:** [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge) (free).
3. When each is approved, copy its 32-letter ID into `desktop/store-ids.json`:
   ```json
   { "chrome": "abcdefghijklmnopabcdefghijklmnop", "edge": "ponmlkjihgfedcbaponmlkjihgfedcba" }
   ```
4. Rebuild the desktop app (`npm run dist`). It now registers the store IDs and the browser offers Hepi by itself. The app's link with the extension also accepts the store IDs.

## Permission justifications (for the store forms)

| Permission | Why Hepi needs it |
|---|---|
| `<all_urls>` host access, content scripts | Hepi's panel works on any page the user opens, and reads and fills the page's forms when asked. |
| `storage`, `unlimitedStorage` | The profile, CV and documents the user saves, kept only in the browser. |
| `offscreen` | Turning audio (from the page, or the user's voice when they press the mic) into text with a speech model that runs in the browser. |
| `contextMenus` | Right-click actions: transcribe, fix my writing, make it sound natural, summarise this page. |
| `declarativeNetRequestWithHostAccess` | Lets the extension talk to an AI running on the user's own computer (Ollama), which otherwise rejects browser requests. |
| `nativeMessaging` | Talks to the Hepi desktop app when the user has it, to hand over tasks outside the browser. Only Hepi's own app answers. |
| Microphone (asked at runtime) | Typing by voice, only while the mic button is on. |

**Single purpose:** a personal assistant that reads the current page and does tasks the user asks for, with approval before important actions.

**Data use:** page content and the user's request go to the AI service the user chose (their own key, or a model on their computer). Nothing is sold or used for ads. Keys stay in the browser.
