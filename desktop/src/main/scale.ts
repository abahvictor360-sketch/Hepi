// Screenshot sizing. Kept free of Electron so it can be unit-tested.

/** Largest screenshot Hepi sends. Smaller is faster and cheaper; this is the recommended desktop size. */
export const MAX_LONG_EDGE = 1366;
export const MAX_PIXELS = 1366 * 800;

export function fitSize(width: number, height: number, maxLong = MAX_LONG_EDGE, maxPixels = MAX_PIXELS): { width: number; height: number } {
  const scale = Math.min(1, maxLong / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A point in screenshot pixels → fractions of the screen (0..1), clamped. */
export function toFraction(x: number, y: number, shotW: number, shotH: number): [number, number] {
  const c = (v: number) => Math.min(1, Math.max(0, v));
  return [c(x / Math.max(1, shotW - 1)), c(y / Math.max(1, shotH - 1))];
}

/** Check a [x, y] coordinate from the AI. */
export function readCoordinate(v: unknown, shotW: number, shotH: number): [number, number] | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [x, y] = v.map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0 || y < 0 || x > shotW || y > shotH) return null;
  return [x, y];
}
