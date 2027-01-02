import { LinuxInput, type Primary } from "./linux";
import type { InputDriver } from "./types";
import { WindowsInput } from "./windows";

class Unsupported implements InputDriver {
  constructor(private reason: string) {}
  async check() {
    return this.reason;
  }
  private no(): never {
    throw new Error(this.reason);
  }
  move = async () => this.no();
  click = async () => this.no();
  down = async () => this.no();
  up = async () => this.no();
  scroll = async () => this.no();
  type = async () => this.no();
  key = async () => this.no();
  keyDown = async () => this.no();
  keyUp = async () => this.no();
  cursor = async (): Promise<[number, number]> => this.no();
  close() {}
}

export function makeInput(platform = process.platform, primary?: Primary): InputDriver {
  if (platform === "win32") return new WindowsInput();
  if (platform === "linux") return new LinuxInput(primary);
  if (platform === "darwin") return new Unsupported("Using the mouse and keyboard on macOS is coming soon. For now Hepi can look at your screen, explain it and guide you.");
  return new Unsupported(`Hepi can't control the mouse and keyboard on ${platform} yet.`);
}

export type { InputDriver } from "./types";
export { parseMods } from "./types";
