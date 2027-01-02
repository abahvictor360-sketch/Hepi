// A standalone focus ring for embedded frames (the top frame's panel has its own).
import { HEPI_HOST_ID } from "./snapshot";

const CSS = `
:host { all: initial; }
.ring { position: fixed; pointer-events: none; z-index: 2147483647; border: 2px solid #0F766E; border-radius: 8px;
  box-shadow: 0 0 0 4px rgba(15,118,110,.12); opacity: 0; transition: opacity 150ms ease-out; }
.ring.show { opacity: 1; }
.chip { position: absolute; left: -2px; bottom: calc(100% + 6px); background: #0F766E; color: #fff;
  font: 600 12px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 3px 8px; border-radius: 6px;
  white-space: nowrap; max-width: 280px; overflow: hidden; text-overflow: ellipsis; }
.ring.below .chip { bottom: auto; top: calc(100% + 6px); }
@media (prefers-color-scheme: dark) { .ring { border-color: #2DD4BF; } .chip { background: #2DD4BF; color: #0B1220; } }
@media (prefers-reduced-motion: reduce) { .ring { transition: none; } }
`;

export class Ring {
  private ring: HTMLDivElement;
  private chip: HTMLSpanElement;
  private target: HTMLElement | null = null;

  constructor() {
    const host = document.createElement("div");
    host.id = HEPI_HOST_ID;
    const shadow = host.attachShadow({ mode: __HEPI_TEST__ ? "open" : "closed" });
    shadow.innerHTML = `<style>${CSS}</style><div class="ring" aria-hidden="true"><span class="chip"></span></div>`;
    this.ring = shadow.querySelector(".ring")!;
    this.chip = shadow.querySelector(".chip")!;
    (document.body ?? document.documentElement).appendChild(host);
    addEventListener("scroll", () => this.place(), { passive: true, capture: true });
    addEventListener("resize", () => this.place());
  }

  highlight(el: HTMLElement | null, label: string) {
    this.target = el;
    this.chip.textContent = label;
    this.ring.classList.toggle("show", Boolean(el && label));
    this.place();
  }

  private place() {
    const el = this.target;
    if (!el || !el.isConnected) return void this.ring.classList.remove("show");
    const r = el.getBoundingClientRect();
    Object.assign(this.ring.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
    this.ring.classList.toggle("below", r.top < 40);
  }
}
