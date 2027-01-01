// Styles for the Hepi overlay. Lives inside a Shadow DOM so websites can't restyle it.
// Colour tokens follow docs/DESIGN.md section 12.5 (contrast-checked).
export const PANEL_CSS = /* css */ `
:host { all: initial; }
* { box-sizing: border-box; }

.root {
  --hepi-primary: #0F766E;
  --hepi-on-primary: #FFFFFF;
  --hepi-primary-soft: rgba(15, 118, 110, 0.10);
  --hepi-attention: #C2410C;
  --hepi-on-attention: #FFFFFF;
  --hepi-attention-soft: rgba(194, 65, 12, 0.08);
  --hepi-danger: #DC2626;
  --hepi-on-danger: #FFFFFF;
  --hepi-bg: rgba(255, 255, 255, 0.92);
  --hepi-bg-solid: #FFFFFF;
  --hepi-surface: #F8FAFC;
  --hepi-text: #134E4A;
  --hepi-strong: #0F172A;
  --hepi-muted: #475569;
  --hepi-border: #E2E8F0;
  --hepi-ring: #0F766E;
  --hepi-dot: #5EEAD4;
  --hepi-shadow: 0 10px 30px rgba(15, 23, 42, 0.18), 0 1px 3px rgba(15, 23, 42, 0.12);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 14px;
  line-height: 1.45;
  color: var(--hepi-text);
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483647;
}
@media (prefers-color-scheme: dark) {
  .root {
    --hepi-primary: #2DD4BF;
    --hepi-on-primary: #0B1220;
    --hepi-primary-soft: rgba(45, 212, 191, 0.12);
    --hepi-attention: #FB923C;
    --hepi-on-attention: #0B1220;
    --hepi-attention-soft: rgba(251, 146, 60, 0.10);
    --hepi-danger: #F87171;
    --hepi-on-danger: #0B1220;
    --hepi-bg: rgba(11, 18, 32, 0.92);
    --hepi-bg-solid: #0B1220;
    --hepi-surface: #111A2E;
    --hepi-text: #E2E8F0;
    --hepi-strong: #F8FAFC;
    --hepi-muted: #94A3B8;
    --hepi-border: #1E293B;
    --hepi-ring: #2DD4BF;
    --hepi-dot: #0B1220;
    --hepi-shadow: 0 10px 30px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.4);
  }
}

/* ---------- Bubble ---------- */
.bubble {
  pointer-events: auto;
  position: fixed;
  left: 0; top: 0;
  width: 48px; height: 48px;
  border-radius: 50%;
  border: 0;
  background: var(--hepi-primary);
  color: var(--hepi-on-primary);
  font-family: inherit;
  font-weight: 700;
  font-size: 20px;
  line-height: 1;
  display: grid; place-items: center;
  box-shadow: var(--hepi-shadow);
  cursor: grab;
  touch-action: none;
  user-select: none;
  will-change: transform;
  transition: scale 100ms ease-out;
}
.bubble:active { cursor: grabbing; }
.bubble.pressed { scale: 0.94; }
.bubble > svg { width: 48px; height: 48px; }
.bubble .dot, .logo .dot { fill: var(--hepi-dot); }
.logo svg { width: 24px; height: 24px; }
.bubble .badge {
  position: absolute; top: -2px; right: -2px;
  width: 14px; height: 14px; border-radius: 50%;
  background: var(--hepi-attention);
  border: 2px solid var(--hepi-bg-solid);
  display: none;
}
.bubble.attention .badge { display: block; }
.bubble.info:not(.attention) .badge { display: block; background: var(--hepi-dot); border-color: var(--hepi-primary); }
.icon-btn.on { background: var(--hepi-primary-soft); color: var(--hepi-primary); }

.guide { border: 1px solid var(--hepi-border); background: var(--hepi-surface); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.guide-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12px; }
.guide-head .eyebrow { display: flex; align-items: center; gap: 6px; font-weight: 600; color: var(--hepi-primary); }
.guide-head .eyebrow svg { width: 14px; height: 14px; }
.guide .muted { color: var(--hepi-muted); }
.guide p { margin: 0; font-size: 13px; color: var(--hepi-strong); }
.guide .g-pred { color: var(--hepi-text); }
.suggs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sugg { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-radius: 8px; background: var(--hepi-bg-solid); border: 1px solid var(--hepi-border); font-size: 13px; color: var(--hepi-strong); }
.sugg .row { display: flex; gap: 6px; flex-wrap: wrap; }
.sugg .row:empty { display: none; }
.guide .row { display: flex; gap: 8px; }
.bubble.working::after {
  content: ""; position: absolute; inset: -4px; border-radius: 50%;
  border: 2px solid var(--hepi-primary); opacity: 0.5;
  animation: hepi-pulse 1.6s ease-out infinite;
}
@keyframes hepi-pulse { from { transform: scale(1); opacity: .5 } to { transform: scale(1.25); opacity: 0 } }

/* ---------- Panel ---------- */
.panel {
  pointer-events: auto;
  position: fixed;
  width: 360px;
  max-width: calc(100vw - 24px);
  max-height: min(640px, calc(100vh - 96px));
  display: flex; flex-direction: column;
  background: var(--hepi-bg);
  -webkit-backdrop-filter: saturate(1.4) blur(16px);
  backdrop-filter: saturate(1.4) blur(16px);
  border: 1px solid var(--hepi-border);
  border-radius: 14px;
  box-shadow: var(--hepi-shadow);
  overflow: hidden;
  opacity: 0;
  transform: translateY(8px);
  visibility: hidden;
  transition: opacity 120ms ease-in, transform 120ms ease-in, visibility 0s linear 120ms;
}
.panel.open {
  opacity: 1; transform: none; visibility: visible;
  transition: opacity 200ms ease-out, transform 200ms ease-out, visibility 0s;
}
@media (prefers-reduced-transparency: reduce) {
  .panel { background: var(--hepi-bg-solid); backdrop-filter: none; -webkit-backdrop-filter: none; }
}
@media (prefers-contrast: more) {
  .panel { background: var(--hepi-bg-solid); backdrop-filter: none; border-color: var(--hepi-muted); }
}

.header {
  display: flex; align-items: center; gap: 8px;
  padding: 10px 10px 10px 14px;
  border-bottom: 1px solid var(--hepi-border);
}
.logo {
  width: 24px; height: 24px; border-radius: 50%;
  background: var(--hepi-primary); color: var(--hepi-on-primary);
  display: grid; place-items: center; font-weight: 700; font-size: 13px; flex: none;
}
.title { font-weight: 600; font-size: 16px; color: var(--hepi-strong); flex: 1; }
select.mode {
  font: inherit; font-size: 13px; color: var(--hepi-text);
  background: var(--hepi-surface); border: 1px solid var(--hepi-border); border-radius: 8px;
  padding: 4px 6px; min-height: 28px; cursor: pointer;
}
.icon-btn {
  width: 28px; height: 28px; border-radius: 8px; border: 0;
  background: transparent; color: var(--hepi-muted);
  display: grid; place-items: center; cursor: pointer; flex: none;
}
.icon-btn:hover { background: var(--hepi-surface); color: var(--hepi-strong); }
.icon-btn svg, .btn svg, .step svg { width: 16px; height: 16px; }

.body { overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 12px; }
.body:empty { display: none; }

.notice {
  background: var(--hepi-surface); border: 1px solid var(--hepi-border);
  border-radius: 10px; padding: 10px 12px; font-size: 13px; color: var(--hepi-muted);
}
.notice strong { color: var(--hepi-strong); }

.quick { display: flex; flex-wrap: wrap; gap: 8px; }

.task-title { font-weight: 600; color: var(--hepi-strong); font-size: 14px; }
.task-sub { font-size: 13px; color: var(--hepi-muted); display: flex; justify-content: space-between; gap: 8px; }
.progress { height: 4px; border-radius: 2px; background: var(--hepi-border); overflow: hidden; margin-top: 6px; }
.progress > i { display: block; height: 100%; width: 0; background: var(--hepi-primary); border-radius: 2px; transition: width 250ms ease-out; }
.progress.indeterminate > i { width: 30%; animation: hepi-slide 1.2s ease-in-out infinite; }
@keyframes hepi-slide { from { transform: translateX(-100%) } to { transform: translateX(340%) } }

.steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.step { display: grid; grid-template-columns: 18px 1fr; gap: 8px; align-items: start; padding: 4px 0; font-size: 13px; }
.step .icon { margin-top: 2px; color: var(--hepi-muted); }
.step.done .icon { color: var(--hepi-primary); }
.step.working .icon { color: var(--hepi-primary); }
.step.failed .icon { color: var(--hepi-danger); }
.step .label { color: var(--hepi-strong); font-weight: 500; }
.step .detail { color: var(--hepi-muted); overflow-wrap: anywhere; }
.step .tag { font-size: 12px; color: var(--hepi-primary); margin-left: 4px; }

.card {
  border: 1px solid var(--hepi-attention);
  background: var(--hepi-attention-soft);
  border-radius: 10px; padding: 10px 12px;
  display: flex; flex-direction: column; gap: 8px;
}
.card .eyebrow { font-size: 12px; font-weight: 600; color: var(--hepi-attention); display: flex; align-items: center; gap: 6px; }
.card .eyebrow svg { width: 14px; height: 14px; }
.card .q { color: var(--hepi-strong); font-weight: 500; overflow-wrap: anywhere; }
.card .detail { color: var(--hepi-muted); font-size: 13px; }
.card .row { display: flex; gap: 8px; flex-wrap: wrap; }
.card label.remember { font-size: 12px; color: var(--hepi-muted); display: flex; align-items: center; gap: 6px; cursor: pointer; }

.edits { list-style: none; margin: 0; padding: 6px 0 0; max-height: 220px; overflow-y: auto; border-top: 1px solid var(--hepi-border); font-size: 13px; }
.edits li { padding: 4px 0; overflow-wrap: anywhere; }
.edits del { color: var(--hepi-danger, #b42318); text-decoration: line-through; }
.edits ins { color: var(--hepi-success, #067647); text-decoration: none; font-weight: 600; }
.edits .arrow { margin: 0 6px; color: var(--hepi-muted); }
.edits .why { display: block; font-size: 11px; color: var(--hepi-muted); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.review { max-height: 220px; overflow-y: auto; border-top: 1px solid var(--hepi-border); padding-top: 6px; }
.review h4 { margin: 6px 0 2px; font-size: 12px; color: var(--hepi-muted); font-weight: 600; }
.review dl { margin: 0; display: grid; grid-template-columns: minmax(80px, 40%) 1fr; gap: 2px 8px; font-size: 12px; }
.review dt { color: var(--hepi-muted); overflow-wrap: anywhere; }
.review dd { margin: 0; color: var(--hepi-strong); overflow-wrap: anywhere; white-space: pre-wrap; }
.review .ai { color: var(--hepi-primary); font-size: 11px; display: block; }

.chat { display: flex; flex-direction: column; gap: 6px; }
.msg { padding: 8px 10px; border-radius: 10px; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.msg.hepi { background: var(--hepi-surface); color: var(--hepi-strong); border: 1px solid var(--hepi-border); }
.msg.user { background: var(--hepi-primary-soft); color: var(--hepi-strong); align-self: flex-end; max-width: 85%; }
.error { color: var(--hepi-danger); font-size: 13px; }

.composer { display: flex; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--hepi-border); }
.input, textarea.input {
  flex: 1; min-width: 0; font: inherit; font-size: 14px;
  color: var(--hepi-strong); background: var(--hepi-bg-solid);
  border: 1px solid var(--hepi-border); border-radius: 8px; padding: 6px 10px; min-height: 32px;
}
textarea.input { resize: vertical; min-height: 60px; }
.input::placeholder { color: var(--hepi-muted); }
.input:disabled { opacity: 0.6; }

.footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 14px 10px; font-size: 12px; color: var(--hepi-muted); }

.btn {
  font: inherit; font-size: 13px; font-weight: 600;
  min-height: 32px; padding: 6px 12px; border-radius: 8px;
  border: 1px solid var(--hepi-border); background: var(--hepi-bg-solid); color: var(--hepi-strong);
  display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
  transition: background-color 150ms ease-out, scale 100ms ease-out;
}
.btn:hover { background: var(--hepi-surface); }
.btn:active { scale: 0.97; }
.btn.primary { background: var(--hepi-primary); border-color: var(--hepi-primary); color: var(--hepi-on-primary); }
.btn.primary:hover { filter: brightness(1.06); }
.btn.attention { background: var(--hepi-attention); border-color: var(--hepi-attention); color: var(--hepi-on-attention); }
.btn.danger { background: var(--hepi-danger); border-color: var(--hepi-danger); color: var(--hepi-on-danger); }
.btn.link { border: 0; background: transparent; color: var(--hepi-primary); padding: 4px 6px; min-height: 28px; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }

:focus { outline: none; }
:focus-visible { outline: 2px solid var(--hepi-ring); outline-offset: 2px; }

/* ---------- Focus ring on the page ---------- */
.ring {
  position: fixed; pointer-events: none;
  border: 2px solid var(--hepi-ring);
  border-radius: 8px;
  box-shadow: 0 0 0 4px var(--hepi-primary-soft);
  opacity: 0; transition: opacity 150ms ease-out;
}
.ring.show { opacity: 1; }
.ring .chip {
  position: absolute; left: -2px; bottom: calc(100% + 6px);
  background: var(--hepi-primary); color: var(--hepi-on-primary);
  font-size: 12px; font-weight: 600; padding: 3px 8px; border-radius: 6px;
  white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis;
}
.ring.below .chip { bottom: auto; top: calc(100% + 6px); }

.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

@media (prefers-reduced-motion: reduce) {
  .panel, .panel.open, .ring, .progress > i, .btn, .bubble { transition: none !important; }
  .bubble.working::after, .progress.indeterminate > i { animation: none; }
}
`;
