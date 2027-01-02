// Windows input through the SendInput API, driven by one long-lived PowerShell process.
// PowerShell compiles a tiny C# helper at start, so nothing needs installing.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import type { Button, InputDriver, ScrollDir } from "./types";

const CSHARP = String.raw`
using System;
using System.Runtime.InteropServices;
public static class HepiInput {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  static void Send(INPUT i) {
    if (SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))) != 1) throw new Exception("SendInput was blocked (is an admin window in front?)");
  }
  public static void Move(int nx, int ny) {
    INPUT i = new INPUT(); i.type = 0; i.U.mi.dx = nx; i.U.mi.dy = ny; i.U.mi.dwFlags = 0x0001 | 0x8000; Send(i);
  }
  public static void Mouse(uint flags, int data) {
    INPUT i = new INPUT(); i.type = 0; i.U.mi.dwFlags = flags; i.U.mi.mouseData = unchecked((uint)data); Send(i);
  }
  public static void Key(ushort vk, bool up, bool ext) {
    INPUT i = new INPUT(); i.type = 1; i.U.ki.wVk = vk; i.U.ki.dwFlags = (up ? 0x0002u : 0u) | (ext ? 0x0001u : 0u); Send(i);
  }
  public static void Unicode(string s) {
    foreach (char c in s) {
      INPUT d = new INPUT(); d.type = 1; d.U.ki.wScan = c; d.U.ki.dwFlags = 0x0004; Send(d);
      INPUT u = new INPUT(); u.type = 1; u.U.ki.wScan = c; u.U.ki.dwFlags = 0x0004 | 0x0002; Send(u);
      System.Threading.Thread.Sleep(8);
    }
  }
  public static string Cursor() {
    POINT p; GetCursorPos(out p);
    return p.X + " " + p.Y + " " + GetSystemMetrics(0) + " " + GetSystemMetrics(1);
  }
}`;

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${CSHARP}
'@
[HepiInput]::SetProcessDPIAware() | Out-Null
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  try {
    $p = $line.Split(' '); $out = 'ok'
    switch ($p[0]) {
      'move'   { [HepiInput]::Move([int]$p[1], [int]$p[2]) }
      'mouse'  { [HepiInput]::Mouse([uint32]$p[1], [int]$p[2]) }
      'key'    { [HepiInput]::Key([uint16]$p[1], $p[2] -eq '1', $p[3] -eq '1') }
      'text'   { [HepiInput]::Unicode([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[1]))) }
      'cursor' { $out = [HepiInput]::Cursor() }
      'sleep'  { Start-Sleep -Milliseconds ([int]$p[1]) }
    }
    [Console]::Out.WriteLine($out)
  } catch { [Console]::Out.WriteLine('err ' + $_.Exception.Message) }
  [Console]::Out.Flush()
}`;

// Mouse flags for SendInput.
const DOWN = { left: 0x0002, right: 0x0008, middle: 0x0020 } as const;
const UP = { left: 0x0004, right: 0x0010, middle: 0x0040 } as const;
const WHEEL = 0x0800;
const HWHEEL = 0x1000;

/** Virtual-key codes for xdotool-style key names. [code, extended] */
const VK: Record<string, [number, boolean]> = {
  return: [0x0d, false], enter: [0x0d, false], tab: [0x09, false], escape: [0x1b, false], esc: [0x1b, false],
  backspace: [0x08, false], delete: [0x2e, true], del: [0x2e, true], insert: [0x2d, true], home: [0x24, true], end: [0x23, true],
  prior: [0x21, true], page_up: [0x21, true], pageup: [0x21, true], next: [0x22, true], page_down: [0x22, true], pagedown: [0x22, true],
  left: [0x25, true], up: [0x26, true], right: [0x27, true], down: [0x28, true], space: [0x20, false],
  ctrl: [0x11, false], control: [0x11, false], control_l: [0x11, false], shift: [0x10, false], shift_l: [0x10, false],
  alt: [0x12, false], alt_l: [0x12, false], super: [0x5b, true], super_l: [0x5b, true], win: [0x5b, true], cmd: [0x5b, true], meta: [0x5b, true],
  caps_lock: [0x14, false], print: [0x2c, true], menu: [0x5d, true],
  minus: [0xbd, false], equal: [0xbb, false], comma: [0xbc, false], period: [0xbe, false], slash: [0xbf, false],
  semicolon: [0xba, false], apostrophe: [0xde, false], bracketleft: [0xdb, false], bracketright: [0xdd, false],
  backslash: [0xdc, false], grave: [0xc0, false],
};

export function vkFor(name: string): [number, boolean] | null {
  const l = name.toLowerCase();
  if (VK[l]) return VK[l];
  if (/^[a-z]$/.test(l)) return [l.toUpperCase().charCodeAt(0), false];
  if (/^[0-9]$/.test(l)) return [l.charCodeAt(0), false];
  const f = /^f([1-9]|1[0-9]|2[0-4])$/.exec(l);
  if (f) return [0x6f + Number(f[1]), false];
  const punct: Record<string, string> = { "-": "minus", "=": "equal", ",": "comma", ".": "period", "/": "slash", ";": "semicolon", "'": "apostrophe", "[": "bracketleft", "]": "bracketright", "\\": "backslash", "`": "grave" };
  return punct[l] ? VK[punct[l]] : null;
}

