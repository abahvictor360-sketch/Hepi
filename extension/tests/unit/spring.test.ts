import { describe, expect, it } from "vitest";
import { Spring, project } from "../../src/content/spring";

describe("spring", () => {
  it("settles on the target without overshoot when critically damped", () => {
    const s = new Spring(0, { response: 0.3, dampingRatio: 1 });
    s.setTarget(100);
    let max = 0;
    for (let i = 0; i < 200 && s.step(1 / 60); i++) max = Math.max(max, s.value);
    expect(s.value).toBe(100);
    expect(max).toBeLessThanOrEqual(100.5);
  });

  it("can be retargeted mid-flight from its current value (interruptible)", () => {
    const s = new Spring(0);
    s.setTarget(100);
    for (let i = 0; i < 5; i++) s.step(1 / 60);
    const mid = s.value;
    expect(mid).toBeGreaterThan(0);
    s.setTarget(0);
    s.step(1 / 60);
    // No jump: the next value stays close to where it was.
    expect(Math.abs(s.value - mid)).toBeLessThan(20);
  });

  it("projects a flick forward in the direction of travel", () => {
    expect(project(100, 1000)).toBeGreaterThan(500);
    expect(project(100, -1000)).toBeLessThan(-300);
    expect(project(100, 0)).toBe(100);
  });
});
