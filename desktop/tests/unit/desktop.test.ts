import { describe, expect, it } from "vitest";
import { DesktopTask } from "../../src/main/agent";
import { runComputerAction, type ShotLike } from "../../src/main/computer";
import { parseGuide } from "../../src/main/guide";
import { xKey } from "../../src/main/input/linux";
import type { InputDriver } from "../../src/main/input/types";
import { parseMods } from "../../src/main/input/types";
import { comboToVk, vkFor } from "../../src/main/input/windows";
import { checkComputerAction, describeAction, isRiskyKey, looksLikeCardNumber } from "../../src/main/safety";
import { fitSize, readCoordinate, toFraction } from "../../src/main/scale";
import type { TaskView } from "../../src/shared/types";
import { EMPTY_PROFILE } from "../../src/shared/types";

describe("safety", () => {
  const ctx = (mode: "watch" | "confirm" | "auto", extra = {}) => ({ mode, approvedAll: false, ...extra });
  it("only looks in Watch mode", () => {
    expect(checkComputerAction("screenshot", {}, ctx("watch")).decision).toBe("allow");
    expect(checkComputerAction("zoom", { region: [0, 0, 10, 10] }, ctx("watch")).decision).toBe("allow");
    expect(checkComputerAction("left_click", {}, ctx("watch")).decision).toBe("block");
    expect(checkComputerAction("type", { text: "hi" }, ctx("watch")).decision).toBe("block");
  });
  it("asks before every click and keypress in Confirm mode, unless approved for the task", () => {
    expect(checkComputerAction("left_click", {}, ctx("confirm")).decision).toBe("confirm");
    expect(checkComputerAction("type", { text: "hi" }, ctx("confirm")).decision).toBe("confirm");
    expect(checkComputerAction("key", { text: "Return" }, ctx("confirm")).decision).toBe("confirm");
    expect(checkComputerAction("scroll", { scroll_direction: "down" }, ctx("confirm")).decision).toBe("allow");
    expect(checkComputerAction("left_click", {}, ctx("confirm", { approvedAll: true })).decision).toBe("allow");
  });
  it("still asks about risky keys in Auto, and even after Approve all", () => {
    expect(checkComputerAction("key", { text: "ctrl+s" }, ctx("auto")).decision).toBe("allow");
    for (const k of ["alt+F4", "ctrl+w", "Delete", "shift+Delete", "ctrl+alt+Delete", "super+l", "cmd+q"]) {
      expect(isRiskyKey(k), k).toBe(true);
      expect(checkComputerAction("key", { text: k }, ctx("auto", { approvedAll: true })).decision, k).toBe("confirm");
    }
    expect(isRiskyKey("ctrl+c")).toBe(false);
  });
  it("never types card numbers", () => {
    expect(looksLikeCardNumber("4111 1111 1111 1111")).toBe(true);
    expect(looksLikeCardNumber("4111-1111-1111-1112")).toBe(false); // fails Luhn
    expect(looksLikeCardNumber("+234 801 234 5678")).toBe(false);
    expect(checkComputerAction("type", { text: "4111111111111111" }, ctx("auto")).decision).toBe("block");
  });
  it("refuses to act on Hepi's own window", () => {
    const own = { x0: 0.7, y0: 0.2, x1: 1, y1: 1 };
    expect(checkComputerAction("left_click", {}, ctx("auto", { point: [0.8, 0.5], ownWindow: own })).decision).toBe("block");
    expect(checkComputerAction("left_click", {}, ctx("auto", { point: [0.3, 0.5], ownWindow: own })).decision).toBe("allow");
  });
  it("describes actions in plain words", () => {
    expect(describeAction("left_click", { text: "shift" })).toBe("Click here holding shift");
    expect(describeAction("type", { text: "Ada" })).toBe("Type “Ada”");
    expect(describeAction("key", { text: "ctrl+s", repeat: 2 })).toBe("Press ctrl+s ×2");
  });
});

