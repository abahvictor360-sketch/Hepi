import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { MacInput, comboToMac, flagsFor } from "../../src/main/input/mac";
import { platformNote } from "../../src/main/ai";

/** A stand-in for osascript: records each command and answers like the real helper. */
function fakeOsascript(answers: Record<string, string> = {}) {
  const sent: string[] = [];
  const spawn = ((_cmd: string, args: string[]) => {
    expect(args.slice(0, 2)).toEqual(["-l", "JavaScript"]);
    const proc = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; kill: () => void };
    proc.stdin = new PassThrough();
    proc.stdout = new PassThrough();
    proc.kill = () => {};
    proc.stdin.on("data", (d: Buffer) => {
      for (const line of d.toString().split("\n").filter(Boolean)) {
        sent.push(line);
        const name = line.split(" ")[0];
        proc.stdout.write(`${answers[name] ?? "ok"}\n`);
      }
    });
    setTimeout(() => proc.stdout.write("ready\n"), 0);
    return proc;
  }) as never;
  return { sent, spawn };
}

describe("macOS mouse and keyboard", () => {
  it("maps shortcuts to Mac key codes and modifier flags", () => {
    expect(comboToMac("cmd+shift+s")).toEqual([55, 56, 1]);
    expect(flagsFor(comboToMac("cmd+shift+s"))).toBe(0x100000 | 0x20000);
    expect(() => comboToMac("cmd+nope")).toThrow(/Unknown key/);
  });

  it("moves in screen points and clicks with a real double-click count", async () => {
    const { sent, spawn } = fakeOsascript({ size: "1440 900", cursor: "720 450" });
    const input = new MacInput(spawn);
    await input.move(0.5, 1);
    await input.click("left", 2, ["cmd"]);
    expect(sent).toEqual(["size", "move 720 899", "down left 1 1048576", "up left 1 1048576", "down left 2 1048576", "up left 2 1048576"]);
    expect(await input.cursor()).toEqual([720 / 1439, 450 / 899]);
  });

  it("types text and presses keys with flags held", async () => {
    const { sent, spawn } = fakeOsascript();
    const input = new MacInput(spawn);
    await input.type("hi\nthere");
    await input.key("cmd+a", 1);
    expect(sent[0]).toBe(`text ${Buffer.from("hi").toString("base64")}`);
    expect(sent).toContain("key 36 1 0"); // Return between the lines
    expect(sent.slice(-4)).toEqual(["key 55 1 1048576", "key 0 1 1048576", "key 0 0 1048576", "key 55 0 0"]);
  });

  it("explains how to allow it when macOS hasn't yet", async () => {
    const { spawn } = fakeOsascript({ trusted: "0" });
    expect(await new MacInput(spawn).check()).toMatch(/Privacy & Security > Accessibility/);
    const ok = fakeOsascript({ trusted: "1" });
    expect(await new MacInput(ok.spawn).check()).toBeNull();
  });

  it("tells the AI which shortcuts fit the computer", () => {
    expect(platformNote("darwin")).toMatch(/cmd\+c/);
    expect(platformNote("win32")).toMatch(/ctrl\+c/);
  });
});
