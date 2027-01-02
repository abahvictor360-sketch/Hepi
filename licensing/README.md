# Hepi Pro: turning on payments later

Hepi ships **free, with the paywall off**. Nothing here needs a database or a server today. When you
want people to pay, you sign a small file and put it on your website, and every copy of Hepi
(browser extension, desktop app, Android app) starts asking free users to upgrade for the features
you choose.

## How it works

- **Plan file.** A short signed text file at your plan address (`plan-url.txt`, currently
  `https://letvicdoit.com/hepi/plan.txt`). It says whether the paywall is on, which features are
  Pro-only, how many free tasks a day free users get, and where to buy. The apps read it about
  twice a day. It's a plain GET with no cookies and nothing about the person.
- **Licence keys.** When someone pays, you give them a licence key (`HEPI1.…`). They paste it into
  Hepi's settings (Hepi Pro section). Hepi checks it offline, with no server call.
- **Signatures.** Both are signed with your private key (ECDSA P-256). The apps contain only the
  public key, so nobody else can switch your paywall or make keys.
- **Safe defaults.** No public key built in (today's state), no plan file, a file that doesn't
  verify, or an expired plan all mean **everything is free**. Hepi never locks people out because
  your website is down.

## Step 1: make your key (once, any time before you launch Pro)

```bash
node licensing/hepi-plan.mjs keys
```

This writes your **private key** to `~/.hepi-plan/private.pem` (or the path in `HEPI_PLAN_KEY`) and
your **public key** to `licensing/public-key.txt`. Then:

1. Back up the private key somewhere safe, for example a password manager. If you lose it, you
   can't make new keys. If it leaks, anyone can make them. Never commit it.
2. Commit `public-key.txt`, then rebuild and release all three apps. Their builds read the file:
   `extension/scripts/build.mjs`, `desktop/scripts/build.mjs` and `android/app/build.gradle.kts`.

Until you publish a plan file, those builds behave exactly as before. The only visible change is a
"Hepi Pro" section in settings that says everything is included.

## Step 2: turn the paywall on (whenever you decide, no app update)

Copy `plan.example.json`, change it to suit you, then sign it:

```json
{
  "paywall": true,
  "pro": ["research", "guide", "memory", "computer"],
  "freeTasksPerDay": 10,
  "buyUrl": "https://letvicdoit.com/hepi/pro",
  "message": "Hepi Pro: unlimited tasks, deep research, Guide me and memory.",
  "validDays": 45,
  "revoked": []
}
```

```bash
node licensing/hepi-plan.mjs plan my-plan.json --out plan.txt
```

Upload `plan.txt` to your plan address. Serve it as text with the header
`Access-Control-Allow-Origin: *`, so the browser extension can read it. Within about 12 hours every
copy of Hepi picks it up.

**Features you can keep for Pro.** Anything you leave out stays free.

| id | What it locks |
| --- | --- |
| `research` | Deep research: web searches and reading pages in the background |
| `guide` | Guide me (Hepi watches and suggests) |
| `memory` | Repeating tasks from memory without the AI |
| `computer` | The extension handing tasks to the desktop app |
| `local` | Offline models on the person's own computer |
| `voice` | Microphone dictation and transcription |

`freeTasksPerDay` limits tasks that use the AI. Repeats from memory never count. Use `0` for no limit.

**Expiry.** The plan stops counting after `validDays`. Before then, re-sign and upload a fresh copy
(a monthly calendar reminder works). Use `"validDays": 0` for a plan that never expires.

**Turning it off again.** Sign a plan with `"paywall": false` and upload it. Apps only accept a plan
newer than the one they have, so an old file can't be replayed.

## Step 3: sell licence keys

When someone pays (through Paystack, Flutterwave, Stripe, Gumroad, Lemon Squeezy or any other
checkout), make their key:

```bash
node licensing/hepi-plan.mjs license --days 365 --label "Order 1042"
```

Send them the printed `HEPI1.…` key. Use `--days 0` for a lifetime key, and keep the licence id it
prints. To cancel a key (after a refund, or if one is shared publicly), add its id to `"revoked"`,
then re-sign and upload the plan.

Later you can automate this: your checkout's webhook runs the same signing code (see `makeToken` in
`hepi-plan.mjs`) on your server and emails the key. The apps don't change.

## Check a key or plan

```bash
node licensing/hepi-plan.mjs check "HEPI1.…"
```

## Honest limits

Checks that run on the person's own device can be defeated by someone determined: they can edit the
app, or block the plan address before the first check. That's true of every offline licence scheme.
It's fine for keeping honest people honest. If you ever need real enforcement, put the AI behind
your own server (a Hepi-run API proxy that checks the licence) rather than the person's own API key.
Tell buyers what Pro includes before they pay, and keep `message` accurate.

## Store rules

- **Google Play:** digital features unlocked inside an Android app must normally be sold through
  Google Play Billing. Selling keys on your website and unlocking them in the app can break Play
  policy in many countries. Before turning on the paywall for the Play version, check the current
  Payments policy, or sell Pro in the Android app through Play Billing.
- **Chrome Web Store:** payments through your own site are fine. Describe the paid features in the
  store listing.
- The desktop app has no store rules of this kind.