describe("screen scaling", () => {
  it("fits screenshots to the size limit", () => {
    expect(fitSize(1280, 800)).toEqual({ width: 1280, height: 800 });
    expect(fitSize(2560, 1600)).toEqual({ width: 1322, height: 826 });
    expect(fitSize(3840, 2160).width).toBeLessThanOrEqual(1366);
  });
  it("maps coordinates to fractions and rejects bad ones", () => {
    expect(toFraction(0, 0, 1280, 800)).toEqual([0, 0]);
    expect(toFraction(1279, 799, 1280, 800)).toEqual([1, 1]);
    expect(readCoordinate([10, 20], 100, 100)).toEqual([10, 20]);
    expect(readCoordinate([10, 200], 100, 100)).toBeNull();
    expect(readCoordinate("10,20", 100, 100)).toBeNull();
  });
});

describe("key names", () => {
  it("maps keys for Windows", () => {
    expect(comboToVk("ctrl+s")).toEqual([[0x11, false], [0x53, false]]);
    expect(comboToVk("Return")).toEqual([[0x0d, false]]);
    expect(comboToVk("alt+Tab")).toEqual([[0x12, false], [0x09, false]]);
    expect(vkFor("F5")).toEqual([0x74, false]);
    expect(vkFor("Left")).toEqual([0x25, true]);
    expect(() => comboToVk("ctrl+nonsense")).toThrow(/Unknown key/);
  });
  it("normalises keys for xdotool and parses modifiers", () => {
    expect(xKey("cmd+enter")).toBe("super+Return");
    expect(xKey("ctrl+s")).toBe("ctrl+s");
    expect(parseMods("ctrl+shift")).toEqual(["ctrl", "shift"]);
    expect(parseMods("")).toEqual([]);
  });
});

/** A fake mouse and keyboard that records what happened. */
function fakeInput(log: string[]): InputDriver {
  const rec = (name: string) => async (...a: unknown[]) => void log.push(`${name}(${a.map((x) => JSON.stringify(x)).join(",")})`);
  return {
    check: async () => null,
    move: rec("move"),
    click: rec("click"),
    down: rec("down"),
    up: rec("up"),
    scroll: rec("scroll"),
    type: rec("type"),
    key: rec("key"),
    keyDown: rec("keyDown"),
    keyUp: rec("keyUp"),
    cursor: async () => [0.5, 0.25] as [number, number],
    close() {},
  };
}

const SHOT: ShotLike = { data: "AAAA", width: 1001, height: 501 };
const deps = (log: string[]) => ({
  input: fakeInput(log),
  capture: async () => SHOT,
  zoom: async () => ({ data: "ZZZZ", width: 400, height: 200 }),
  lastShot: () => SHOT,
  sleep: async () => {},
});

