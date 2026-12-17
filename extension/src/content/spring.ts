// A tiny interruptible spring (critically damped by default).
// Starts from the current on-screen value and velocity, so it can be grabbed mid-motion.

export interface SpringOptions {
  response?: number; // seconds, how quickly it settles (Apple-style "response")
  dampingRatio?: number; // 1 = no bounce
}

export class Spring {
  value: number;
  velocity = 0;
  private target: number;
  private stiffness: number;
  private damping: number;

  constructor(initial: number, opts: SpringOptions = {}) {
    this.value = initial;
    this.target = initial;
    const response = opts.response ?? 0.35;
    const ratio = opts.dampingRatio ?? 1;
    // mass = 1
    this.stiffness = Math.pow((2 * Math.PI) / response, 2);
    this.damping = (4 * Math.PI * ratio) / response;
  }

  setTarget(target: number, velocity?: number) {
    this.target = target;
    if (velocity !== undefined) this.velocity = velocity;
  }

  jump(value: number) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  /** Advance by dt seconds. Returns true while still moving. */
  step(dt: number): boolean {
    // Semi-implicit Euler with small sub-steps for stability.
    const sub = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / sub;
    for (let i = 0; i < sub; i++) {
      const force = -this.stiffness * (this.value - this.target) - this.damping * this.velocity;
      this.velocity += force * h;
      this.value += this.velocity * h;
    }
    const settled = Math.abs(this.value - this.target) < 0.3 && Math.abs(this.velocity) < 5;
    if (settled) {
      this.value = this.target;
      this.velocity = 0;
    }
    return !settled;
  }
}

/** Where a flick would come to rest, like scroll deceleration. */
export function project(position: number, velocity: number, decelerationRate = 0.998): number {
  return position + (velocity / 1000) * decelerationRate / (1 - decelerationRate);
}
