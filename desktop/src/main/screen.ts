// Screenshots of the primary display, sized to what the AI accepts.
import { desktopCapturer, type NativeImage, screen } from "electron";
import { fitSize } from "./scale";

export interface Shot {
  data: string; // base64 JPEG
  width: number;
  height: number;
  at: number;
}

async function grab(width: number, height: number): Promise<NativeImage> {
  const display = screen.getPrimaryDisplay();
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width, height } });
  const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (!src || src.thumbnail.isEmpty()) {
    throw new Error("Hepi couldn't take a screenshot. On macOS, allow Screen Recording for Hepi in System Settings → Privacy & Security.");
  }
  return src.thumbnail;
}

function physicalSize() {
  const d = screen.getPrimaryDisplay();
  return { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
}

export async function capture(): Promise<Shot> {
  const phys = physicalSize();
  const want = fitSize(phys.width, phys.height);
  const img = await grab(want.width, want.height);
  const size = img.getSize();
  return { data: img.toJPEG(80).toString("base64"), width: size.width, height: size.height, at: Date.now() };
}

/** A close-up of part of the screen. region is in the pixel space of `shot`. */
export async function zoom(region: [number, number, number, number], shot: Shot): Promise<Shot> {
  // Keep the region on the screenshot, whatever numbers came in.
  const clampX = (v: number) => Math.min(Math.max(v, 0), shot.width);
  const clampY = (v: number) => Math.min(Math.max(v, 0), shot.height);
  const [x0, y0, x1, y1] = [clampX(region[0]), clampY(region[1]), clampX(region[2]), clampY(region[3])];
  const phys = physicalSize();
  const full = await grab(phys.width, phys.height);
  const fs = full.getSize();
  const sx = fs.width / shot.width;
  const sy = fs.height / shot.height;
  const rect = {
    x: Math.max(0, Math.round(Math.min(x0, x1) * sx)),
    y: Math.max(0, Math.round(Math.min(y0, y1) * sy)),
    width: Math.max(8, Math.round(Math.abs(x1 - x0) * sx)),
    height: Math.max(8, Math.round(Math.abs(y1 - y0) * sy)),
  };
  rect.x = Math.min(rect.x, fs.width - 8);
  rect.y = Math.min(rect.y, fs.height - 8);
  rect.width = Math.min(rect.width, fs.width - rect.x);
  rect.height = Math.min(rect.height, fs.height - rect.y);
  let crop = full.crop(rect);
  const fit = fitSize(rect.width, rect.height);
  if (fit.width < rect.width) crop = crop.resize({ width: fit.width, height: fit.height, quality: "best" });
  const size = crop.getSize();
  return { data: crop.toJPEG(85).toString("base64"), width: size.width, height: size.height, at: Date.now() };
}

/** A tiny greyscale fingerprint of the screen, to notice when it changes. */
export async function fingerprint(): Promise<Uint8Array> {
  const img = await grab(48, 27);
  const bmp = img.resize({ width: 48, height: 27 }).toBitmap(); // BGRA
  const out = new Uint8Array(bmp.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = (bmp[i * 4] + bmp[i * 4 + 1] + bmp[i * 4 + 2]) / 3;
  return out;
}

/** 0..1: how different two fingerprints are. */
export function difference(a: Uint8Array | null, b: Uint8Array): number {
  if (!a || a.length !== b.length) return 1;
  let changed = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 12) changed++;
  return changed / a.length;
}
