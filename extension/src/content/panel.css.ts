// Styles for the Hepi overlay. Lives inside a Shadow DOM so websites can't restyle it.
// Design: "liquid glass" on the frame only (panel shell, launcher), quiet opaque surfaces for content.
// Tint opacities and text colours are chosen so text stays WCAG 2.2 AA readable over any page
// (worst cases: a black page behind the light theme, a white page behind the dark theme).
export const PANEL_CSS = /* css */ `
:host { all: initial; }
* { box-sizing: border-box; }

.root {
  /* ---- light ---- */
  --glass-bg: rgba(250, 250, 252, 0.80);
  --glass-bg-thick: rgba(250, 250, 252, 0.97);
  --glass-filter: blur(28px) saturate(170%) contrast(0.6) brightness(1.3);
  --glass-shadow: 0 12px 32px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.08);
  --rim-1: rgba(255, 255, 255, 0.90); --rim-2: rgba(255, 255, 255, 0.16); --rim-3: rgba(255, 255, 255, 0.55);
  --rim-inset: rgba(255, 255, 255, 0.85); --rim-hair: rgba(255, 255, 255, 0.35);
  --edge: rgba(0, 0, 0, 0.09);
  --sheen: 0.30;
  --surface: #FFFFFF;
  --surface-2: #F4F4F7;
  --label: #1D1D1F;
  --label-2: #4A4A50;          /* secondary text, safe on glass and surfaces */
  --separator: rgba(60, 60, 67, 0.13);
  --fill: rgba(120, 120, 128, 0.12);
  --fill-hover: rgba(120, 120, 128, 0.20);
  --accent: #0F766E;           /* Hepi teal: white on it is 5.5:1 */
  --accent-text: #0B5F59;      /* teal text on glass or white */
  --on-accent: #FFFFFF;
  --on-attention: #FFFFFF;
  --accent-soft: rgba(15, 118, 110, 0.10);
  --accent-halo: rgba(15, 118, 110, 0.28);
  --attention: #B93A0C;        /* "needs you": 5.5:1 on white */
  --attention-soft: rgba(185, 58, 12, 0.07);
  --danger: #C4122F;
  --success: #1E7F3A;
  --dot: #5EEAD4;
  --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.05), 0 4px 14px rgba(0, 0, 0, 0.05);
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
  --r-panel: 24px;
  color-scheme: light;

  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", Inter, system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  letter-spacing: -0.01em;
  color: var(--label);
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483000;
  -webkit-font-smoothing: antialiased;
}
.root[data-theme="dark"] {
  --glass-bg: rgba(28, 28, 32, 0.78);
  --glass-bg-thick: rgba(28, 28, 32, 0.97);
  --glass-filter: blur(28px) saturate(150%) brightness(0.6);
  --glass-shadow: 0 14px 40px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.4);
  --rim-1: rgba(255, 255, 255, 0.42); --rim-2: rgba(255, 255, 255, 0.06); --rim-3: rgba(255, 255, 255, 0.20);
  --rim-inset: rgba(255, 255, 255, 0.22); --rim-hair: rgba(255, 255, 255, 0.08);
  --edge: rgba(0, 0, 0, 0.5);
  --sheen: 0.14;
  --surface: #2C2C2E;
  --surface-2: #3A3A3C;
  --label: #F5F5F7;
  --label-2: #C2C2C8;
  --separator: rgba(255, 255, 255, 0.11);
  --fill: rgba(120, 120, 128, 0.24);
  --fill-hover: rgba(120, 120, 128, 0.34);
  --accent: #2DD4BF;
  --accent-text: #5EEAD4;
  --on-accent: #06201D;
  --on-attention: #2A1104;
  --accent-soft: rgba(45, 212, 191, 0.14);
  --accent-halo: rgba(45, 212, 191, 0.30);
  --attention: #FF9F5A;
  --attention-soft: rgba(255, 159, 90, 0.10);
  --danger: #FF6B6B;
  --success: #4ADE80;
  --dot: #06201D;
  --card-shadow: none;
  color-scheme: dark;
}

/* ---------- Glass primitive (frame only, never nested) ---------- */
.glass {
  isolation: isolate;
  background: var(--glass-bg);
  -webkit-backdrop-filter: var(--glass-filter);
  backdrop-filter: var(--glass-filter);
  box-shadow: inset 0 0.5px 0 var(--rim-inset), inset 0 0 0 0.5px var(--rim-hair), 0 0 0 0.5px var(--edge), var(--glass-shadow);
}
.glass::after { /* specular sheen across the top third */
  content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none;
  background: linear-gradient(180deg, rgb(255 255 255 / var(--sheen)) 0%, rgb(255 255 255 / calc(var(--sheen) * 0.2)) 34%, transparent 62%);
}
.glass::before { /* uneven rim: bright upper-left, faint sides, lifting again lower-right */
  content: ""; position: absolute; inset: 0; z-index: 3; border-radius: inherit; padding: 1px; pointer-events: none;
  background: linear-gradient(135deg, var(--rim-1) 0%, var(--rim-2) 45%, var(--rim-3) 100%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass { background: var(--glass-bg-thick); }
}
.root[data-rt="on"] .glass { background: var(--glass-bg-thick); backdrop-filter: none; -webkit-backdrop-filter: none; }
.root[data-rt="on"] .glass::after, .root[data-rt="on"] .scroll-edge { display: none; }

/* ---------- Launcher ---------- */
.bubble {
  pointer-events: auto;
  position: fixed;
  left: 0; top: 0;
  width: 52px; height: 52px;
  border-radius: 50%;
  border: 0;
  padding: 0;
  color: var(--accent-text);
  font: inherit;
  display: grid; place-items: center;
  cursor: grab;
  touch-action: none;
  user-select: none;
  will-change: transform;
  transition: scale 140ms var(--ease-out);
  --glass-bg: color-mix(in srgb, var(--surface) 70%, transparent);
  --glass-filter: blur(16px) saturate(170%);
}
.bubble:active { cursor: grabbing; }
.bubble.pressed { scale: 0.92; }
.bubble > svg { width: 40px; height: 40px; position: relative; z-index: 1; }
.bubble .dot, .logo .dot { fill: var(--attention); }
.bubble .badge {
  position: absolute; top: 0; right: 0; z-index: 4;
  width: 14px; height: 14px; border-radius: 50%;
  background: var(--attention);
  box-shadow: 0 0 0 2px var(--surface);
  display: none;
}
.bubble.attention .badge { display: block; }
.bubble.info:not(.attention) .badge { display: block; background: var(--accent); }
.bubble.working::after {
  content: ""; position: absolute; inset: -4px; border-radius: 50%; z-index: -1;
  border: 2px solid var(--accent); opacity: 0.5;
  background: none;
  animation: hepi-pulse 1.6s var(--ease-out) infinite;
}
@keyframes hepi-pulse { from { transform: scale(1); opacity: .5 } to { transform: scale(1.22); opacity: 0 } }

/* ---------- Panel shell ---------- */
.panel {
  pointer-events: auto;
  position: fixed;
  width: 392px;
  max-width: calc(100vw - 24px);
  max-height: min(660px, calc(100vh - 96px));
  display: flex; flex-direction: column;
  border-radius: var(--r-panel);
  contain: layout paint;
  opacity: 0;
  transform: translateY(8px) scale(0.96);
  visibility: hidden;
  transition: opacity 220ms var(--ease-out), transform 220ms var(--ease-out), visibility 0s linear 220ms;
}
.panel.open {
  opacity: 1; transform: none; visibility: visible;
  transition: opacity 320ms var(--ease-drawer), transform 320ms var(--ease-drawer), visibility 0s;
}
.panel > * { position: relative; z-index: 1; }

.header { display: flex; align-items: center; gap: 8px; padding: 12px 10px 8px 16px; }
.logo { width: 28px; height: 28px; color: var(--accent-text); flex: none; display: grid; place-items: center; }
.logo svg { width: 28px; height: 28px; }
.title { font-weight: 600; font-size: 15px; line-height: 20px; color: var(--label); }
.status-chip {
  font-size: 12px; line-height: 16px; font-weight: 500; letter-spacing: 0;
  padding: 3px 8px; border-radius: 999px; background: var(--fill); color: var(--label-2);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 150px;
}
.status-chip:empty { display: none; }
.status-chip.needs { background: var(--attention-soft); color: var(--attention); }
.status-chip.working { background: var(--accent-soft); color: var(--accent-text); }
.spacer { flex: 1; }
.icon-btn {
  width: 36px; height: 36px; border-radius: 50%; border: 0;
  background: transparent; color: var(--label-2);
  display: grid; place-items: center; cursor: pointer; flex: none;
  transition: background-color 150ms ease, color 150ms ease, scale 140ms var(--ease-out);
}
.icon-btn:active { scale: 0.92; }
.icon-btn.on { background: var(--accent-soft); color: var(--accent-text); }
.icon-btn svg, .btn svg, .step svg { width: 16px; height: 16px; flex: none; }
.scroll-edge { display: none; }

.body {
  /* content fades out under the header and above the composer instead of a hard line */
  -webkit-mask-image: linear-gradient(transparent, #000 10px, #000 calc(100% - 10px), transparent);
  mask-image: linear-gradient(transparent, #000 10px, #000 calc(100% - 10px), transparent);
  scrollbar-width: thin; scrollbar-color: var(--fill-hover) transparent;
  overflow-y: auto; overscroll-behavior: contain; padding: 8px 16px 12px; display: flex; flex-direction: column; gap: 14px; scroll-padding: 16px; }
.body:empty { display: none; }

/* ---------- Content surfaces (opaque, not glass) ---------- */
.surface, .notice, .guide, .card, .msg.hepi, .task {
  background: var(--surface);
  border-radius: 14px;
  box-shadow: var(--card-shadow);
}
.notice { padding: 12px 14px; font-size: 13.5px; color: var(--label-2); text-wrap: pretty; }
.notice strong { color: var(--label); font-weight: 600; }
.notice .quick { margin-top: 10px; }

.jobs { display: grid; gap: 8px; margin-bottom: 10px; }
.jobs .eyebrow { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; color: var(--accent-text); }
.jobs .eyebrow svg { width: 14px; height: 14px; }
.jobs .btn[disabled] { opacity: 1; color: var(--label-2); cursor: default; }
.followup { background: var(--surface); box-shadow: var(--card-shadow); border-radius: 14px; padding: 12px 14px; margin-bottom: 10px; display: grid; gap: 8px; }
.followup p { margin: 0; color: var(--label); font-size: 13.5px; }
.intro { margin: 2px 2px 0; color: var(--label-2); font-size: 13.5px; text-wrap: pretty; }
.quick { display: flex; flex-wrap: wrap; gap: 8px; }
.chips { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.chips .btn { justify-content: flex-start; min-height: 44px; padding: 8px 12px; border-radius: 12px; background: var(--surface); box-shadow: var(--card-shadow); font-weight: 500; text-align: left; }
.chips .btn.primary { background: var(--accent); color: var(--on-accent); font-weight: 600; }
.chips .btn svg { color: var(--accent-text); }
.chips .btn.primary svg { color: inherit; }

.task { padding: 12px 14px; display: flex; flex-direction: column; gap: 4px; }
.task-title { font-weight: 600; color: var(--label); font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
.task-sub { font-size: 12.5px; color: var(--label-2); display: flex; justify-content: space-between; gap: 8px; font-variant-numeric: tabular-nums; }
.task .quick { margin-top: 8px; }
.progress { height: 3px; border-radius: 2px; background: var(--fill); overflow: hidden; margin-top: 6px; }
.progress > i { display: block; height: 100%; width: 30%; background: var(--accent); border-radius: 2px; animation: hepi-slide 1.4s cubic-bezier(0.77, 0, 0.175, 1) infinite; }
@keyframes hepi-slide { from { transform: translateX(-100%) } to { transform: translateX(340%) } }

.steps { list-style: none; margin: 0; padding: 0 2px; display: flex; flex-direction: column; gap: 2px; }
.step { display: grid; grid-template-columns: 18px 1fr; gap: 8px; align-items: start; padding: 4px 0; font-size: 13px; }
.step .icon { margin-top: 2px; color: var(--label-2); transition: color 150ms ease; }
.step.done .icon { color: var(--success); }
.step.working .icon { color: var(--accent-text); }
.step.working .label { font-weight: 600; }
.step.failed .icon { color: var(--danger); }
.step.waiting .icon { color: var(--attention); }
.step .label { color: var(--label); font-weight: 500; }
.step.skipped .label { color: var(--label-2); }
.step .detail { color: var(--label-2); overflow-wrap: anywhere; font-size: 12.5px; }
.step .tag { font-size: 12px; color: var(--accent-text); margin-left: 6px; font-weight: 500; }

/* The one loud element: something needs the user. */
.card {
  padding: 14px;
  display: flex; flex-direction: column; gap: 10px;
  box-shadow: 0 0 0 1.5px var(--attention), var(--card-shadow);
  animation: hepi-rise 220ms var(--ease-out);
}
.card .eyebrow { font-size: 12.5px; font-weight: 600; color: var(--attention); display: flex; align-items: center; gap: 6px; letter-spacing: 0; }
.card .eyebrow svg { width: 14px; height: 14px; }
.card .q { color: var(--label); font-weight: 600; font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
.card .detail { color: var(--label-2); font-size: 13px; text-wrap: pretty; white-space: pre-line; }
.card .preview { max-height: 260px; overflow: auto; margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--surface-2); color: var(--label); font: 12.5px/1.45 inherit; font-family: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
.card .row { display: flex; gap: 8px; flex-wrap: wrap; }
.card label.remember { font-size: 12.5px; color: var(--label-2); display: flex; align-items: center; gap: 8px; cursor: pointer; min-height: 24px; }
.card label.remember input { width: 16px; height: 16px; accent-color: var(--accent); margin: 0; }
@keyframes hepi-rise { from { opacity: 0; transform: translateY(6px) } to { opacity: 1; transform: none } }

.edits { list-style: none; margin: 0; padding: 8px 0 0; max-height: 220px; overflow-y: auto; border-top: 0.5px solid var(--separator); font-size: 13px; display: flex; flex-direction: column; gap: 6px; }
.edits li { overflow-wrap: anywhere; padding: 6px 8px; background: var(--surface-2); border-radius: 8px; }
.edits del { color: var(--danger); text-decoration: line-through; text-decoration-thickness: 1px; }
.edits ins { color: var(--success); text-decoration: none; font-weight: 600; }
.edits .arrow { margin: 0 6px; color: var(--label-2); }
.edits .why { display: block; font-size: 12px; color: var(--label-2); margin-top: 2px; }
.review { max-height: 220px; overflow-y: auto; border-top: 0.5px solid var(--separator); padding-top: 6px; }
.review h4 { margin: 8px 0 4px; font-size: 12.5px; color: var(--label-2); font-weight: 600; letter-spacing: 0; }
.review dl { margin: 0; display: grid; grid-template-columns: minmax(80px, 40%) 1fr; gap: 4px 10px; font-size: 12.5px; }
.review dt { color: var(--label-2); overflow-wrap: anywhere; }
.review dd { margin: 0; color: var(--label); overflow-wrap: anywhere; white-space: pre-wrap; }
.review .ai { color: var(--accent-text); font-size: 12px; display: block; }

.guide { padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.guide-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12.5px; }
.guide-head .eyebrow { display: flex; align-items: center; gap: 6px; font-weight: 600; color: var(--accent-text); letter-spacing: 0; }
.guide-head .eyebrow svg { width: 14px; height: 14px; }
.guide .muted { color: var(--label-2); }
.guide p { margin: 0; font-size: 13.5px; color: var(--label); text-wrap: pretty; }
.guide .g-pred { color: var(--label-2); }
.guide .g-pred strong { color: var(--label); font-weight: 600; }
.suggs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sugg { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 10px; background: var(--surface-2); font-size: 13px; color: var(--label); }
.sugg .row { display: flex; gap: 6px; flex-wrap: wrap; }
.sugg .row:empty { display: none; }
.guide .row { display: flex; gap: 8px; }

.chat { display: flex; flex-direction: column; gap: 6px; }
.msg { padding: 9px 12px; font-size: 14px; line-height: 21px; white-space: pre-wrap; overflow-wrap: anywhere; text-wrap: pretty; animation: hepi-msg 200ms var(--ease-out); max-width: 92%; }
.msg.hepi { color: var(--label); border-radius: 16px 16px 16px 6px; align-self: flex-start; }
.msg.md { white-space: normal; }
.msg.md p { margin: 0 0 8px; }
.msg.md > :last-child { margin-bottom: 0; }
.msg.md h3, .msg.md h4, .msg.md h5 { font-size: 14px; line-height: 20px; font-weight: 650; margin: 12px 0 4px; color: var(--label); }
.msg.md > h3:first-child, .msg.md > h4:first-child { margin-top: 0; }
.msg.md ul, .msg.md ol { margin: 0 0 8px; padding-left: 20px; }
.msg.md li { margin: 2px 0; }
.msg.md a { color: var(--accent-text); text-underline-offset: 2px; }
.msg.md code { font: 12.5px ui-monospace, "SF Mono", Menlo, monospace; background: var(--fill); padding: 1px 5px; border-radius: 5px; }
.msg.md .copy { display: flex; margin-top: 8px; min-height: 30px; padding: 0 12px; font-size: 12.5px; }
.msg.user { background: var(--accent-soft); color: var(--label); align-self: flex-end; border-radius: 16px 16px 6px 16px; max-width: 85%; }
@keyframes hepi-msg { from { opacity: 0; transform: translateY(4px) } to { opacity: 1; transform: none } }
.error { color: var(--danger); font-size: 13px; margin: 0; padding: 10px 12px; border-radius: 12px; background: var(--surface); box-shadow: 0 0 0 1px var(--danger); }
.error .row { margin-top: 8px; display: flex; gap: 8px; }

/* ---------- Composer ---------- */
.composer { display: flex; align-items: center; gap: 6px; margin: 4px 12px 0; padding: 4px 4px 4px 14px; border-radius: 999px; background: var(--surface); box-shadow: 0 0 0 0.5px var(--separator), var(--card-shadow); }
.composer .input { border: 0; background: transparent; padding: 8px 0; min-height: 40px; box-shadow: none; }
.composer .input:focus-visible { outline: none; }
.composer:focus-within { box-shadow: 0 0 0 1.5px var(--accent), var(--card-shadow); }
.composer .btn { width: 36px; height: 36px; min-height: 36px; padding: 0; border-radius: 50%; justify-content: center; }
.input, textarea.input {
  flex: 1; min-width: 0; font: inherit; font-size: 14px; letter-spacing: -0.01em;
  color: var(--label); background: var(--surface-2);
  border: 0; border-radius: 10px; padding: 8px 12px; min-height: 40px;
  box-shadow: inset 0 0 0 0.5px var(--separator);
}
textarea.input { resize: vertical; min-height: 64px; line-height: 1.45; }
.input::placeholder { color: var(--label-2); opacity: 1; }
.input:disabled { opacity: 0.55; cursor: not-allowed; }

/* ---------- Footer: mode switch, cost, log ---------- */
.footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px 12px 16px; font-size: 12px; color: var(--label-2); }
.footer .meta { display: flex; align-items: center; gap: 4px; font-variant-numeric: tabular-nums; }
.segmented { display: inline-flex; padding: 2px; border-radius: 10px; background: var(--fill); gap: 2px; border: 0; margin: 0; min-width: 0; }
.segmented legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.segmented label { position: relative; }
.segmented input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.segmented span { display: block; padding: 5px 10px; min-height: 28px; border-radius: 8px; font-size: 12.5px; font-weight: 500; color: var(--label-2); transition: background-color 160ms var(--ease-out), color 160ms ease; letter-spacing: 0; }
.segmented input:checked + span { background: var(--surface); color: var(--label); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12), 0 0 0 0.5px var(--separator); font-weight: 600; }
.segmented input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 1px; }
.mode-hint { padding: 0 16px 2px; font-size: 12px; color: var(--label-2); margin: 0; }

/* ---------- Buttons ---------- */
.btn {
  font: inherit; font-size: 13px; font-weight: 600; letter-spacing: -0.005em;
  min-height: 36px; padding: 6px 14px; border-radius: 12px;
  border: 0; background: var(--fill); color: var(--label);
  display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
  transition: background-color 150ms ease, scale 140ms var(--ease-out), filter 150ms ease;
}
.btn:active { scale: 0.97; }
.btn.primary, .btn.attention { background: var(--accent); color: var(--on-accent); }
.btn.stop { background: var(--fill); color: var(--label); }
.composer .btn.stop { width: auto; padding: 0 14px 0 12px; border-radius: 999px; }
.composer .btn.mic { background: transparent; color: var(--label-2); box-shadow: none; }
.composer .btn.mic:hover:not(:disabled) { background: var(--fill); color: var(--label); }
.composer .btn.mic.on { background: var(--attention); color: var(--on-attention, #fff); animation: hepi-pulse 1.6s ease-in-out infinite; }
.mic-note { margin: 6px 20px 0; font-size: 12.5px; line-height: 18px; color: var(--label-2); }
@keyframes hepi-pulse { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--attention) 45%, transparent); } 50% { box-shadow: 0 0 0 6px transparent; } }
.btn.danger { background: var(--danger); color: #FFFFFF; }
.btn.link { background: transparent; color: var(--accent-text); padding: 4px 8px; min-height: 28px; font-weight: 500; border-radius: 8px; }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
@media (hover: hover) and (pointer: fine) {
  .btn:hover:not(:disabled) { background: var(--fill-hover); }
  .btn.primary:hover:not(:disabled), .btn.attention:hover:not(:disabled) { background: var(--accent); filter: brightness(1.08); }
  .btn.link:hover { background: var(--fill); }
  .chips .btn:hover { background: var(--surface-2); }
  .chips .btn.primary:hover { background: var(--accent); }
  .icon-btn:hover { background: var(--fill); color: var(--label); }
}
@media (pointer: coarse) {
  .btn, .icon-btn { min-height: 44px; }
  .icon-btn { width: 44px; height: 44px; }
}

:focus { outline: none; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; box-shadow: 0 0 0 5px var(--accent-halo); }

/* ---------- Focus ring drawn on the page ---------- */
.ring {
  position: fixed; pointer-events: none;
  border: 2px solid var(--accent);
  border-radius: 10px;
  box-shadow: 0 0 0 4px var(--accent-halo);
  opacity: 0; transition: opacity 150ms var(--ease-out);
}
.ring.show { opacity: 1; }
.ring .chip {
  position: absolute; left: -2px; bottom: calc(100% + 6px);
  background: var(--accent); color: var(--on-accent);
  font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; letter-spacing: 0;
  white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
}
.ring.below .chip { bottom: auto; top: calc(100% + 6px); }

.sr-only, .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* ---------- Accessibility preferences ---------- */
@media (prefers-reduced-transparency: reduce) {
  .glass { background: var(--glass-bg-thick); backdrop-filter: none; -webkit-backdrop-filter: none; }
  .glass::after, .scroll-edge { display: none; }
}
@media (prefers-contrast: more) {
  .root { --glass-bg: var(--glass-bg-thick); --label-2: var(--label); --separator: currentColor; }
  .glass { backdrop-filter: none; -webkit-backdrop-filter: none; }
  .glass::before, .glass::after { display: none; }
  .glass, .card, .btn, .notice, .guide, .task, .msg, .composer, .segmented { outline: 1px solid currentColor; outline-offset: -1px; }
}
@media (forced-colors: active) {
  .glass, .card, .btn, .input, .notice, .guide, .task, .msg, .composer, .bubble {
    forced-color-adjust: auto; background: Canvas; color: CanvasText; border: 1px solid CanvasText; box-shadow: none; backdrop-filter: none;
  }
  .glass::before, .glass::after, .scroll-edge { display: none; }
  .btn.primary, .btn.attention { background: ButtonFace; color: ButtonText; border-color: ButtonText; }
  .segmented input:checked + span { outline: 2px solid Highlight; }
  :focus-visible { outline: 2px solid Highlight; }
  svg { stroke: currentColor; }
}
@media (prefers-reduced-motion: reduce) {
  .panel, .panel.open { transform: none !important; transition-property: opacity, visibility; transition-duration: 120ms; }
  .ring, .btn, .bubble, .icon-btn, .segmented span { transition: none !important; }
  .card, .msg { animation: none; }
  .bubble.working::after, .progress > i, .composer .btn.mic.on { animation: none; }
  .progress > i { width: 100%; opacity: 0.5; }
}
`;
