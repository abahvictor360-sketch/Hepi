// One section at a time, with Back and Next, instead of one long page.
// First-time users get a guided setup (the "tour"): welcome → AI → profile → documents → rules → control → done.

export const TOUR = ["welcome", "start", "profile", "documents", "rules", "control", "done"];

/** The button that saves each section, pressed for the person when they press Next. */
const SAVE_BUTTON: Record<string, string> = {
  start: "saveKey",
  profile: "profileForm",
  rules: "saveRules",
  speech: "saveSpeech",
  control: "saveControl",
};

export interface StepsOptions {
  /** Called when the guided setup is finished or skipped. */
  onTourEnd: () => Promise<void>;
}

const $ = (id: string) => document.getElementById(id)!;

export class Steps {
  private tour = false;
  private current = "";
  private visited = new Set<string>();

  constructor(private opts: StepsOptions) {
    for (const s of this.all()) {
      const h = s.querySelector("h2");
      h?.setAttribute("tabindex", "-1");
      s.append(this.footer(s.id));
    }
    // Links to other sections (the side menu, "Fill in My profile"…) switch sections instead of scrolling.
    document.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
      if (!a || a.classList.contains("skip")) return;
      const id = a.hash.slice(1);
      if (!document.getElementById(id)?.matches("main section")) return;
      e.preventDefault();
      this.show(id, true);
    });
    window.addEventListener("hashchange", () => {
      const id = location.hash.slice(1);
      if (id && id !== this.current && this.order().includes(id)) this.show(id, true);
    });
    $("skipTour").addEventListener("click", () => void this.endTour());
    $("startTour").addEventListener("click", () => this.startTour());
  }

  private all(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>("main > section"));
  }

  /** The sections in the current mode, in order. */
  order(): string[] {
    return this.tour ? TOUR : this.all().filter((s) => !s.classList.contains("tour-only")).map((s) => s.id);
  }

  private label(id: string): string {
    if (id === "done") return "Finish";
    const a = document.querySelector<HTMLAnchorElement>(`nav a[href="#${id}"]`);
    return a?.textContent?.trim() ?? document.getElementById(`${id}-h`)?.textContent?.trim() ?? id;
  }

  private footer(id: string): HTMLElement {
    const f = document.createElement("div");
    f.className = "step-foot";
    f.dataset.for = id;
    return f;
  }

  private renderFooter(id: string) {
    const f = document.querySelector<HTMLElement>(`.step-foot[data-for="${id}"]`)!;
    const order = this.order();
    const i = order.indexOf(id);
    const prev = order[i - 1];
    const next = order[i + 1];
    const saves = Boolean(SAVE_BUTTON[id]);
    f.innerHTML = "";
    if (prev) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn";
      b.dataset.step = "back";
      b.innerHTML = `<span aria-hidden="true">←</span> ${this.tour ? "Back" : this.label(prev)}`;
      if (!this.tour) b.setAttribute("aria-label", `Back to ${this.label(prev)}`);
      b.onclick = () => this.show(prev, true);
      f.append(b);
    }
    const spacer = document.createElement("span");
    spacer.className = "step-count";
    spacer.textContent = this.tour ? "" : `${i + 1} of ${order.length}`;
    f.append(spacer);
    if (this.tour && id !== "welcome" && id !== "done") {
      const skip = document.createElement("button");
      skip.type = "button";
      skip.className = "btn link";
      skip.textContent = "Skip this step";
      skip.onclick = () => this.show(next, true);
      f.append(skip);
    }
    if (next || (this.tour && id === "done")) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn primary";
      b.dataset.step = "next";
      const text =
        id === "welcome" ? "Let's start" : id === "done" ? "Finish" : this.tour ? (saves ? "Save and continue" : "Continue") : saves ? `Save, then ${this.label(next)}` : this.label(next);
      b.innerHTML = `${text} ${id === "done" ? "" : '<span aria-hidden="true">→</span>'}`;
      b.onclick = async () => {
        if (id === "done") return void this.endTour();
        if (saves) await this.save(id);
        this.show(next, true);
      };
      f.append(b);
    }
  }

  private async save(id: string) {
    const target = document.getElementById(SAVE_BUTTON[id]);
    if (target instanceof HTMLFormElement) target.requestSubmit();
    else (target as HTMLButtonElement | null)?.click();
    await new Promise((r) => setTimeout(r, 150)); // let the save finish writing
    this.toast("Saved");
  }

  toast(text: string) {
    const t = $("toast");
    t.textContent = text;
    t.classList.add("show");
    clearTimeout((t as HTMLElement & { timer?: number }).timer);
    (t as HTMLElement & { timer?: number }).timer = window.setTimeout(() => t.classList.remove("show"), 1800);
  }

  show(id: string, focus = false) {
    const order = this.order();
    if (!order.includes(id)) id = order[0];
    if (this.current) this.visited.add(this.current);
    const forward = order.indexOf(id) >= order.indexOf(this.current);
    this.current = id;
    for (const s of this.all()) {
      const on = s.id === id;
      s.hidden = !on;
      if (on) s.dataset.enter = forward ? "next" : "back";
    }
    this.renderFooter(id);
    document.querySelectorAll<HTMLAnchorElement>("nav a").forEach((a) => {
      const sid = a.hash.slice(1);
      if (sid === id) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    if (this.tour) {
      const i = order.indexOf(id) + 1;
      $("tourStep").textContent = `Step ${i} of ${order.length}`;
      $("tourBar").style.width = `${(i / order.length) * 100}%`;
      $("tourProgress").querySelector('[role="progressbar"]')!.setAttribute("aria-valuenow", String(i));
    }
    if (location.hash.slice(1) !== id) history.replaceState(null, "", `#${id}`);
    window.scrollTo({ top: 0 });
    if (focus) document.getElementById(id)?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }

  startTour() {
    this.tour = true;
    document.body.classList.add("touring");
    document.querySelector("h1")!.textContent = "Set up Hepi";
    $("tourProgress").hidden = false;
    this.show("welcome", true);
  }

  async endTour() {
    this.tour = false;
    document.body.classList.remove("touring");
    document.querySelector("h1")!.textContent = "Hepi settings";
    $("tourProgress").hidden = true;
    await this.opts.onTourEnd();
    this.show("start", true);
    this.toast("Setup finished. You can change anything here.");
  }

  /** Normal settings: open the section named in the address, or the first one. */
  open() {
    this.show(location.hash.slice(1) || "start");
  }
}
