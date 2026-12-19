/**
 * What an extension's tool paints on: a copy of the layer's pixels, read
 * and written a rectangle at a time. The layer itself is untouched until
 * the stroke ends and the editor commits the copy — so a tool that fails
 * half-way leaves the layer exactly as it was.
 *
 * Every rectangle is checked here. A read is cut to the surface; a write
 * must lie inside it and bring exactly the bytes its size calls for. With a
 * pixel selection, a write lands only where the selection lets it: what is
 * outside stays as the layer had it, however often it is written over.
 *
 * Pure: tested as it is.
 */
import { tr } from "../../i18n";
import { ExtensionError, readBytes, readRect } from "./api";

export interface SurfaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SurfacePicture extends SurfaceRect {
  data: Uint8ClampedArray;
}

export class StrokeSurface {
  readonly data: Uint8ClampedArray;
  /** The pixels as the stroke found them: what shows where the selection keeps the tool out. */
  private readonly before: Uint8ClampedArray | null;
  /** What has been written since the last `takeDirty`. */
  private dirty: SurfaceRect | null = null;
  /** Whether anything was written at all. */
  changed = false;

  constructor(
    readonly width: number,
    readonly height: number,
    data: Uint8ClampedArray | null,
    /** The pixel selection on these pixels, 0–255 each; null when nothing is selected. */
    private readonly clip: Uint8ClampedArray | null = null
  ) {
    this.data = data && data.length === width * height * 4 ? new Uint8ClampedArray(data) : new Uint8ClampedArray(width * height * 4);
    this.before = clip && clip.length === width * height ? new Uint8ClampedArray(this.data) : null;
  }

  /** The pixels of a rectangle, cut to the surface. */
  read(raw: unknown): SurfacePicture {
    const rect = readRect(raw, this.width, this.height);
    if (!rect) return { x: 0, y: 0, width: 0, height: 0, data: new Uint8ClampedArray(0) };
    const out = new Uint8ClampedArray(rect.width * rect.height * 4);
    for (let y = 0; y < rect.height; y += 1) {
      const from = ((rect.y + y) * this.width + rect.x) * 4;
      out.set(this.data.subarray(from, from + rect.width * 4), y * rect.width * 4);
    }
    return { ...rect, data: out };
  }

  /** Put a picture back. Throws when it is not a picture, or does not lie inside the surface. */
  write(raw: unknown): void {
    const p = (typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
    const ints = [p?.x, p?.y, p?.width, p?.height].every((v) => typeof v === "number" && Number.isInteger(v));
    const bytes = readBytes(p?.data);
    if (!p || !ints || !bytes) throw new ExtensionError(tr("extensions.surface.notAPicture"));
    const { x, y, width, height } = p as unknown as SurfaceRect;
    if (width <= 0 || height <= 0) return;
    if (x < 0 || y < 0 || x + width > this.width || y + height > this.height || bytes.length !== width * height * 4) {
      throw new ExtensionError(tr("extensions.surface.outsideTheSurface"));
    }
    const clip = this.before ? this.clip : null;
    for (let row = 0; row < height; row += 1) {
      const to = ((y + row) * this.width + x) * 4;
      const from = row * width * 4;
      if (!clip || !this.before) {
        this.data.set(bytes.subarray(from, from + width * 4), to);
        continue;
      }
      for (let col = 0; col < width; col += 1) {
        const m = clip[(y + row) * this.width + x + col];
        const d = to + col * 4;
        const s = from + col * 4;
        if (m === 255) {
          this.data[d] = bytes[s];
          this.data[d + 1] = bytes[s + 1];
          this.data[d + 2] = bytes[s + 2];
          this.data[d + 3] = bytes[s + 3];
        } else {
          // Between what the layer had and what was written, by how far the selection reaches here.
          const k = m / 255;
          for (let c = 0; c < 4; c += 1) this.data[d + c] = this.before[d + c] + (bytes[s + c] - this.before[d + c]) * k;
        }
      }
    }
    this.changed = true;
    const d = this.dirty;
    if (!d) this.dirty = { x, y, width, height };
    else {
      const x0 = Math.min(d.x, x);
      const y0 = Math.min(d.y, y);
      this.dirty = { x: x0, y: y0, width: Math.max(d.x + d.width, x + width) - x0, height: Math.max(d.y + d.height, y + height) - y0 };
    }
  }

  /** The rectangle written since this was last asked, for the canvas to redraw. */
  takeDirty(): SurfaceRect | null {
    const d = this.dirty;
    this.dirty = null;
    return d;
  }
}
