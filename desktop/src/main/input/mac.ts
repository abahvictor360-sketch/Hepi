// macOS input through CoreGraphics events (text is pasted, then the clipboard restored), driven by one long-lived JavaScript for Automation
// (osascript) process, so nothing needs installing. macOS only lets it work once the person allows
// Hepi under System Settings > Privacy & Security > Accessibility; check() says so plainly.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import type { Button, InputDriver, ScrollDir } from "./types";

// Runs inside osascript. Reads one command per line, answers "ok", a value, or "err <message>".
export const JXA = String.raw`
ObjC.import('Foundation'); ObjC.import('CoreGraphics'); ObjC.import('ApplicationServices'); ObjC.import('AppKit');
var stdin = $.NSFileHandle.fileHandleWithStandardInput;
var stdout = $.NSFileHandle.fileHandleWithStandardOutput;
function out(s) { stdout.writeData($(s + "\n").dataUsingEncoding($.NSUTF8StringEncoding)); }
var pressed = false;
var TAP = 0; // kCGHIDEventTap
function post(e) { $.CGEventPost(TAP, e); $.CFRelease(e); }
function here() { var e = $.CGEventCreate(null); var l = $.CGEventGetLocation(e); $.CFRelease(e); return l; }
// Text goes in by pasting: it works for every character and keyboard layout. The clipboard is put back after.
function paste(text) {
  var pb = $.NSPasteboard.generalPasteboard;
  var old = pb.stringForType($.NSPasteboardTypeString);
  pb.clearContents;
  pb.setStringForType($(text), $.NSPasteboardTypeString);
  var flags = 0x100000;
  var d = $.CGEventCreateKeyboardEvent(null, 9, true); $.CGEventSetFlags(d, flags); post(d);
  var u = $.CGEventCreateKeyboardEvent(null, 9, false); $.CGEventSetFlags(u, flags); post(u);
  delay(0.25);
  pb.clearContents;
  if (old && !old.isNil()) pb.setStringForType(old, $.NSPasteboardTypeString);
}
var DOWN = { left: 1, right: 3, middle: 25 }, UP = { left: 2, right: 4, middle: 26 }, BTN = { left: 0, right: 1, middle: 2 };
function mouse(type, button, count, flags) {
  var at = here();
  var e = $.CGEventCreateMouseEvent(null, type, { x: at.x, y: at.y }, BTN[button]);
  $.CGEventSetIntegerValueField(e, 1, count); // click state: 2 = double click
  if (flags) $.CGEventSetFlags(e, flags);
  post(e);
}
function handle(line) {
  var p = line.split(' ');
  switch (p[0]) {
    case 'trusted': return $.AXIsProcessTrusted() ? '1' : '0';
    case 'size': { var b = $.CGDisplayBounds($.CGMainDisplayID()); return b.size.width + ' ' + b.size.height; }
    case 'cursor': { var l = here(); return l.x + ' ' + l.y; }
    case 'move': {
      var e = $.CGEventCreateMouseEvent(null, pressed ? 6 : 5, { x: Number(p[1]), y: Number(p[2]) }, 0);
      post(e); return 'ok';
    }
    case 'down': if (p[1] === 'left') pressed = true; mouse(DOWN[p[1]], p[1], Number(p[2]), Number(p[3])); return 'ok';
    case 'up': mouse(UP[p[1]], p[1], Number(p[2]), Number(p[3])); if (p[1] === 'left') pressed = false; return 'ok';
    case 'scroll': {
      var e = $.CGEventCreateScrollWheelEvent2(null, 1, 2, Number(p[1]), Number(p[2]), 0);
      if (Number(p[3])) $.CGEventSetFlags(e, Number(p[3]));
      post(e); return 'ok';
    }
    case 'key': {
      var e = $.CGEventCreateKeyboardEvent(null, Number(p[1]), p[2] === '1');
      $.CGEventSetFlags(e, Number(p[3]));
      post(e); return 'ok';
    }
    case 'text': {
      var data = $.NSData.alloc.initWithBase64EncodedStringOptions(p[1], 0);
      var text = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
      paste(text);
      return 'ok';
    }
    case 'sleep': delay(Number(p[1]) / 1000); return 'ok';
  }
  return 'err Unknown command';
}
out('ready');
var buf = '';
while (true) {
  var data = stdin.availableData;
  if (data.length == 0) break;
  buf += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
  var i;
  while ((i = buf.indexOf("\n")) >= 0) {
    var line = buf.slice(0, i); buf = buf.slice(i + 1);
    try { out(handle(line)); } catch (err) { out('err ' + (err && err.message ? err.message : err)); }
  }
}
`;