/** "ctrl+shift+s" → key codes in press order. Throws on an unknown key. */
export function comboToVk(combo: string): [number, boolean][] {
  return combo.split("+").map((k) => {
    const v = vkFor(k.trim());
    if (!v) throw new Error(`Unknown key "${k}".`);
    return v;
  });
}

export class WindowsInput implements InputDriver {
  private ps: ChildProcessWithoutNullStreams | null = null;
  private buf = "";
  private waiting: ((line: string) => void)[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private failed: string | null = null;

  private start(): Promise<void> {
    if (this.ps) return Promise.resolve();
    const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
    const ps = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true });
    this.ps = ps;
    ps.stdout.setEncoding("utf8");
    ps.stdout.on("data", (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        this.waiting.shift()?.(line);
      }
    });
    ps.on("exit", () => {
      this.ps = null;
      for (const w of this.waiting.splice(0)) w("err The input helper stopped.");
    });
    ps.on("error", (e) => {
      // PowerShell couldn't start: forget it so the next command tries again with a clear error.
      if (this.ps === ps) this.ps = null;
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
        this.ps!.stdin.write(line + "\n");
      });
    });
    this.chain = next.catch(() => {});
    return next;
  }

  async check() {
    try {
      await this.cmd("cursor");
      return null;
    } catch (e) {
      return `Hepi couldn't start its Windows input helper (${this.failed ?? (e as Error).message}). PowerShell may be blocked on this computer.`;
    }
  }

  async move(fx: number, fy: number) {
    const n = (f: number) => Math.round(Math.min(1, Math.max(0, f)) * 65535);
    await this.cmd(`move ${n(fx)} ${n(fy)}`);
  }

  private async mods(mods: string[], up: boolean) {
    const list = up ? [...mods].reverse() : mods;
    for (const m of list) {
      const v = vkFor(m);
      if (v) await this.cmd(`key ${v[0]} ${up ? 1 : 0} ${v[1] ? 1 : 0}`);
    }
  }

  async click(button: Button, count: number, mods: string[]) {
    await this.mods(mods, false);
    try {
      for (let i = 0; i < count; i++) {
        await this.cmd(`mouse ${DOWN[button]} 0`);
        await this.cmd(`mouse ${UP[button]} 0`);
        if (i < count - 1) await this.cmd("sleep 60");
      }
    } finally {
      await this.mods(mods, true);
    }
  }

  async down() {
    await this.cmd(`mouse ${DOWN.left} 0`);
  }

  async up() {
    await this.cmd(`mouse ${UP.left} 0`);
  }

  async scroll(dir: ScrollDir, amount: number, mods: string[]) {
    const clicks = Math.max(1, Math.min(amount, 50));
    const flag = dir === "up" || dir === "down" ? WHEEL : HWHEEL;
    const sign = dir === "up" || dir === "right" ? 1 : -1;
    await this.mods(mods, false);
    try {
      for (let i = 0; i < clicks; i++) await this.cmd(`mouse ${flag} ${sign * 120}`);
    } finally {
      await this.mods(mods, true);
    }
  }

  async type(text: string) {
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) await this.cmd(`text ${Buffer.from(lines[i], "utf8").toString("base64")}`);
      if (i < lines.length - 1) await this.key("Return", 1);
    }
  }

  async key(combo: string, repeat: number) {
    const keys = comboToVk(combo);
    for (let r = 0; r < Math.max(1, Math.min(repeat, 100)); r++) {
      for (const [vk, ext] of keys) await this.cmd(`key ${vk} 0 ${ext ? 1 : 0}`);
      for (const [vk, ext] of [...keys].reverse()) await this.cmd(`key ${vk} 1 ${ext ? 1 : 0}`);
    }
  }

  async keyDown(combo: string) {
    for (const [vk, ext] of comboToVk(combo)) await this.cmd(`key ${vk} 0 ${ext ? 1 : 0}`);
  }

  async keyUp(combo: string) {
    for (const [vk, ext] of comboToVk(combo).reverse()) await this.cmd(`key ${vk} 1 ${ext ? 1 : 0}`);
  }

  async cursor(): Promise<[number, number]> {
    const [x, y, w, h] = (await this.cmd("cursor")).split(" ").map(Number);
    return [x / Math.max(1, w - 1), y / Math.max(1, h - 1)];
  }

  close() {
    this.ps?.kill();
    this.ps = null;
  }
}
