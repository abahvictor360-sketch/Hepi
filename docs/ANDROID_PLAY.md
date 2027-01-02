# Publishing Hepi for Android on Google Play

Google Play reviews apps that use the Accessibility API closely. Hepi isn't a tool built for people with disabilities (`isAccessibilityTool="false"`), so Play requires three things: an honest listing, a **prominent in-app disclosure** with a clear yes before the person turns the service on, and the **Accessibility API declaration** in Play Console, including a short video.

Hepi already has the in-app part: **Turn on** shows the explanation below, and only **Agree and open settings** takes the person to Android's switch.

## 1. In-app disclosure (already in the app)

Title: **How Hepi uses Accessibility**

> Hepi uses Android's Accessibility Service to do the tasks you ask for.
>
> • What it reads: while a task is running, when you ask about the screen, or while you have Guide me turned on, Hepi reads the text and buttons of the app in front of you. When the text isn't enough (a chart or a photo), it can take a picture of the screen, but never of screens with passwords, payment details or CAPTCHAs.
>
> • What it does: it taps, types and scrolls in that app for you, and shows you each step.
>
> • Where it goes: what Hepi reads is sent to the AI service you chose in settings (for example Claude), only to decide the next step. Hepi doesn't store it, sell it or use it for anything else.
>
> • What it never does: read or type passwords, sign-in codes or payment details, solve CAPTCHAs, or change its own permissions. It asks you before sending, paying, buying, deleting, installing or agreeing to anything.
>
> You can turn this off at any time in Android's Accessibility settings.

Buttons: **Agree and open settings** / **No thanks**.

## 2. Store listing

**Short description (80 characters max):**
> An AI assistant that floats over your apps and does tasks for you, with your OK.

**Full description:**
> Hepi is a personal AI assistant that floats over your apps as a small bubble. Tell it what you need, by typing or by voice, and it reads the screen and taps, types and scrolls for you: fill in a form, write a reply in your voice, move through an app's screens, or just explain what's in front of you, charts and photos included. Turn on Guide me and Hepi suggests what to do next as you use your phone; you choose.
>
> You stay in control. Hepi shows every step, asks before anything important (sending, paying, buying, deleting, installing, agreeing), and you can stop it at any time. It never reads or types passwords or payment details, and it hands CAPTCHAs to you.
>
> Bring your own AI: Claude, OpenAI, Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI, or your own server on your home network. Your key stays on your phone, encrypted.
>
> How Hepi uses Accessibility: Hepi uses Android's Accessibility Service to read the app in front of you and act in it, only while a task you started is running or Guide me is on. What it reads goes only to the AI service you chose, to decide the next step. Hepi doesn't collect, sell or share it.

**Developer:** letvicdoit. **Website:** https://letvicdoit.com.

**Category:** Productivity. **Content rating:** Everyone. **Contains ads:** No.

## 3. Play Console: Accessibility API declaration

| Question | Answer |
|---|---|
| Is your app an accessibility tool? | No |
| Core functionality that uses the API | Hepi does tasks the user asks for in other apps: it reads the on-screen text and controls of the app in front, and performs taps, typing and scrolling, with approval before important actions. |
| Data accessed | On-screen text and control labels of the foreground app, only while a user-started task runs or the user has turned on Guide me (which they can turn off at any time, and which pauses itself). Screenshots of the foreground app only when text isn't enough, never of screens with password, payment or CAPTCHA fields. Password fields are never read. |
| How it's used and shared | Sent to the AI service the user chose (user's own key) to decide the next step. Not stored, sold or used for ads. |
| Prominent disclosure | Shown from **Turn on** on the setup screen, before Android's settings open (screenshot and video). |
| Video | See below. |

**Video (about 60 seconds):** open Hepi → setup screen → press **Turn on** → the disclosure → **Agree** → Android's Accessibility settings → turn on Hepi assistant → open Messages → tap the bubble → "Text Sam that I'm running late" → Hepi types the message → the **Tap "Send"?** approval → Approve.

## 4. Data safety form

- **Data collected:** none by Hepi's developer. **Data shared:** screen content and the user's request go to the AI provider the user chose, using the user's own API key, encrypted in transit.
- **Personal info:** name, email and phone the user types into their profile stay on the device and go to the AI only as part of a task.
- **Screenshots:** sent to the chosen AI only as part of a task or Guide me, not stored.
- **Audio:** voice typing uses Android's speech recognition service; Hepi doesn't store recordings.
- **Deletion:** uninstalling Hepi deletes everything. Backups are off.

## 5. Other checks

- `targetSdk` 36, no `SYSTEM_ALERT_WINDOW` (the bubble is an accessibility overlay), only INTERNET and RECORD_AUDIO permissions.
- A privacy policy URL is required: say the same as sections 1 and 4.
- Plain HTTP is allowed only for the user's own AI server on their network; all services use HTTPS.
- Task memory stays on the phone (steps and short texts typed during a task, never from banking or password apps). Mention it in the privacy policy.
- Hepi Pro: if you turn on the paywall (see `licensing/README.md`), the app reads a small plan file from your website about twice a day (no personal data sent), and Google Play's Payments policy applies to selling Pro inside the app. Update the Data safety form and listing before you turn it on.