/** Mac virtual key codes (ANSI layout) for xdotool-style key names. */
const KEYS: Record<string, number> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, equal: 24, "9": 25, "7": 26, minus: 27, "8": 28, "0": 29,
  bracketright: 30, o: 31, u: 32, bracketleft: 33, i: 34, p: 35, return: 36, enter: 36, l: 37, j: 38, apostrophe: 39, k: 40,
  semicolon: 41, backslash: 42, comma: 43, slash: 44, n: 45, m: 46, period: 47, tab: 48, space: 49, grave: 50,
  backspace: 51, escape: 53, esc: 53, super: 55, cmd: 55, command: 55, meta: 55, win: 55, super_l: 55, shift: 56, shift_l: 56,
  caps_lock: 57, alt: 58, option: 58, alt_l: 58, ctrl: 59, control: 59, control_l: 59,
  delete: 117, del: 117, home: 115, end: 119, prior: 116, page_up: 116, pageup: 116, next: 121, page_down: 121, pagedown: 121,
  left: 123, right: 124, down: 125, up: 126,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
};
const PUNCT: Record<string, string> = { "-": "minus", "=": "equal", ",": "comma", ".": "period", "/": "slash", ";": "semicolon", "'": "apostrophe", "[": "bracketleft", "]": "bracketright", "\\": "backslash", "`": "grave" };

/** Modifier flags CoreGraphics expects on events while a modifier is held. */
const FLAG: Record<number, number> = { 55: 0x100000, 56: 0x20000, 58: 0x80000, 59: 0x40000 };

export function macKey(name: string): number | null {
  const l = name.trim().toLowerCase();
  if (l in KEYS) return KEYS[l];
  if (PUNCT[l]) return KEYS[PUNCT[l]];
  return null;
}

/** "cmd+shift+s" → key codes in press order. Throws on an unknown key. */
export function comboToMac(combo: string): number[] {
  return combo.split("+").map((k) => {
    const v = macKey(k);
    if (v === null) throw new Error(`Unknown key "${k}".`);
    return v;
  });
}

export const flagsFor = (codes: number[]) => codes.reduce((f, c) => f | (FLAG[c] ?? 0), 0);