describe("computer actions", () => {
  it("clicks where asked, with modifiers", async () => {
    const log: string[] = [];
    await runComputerAction("double_click", { coordinate: [500, 250], text: "ctrl" }, deps(log));
    expect(log).toEqual(["move(0.5,0.5)", 'click("left",2,["ctrl"])']);
  });
  it("drags in steps and always releases", async () => {
    const log: string[] = [];
    await runComputerAction("left_click_drag", { start_coordinate: [0, 0], coordinate: [1000, 500] }, deps(log));
    expect(log[0]).toBe("move(0,0)");
    expect(log[1]).toBe("down()");
    expect(log.at(-2)).toBe("move(1,1)");
    expect(log.at(-1)).toBe("up()");
  });
  it("reports the cursor in screenshot pixels and returns images for looks", async () => {
    expect(await runComputerAction("cursor_position", {}, deps([]))).toEqual({ text: "X=500, Y=125" });
    expect(await runComputerAction("zoom", { region: [0, 0, 100, 100] }, deps([]))).toMatchObject({ image: { data: "ZZZZ" } });
  });
  it("rejects bad input clearly", async () => {
    await expect(runComputerAction("left_click", { coordinate: [5000, 10] }, deps([]))).rejects.toThrow(/outside the 1001x501 screenshot/);
    await expect(runComputerAction("scroll", { scroll_direction: "sideways" }, deps([]))).rejects.toThrow(/scroll_direction/);
    await expect(runComputerAction("teleport", {}, deps([]))).rejects.toThrow(/doesn't support/);
  });
  it("releases a held key", async () => {
    const log: string[] = [];
    await runComputerAction("hold_key", { text: "shift", duration: 999 }, deps(log));
    expect(log).toEqual(['keyDown("shift")', 'keyUp("shift")']);
  });
});

describe("guide", () => {
  it("parses suggestions and keeps at most three", () => {
    const g = parseGuide(JSON.stringify({ summary: "S", prediction: "P", suggestions: [1, 2, 3, 4].map((i) => ({ text: `t${i}`, goal: i === 1 ? "Do x" : "" })) }));
    expect(g.suggestions).toHaveLength(3);
    expect(g.suggestions[0].goal).toBe("Do x");
    expect(g.suggestions[1].goal).toBeUndefined();
    expect(parseGuide("oops").summary).toBe("oops");
  });
});

describe("agent loop", () => {
  type Resp = { content: unknown[]; stop_reason: string };
  function scripted(replies: Resp[], seen: unknown[][]) {
    return {
      beta: {
        messages: {
          create: async (body: { messages: unknown[] }) => {
            seen.push(structuredClone(body.messages));
            const r = replies.shift()!;
            return { ...r, usage: { input_tokens: 10, output_tokens: 10 } };
          },
        },
      },
    };
  }
  const tu = (id: string, name: string, input: object, toolset = true) => ({ type: "tool_use", id, name, input, ...(toolset ? { toolset_name: "computer" } : {}) });

  const recorded: { company: string; role: string; url: string }[] = [];
  function run(replies: Resp[], mode: "watch" | "confirm" | "auto", onNeed?: (t: DesktopTask<ShotLike>, v: TaskView) => void) {
    const seen: unknown[][] = [];
    const log: string[] = [];
    let task!: DesktopTask<ShotLike>;
    task = new DesktopTask<ShotLike>("Do it", {
      settings: () => ({ apiKey: "k", model: "claude-opus-5-5", mode, guideIntervalSec: 30, apiBaseUrl: "", browserSetupDismissed: false, taskBudgetUsd: 1 }),
      profile: () => EMPTY_PROFILE,
      savedAnswers: () => [],
      saveAnswer: () => {},
      recordApplication: (a) => {
        recorded.push(a);
        return a.company || a.role ? `${a.role} at ${a.company}` : null;
      },
      log: () => {},
      client: () => scripted(replies, seen) as never,
      computer: deps(log),
      ownWindow: () => undefined,
      mode: () => mode,
      shotUrl: () => "data:",
      onChange: (v) => {
        if (v.need) queueMicrotask(() => onNeed?.(task, v));
      },
    });
    return { done: task.run().then(() => task.view), seen, log };
  }

  it("adds a sent application to the tracker", async () => {
    const { done } = run(
      [
        { content: [tu("a", "record_application", { company: "Acme", role: "Developer", url: "" }, false)], stop_reason: "tool_use" },
        { content: [tu("b", "finish", { summary: "Sent." }, false)], stop_reason: "tool_use" },
      ],
      "auto",
    );
    const v = await done;
    expect(recorded.at(-1)).toMatchObject({ company: "Acme", role: "Developer" });
    expect(v.steps.some((s) => s.title === "Added to your applications")).toBe(true);
  });

  it("gives up on a step repeated over and over", async () => {
    const same = { content: [tu("a", "key", { text: "Tab" })], stop_reason: "tool_use" } as Resp;
    const { done } = run(Array.from({ length: 12 }, () => same), "auto");
    const v = await done;
    expect(v.status).toBe("done");
    expect(v.summary).toMatch(/stuck/);
  });

  it("keeps the panel out of mouse moves and drags", () => {
    const own = { x0: 0.8, y0: 0.8, x1: 1, y1: 1 };
    expect(checkComputerAction("mouse_move", {}, { mode: "auto", approvedAll: false, point: [0.9, 0.9], ownWindow: own }).decision).toBe("block");
    expect(checkComputerAction("mouse_move", {}, { mode: "watch", approvedAll: false, point: [0.1, 0.1] }).decision).toBe("block");
    expect(checkComputerAction("mouse_move", {}, { mode: "confirm", approvedAll: false, point: [0.1, 0.1] }).decision).toBe("allow");
    expect(checkComputerAction("left_click_drag", {}, { mode: "auto", approvedAll: false, point: [0.1, 0.1], end: [0.9, 0.9], ownWindow: own }).decision).toBe("block");
  });

  it("stops a batch at the first failure and marks the rest as not executed", async () => {
    const { done, seen, log } = run(
      [
        { content: [tu("a", "left_click", { coordinate: [10, 10] }), tu("b", "type", { text: "x" })], stop_reason: "tool_use" },
        { content: [tu("c", "finish", { summary: "Stopped." }, false)], stop_reason: "tool_use" },
      ],
      "watch",
    );
    const view = await done;
    expect(view.status).toBe("done");
    expect(log).toEqual([]); // nothing touched in Watch mode
    const results = (seen[1].at(-1) as { content: { tool_use_id: string; is_error?: boolean; toolset_name?: string; content: string }[] }).content;
    expect(results.map((r) => r.tool_use_id)).toEqual(["a", "b"]);
    expect(results.every((r) => r.is_error && r.toolset_name === "computer")).toBe(true);
    expect(results[1].content).toBe("Not executed: an earlier computer action in this turn failed.");
  });

  it("acts after approval, adds a fresh screenshot, and keeps history unchanged", async () => {
    const { done, seen, log } = run(
      [
        { content: [{ type: "thinking", thinking: "Clicking OK.", signature: "s" }, tu("a", "left_click", { coordinate: [500, 250] })], stop_reason: "tool_use" },
        { content: [tu("b", "finish", { summary: "All done." }, false)], stop_reason: "tool_use" },
      ],
      "confirm",
      (t, v) => t.reply({ id: v.need!.id, approved: true }),
    );
    const view = await done;
    expect(view.summary).toBe("All done.");
    expect(view.chat.map((c) => c.text)).toContain("Clicking OK.");
    expect(log).toEqual(["move(0.5,0.5)", 'click("left",1,[])']);
    const second = seen[1];
    expect(second[1]).toEqual({ role: "assistant", content: [{ type: "thinking", thinking: "Clicking OK.", signature: "s" }, tu("a", "left_click", { coordinate: [500, 250] })] });
    const res = (second[2] as { content: { toolset_name: string; content: { type: string }[] }[] }).content[0];
    expect(res.toolset_name).toBe("computer");
    expect(res.content.map((b) => b.type)).toEqual(["text", "image"]);
  });

  it("tells the AI when the user declines", async () => {
    const { done, seen, log } = run(
      [
        { content: [tu("a", "left_click", { coordinate: [1, 1] })], stop_reason: "tool_use" },
        { content: [tu("b", "finish", { summary: "OK, I stopped." }, false)], stop_reason: "tool_use" },
      ],
      "confirm",
      (t, v) => t.reply({ id: v.need!.id, approved: false }),
    );
    await done;
    expect(log).toEqual([]);
    const r = (seen[1].at(-1) as { content: { is_error: boolean; content: string }[] }).content[0];
    expect(r.is_error).toBe(true);
    expect(r.content).toMatch(/declined/);
  });
});