export class MacInput implements InputDriver {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buf = "";
  private waiting: ((line: string) => void)[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private failed: string | null = null;
  private size: [number, number] | null = null;
  /** Modifiers held down with keyDown (for hold_key), applied to every event until released. */
  private held: number[] = [];

  constructor(private spawnFn: typeof spawn = spawn) {}

  private start(): Promise<void> {
    if (this.proc) return Promise.resolve();
    const proc = this.spawnFn("/usr/bin/osascript", ["-l", "JavaScript", "-e", JXA]) as ChildProcessWithoutNullStreams;
    this.proc = proc;
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        this.waiting.shift()?.(line);
      }
    });
    proc.on("exit", () => {
      this.proc = null;
      for (const w of this.waiting.splice(0)) w("err The input helper stopped.");
    });
    proc.on("error", (e) => {
      if (this.proc === proc) this.proc = null;
      this.failed = e.message;
      for (const w of this.waiting.splice(0)) w(`err ${e.message}`);
    });
    return new Promise((resolve, reject) => {
      this.waiting.push((line) => (line === "ready" ? resolve() : reject(new Error(line))));
    });
  }

  /** Send one command and wait for its answer. Commands run strictly one at a time. */
  private cmd(line: string): Promise<string> {
    const next = this.chain.then(async () => {
      await this.start();
      return new Promise<string>((resolve, reject) => {
        this.waiting.push((out) => (out.startsWith("err") ? reject(new Error(out.slice(4))) : resolve(out)));
        this.proc!.stdin.write(line + "\n");
      });
    });
    this.chain = next.catch(() => {});
    return next;
  }

  private async screen(): Promise<[number, number]> {
    if (!this.size) {
      const [w, h] = (await this.cmd("size")).split(" ").map(Number);
      this.size = [w || 1440, h || 900];
    }
    return this.size;
  }

  private flags(mods: string[] = []) {
    return flagsFor([...this.held, ...mods.map((m) => macKey(m)).filter((c): c is number => c !== null)]);
  }

  async check() {
    try {
      if ((await this.cmd("trusted")) !== "1") {
        return "To move the mouse and type, macOS needs your OK: open System Settings > Privacy & Security > Accessibility, turn on Hepi, then restart Hepi.";
      }
      return null;
    } catch (e) {
      return `Hepi couldn't start its macOS input helper (${this.failed ?? (e as Error).message}).`;
    }
  }

  async move(fx: number, fy: number) {
    const [w, h] = await this.screen();
    const c = (f: number) => Math.min(1, Math.max(0, f));
    await this.cmd(`move ${Math.round(c(fx) * (w - 1))} ${Math.round(c(fy) * (h - 1))}`);
  }

  async click(button: Button, count: number, mods: string[]) {
    const f = this.flags(mods);
    // macOS counts clicks itself only from the click-state field: 1, then 2 for a double click…
    for (let i = 1; i <= Math.max(1, Math.min(count, 3)); i++) {
      await this.cmd(`down ${button} ${i} ${f}`);
      await this.cmd(`up ${button} ${i} ${f}`);
    }
  }

  async down() {
    await this.cmd(`down left 1 ${this.flags()}`);
  }

  async up() {
    await this.cmd(`up left 1 ${this.flags()}`);
  }

  async scroll(dir: ScrollDir, amount: number, mods: string[]) {
    const lines = Math.max(1, Math.min(amount, 50)) * 3;
    const dy = dir === "up" ? lines : dir === "down" ? -lines : 0;
    const dx = dir === "left" ? lines : dir === "right" ? -lines : 0;
    await this.cmd(`scroll ${dy} ${dx} ${this.flags(mods)}`);
  }

  async type(text: string) {
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) await this.cmd(`text ${Buffer.from(lines[i], "utf8").toString("base64")}`);
      if (i < lines.length - 1) await this.key("Return", 1);
    }
  }

  async key(combo: string, repeat: number) {
    const codes = comboToMac(combo);
    const f = flagsFor([...this.held, ...codes]);
    for (let r = 0; r < Math.max(1, Math.min(repeat, 100)); r++) {
      for (const c of codes) await this.cmd(`key ${c} 1 ${f}`);
      for (const c of [...codes].reverse()) await this.cmd(`key ${c} 0 ${FLAG[c] ? f & ~FLAG[c] : f}`);
    }
  }

  async keyDown(combo: string) {
    const codes = comboToMac(combo);
    this.held.push(...codes.filter((c) => FLAG[c]));
    const f = flagsFor(this.held);
    for (const c of codes) await this.cmd(`key ${c} 1 ${f}`);
  }

  async keyUp(combo: string) {
    const codes = comboToMac(combo).reverse();
    this.held = this.held.filter((c) => !codes.includes(c));
    const f = flagsFor(this.held);
    for (const c of codes) await this.cmd(`key ${c} 0 ${f}`);
  }

  async cursor(): Promise<[number, number]> {
    const [w, h] = await this.screen();
    const [x, y] = (await this.cmd("cursor")).split(" ").map(Number);
    return [x / Math.max(1, w - 1), y / Math.max(1, h - 1)];
  }

  close() {
    this.proc?.kill();
    this.proc = null;
  }
}
