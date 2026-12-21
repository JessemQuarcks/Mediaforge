import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SkyReplacementDialog from "./SkyReplacementDialog";
import type { LabelDesign, RasterElement } from "../types";
import type { Rgba } from "../lib/panorama/features";
import type { SkyReplacement } from "../lib/sky/place";
import { maskPixelSize } from "../lib/masks";
import { renderSky } from "../lib/sky/library";
import { NO_BORDER } from "../lib/defaults";
import { inflateSync } from "node:zlib";

/**
 * The Sky Replacement dialog: a photo layer in, its sky found, a sky chosen
 * and fitted, a replacement out. jsdom can't draw a layer or decode a
 * picture, so those pixels are handed over; finding the sky, fitting,
 * matching and making the mask are the real thing.
 */

vi.setConfig({ testTimeout: 60_000 });

const noise = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

/** Blue sky down to 60 % over textured grass. */
const outdoor = (w: number, h: number, sky = true): Rgba => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const t = y / h / 0.6;
      const n = noise(x, y) * 70;
      data.set(sky && t < 1 ? [70 + 120 * t, 120 + 100 * t, 215 + 30 * t, 255] : [60 + n, 110 + n, 40 + n * 0.4, 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
};

const pixels = { photo: outdoor(480, 300) };
vi.mock("../lib/sky/load", () => ({
  loadPhotoFrame: vi.fn(async () => pixels.photo),
  loadPicture: vi.fn(async () => renderSky("sunset", 320, 200, 4)),
}));

const photo: RasterElement = { id: "photo", type: "raster", name: "Field", x: 10, y: 5, width: 80, height: 50, rotation: 0, visible: true, src: "data:image/png;base64,iVBORw0KGgo=", pxWidth: 480, pxHeight: 300 };
const design: LabelDesign = { id: "d1", name: "Label", width: 100, height: 60, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, elements: [photo] };

const open = (opts: { ai?: Parameters<typeof SkyReplacementDialog>[0]["ai"]; layer?: RasterElement } = {}) => {
  const onApply = vi.fn<(r: SkyReplacement) => void>();
  const onClose = vi.fn();
  const utils = render(<SkyReplacementDialog design={design} photo={opts.layer ?? photo} ai={opts.ai ?? null} onApply={onApply} onClose={onClose} />);
  return { onApply, onClose, ...utils };
};

/** A PNG data URL's first channel, decoded: enough to read a grey mask. */
const decodePng = (url: string) => {
  const bytes = Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[bytes[25]];
  const idat: Uint8Array[] = [];
  for (let at = 8; at < bytes.length; ) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...bytes.slice(at + 4, at + 8));
    if (type === "IDAT") idat.push(bytes.slice(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i += 1) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= channels ? out[y * stride + i - channels] : 0;
      const b = y > 0 ? out[(y - 1) * stride + i] : 0;
      const c = i >= channels && y > 0 ? out[(y - 1) * stride + i - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      out[y * stride + i] = (x + [0, a, b, (a + b) >> 1, paeth][filter]) & 255;
    }
  }
  return { width, height, grey: Uint8Array.from({ length: width * height }, (_, i) => out[i * channels]) };
};

const replace = () => screen.getByRole("button", { name: "Replace sky" });
const found = () => screen.findByText(/Sky found by the built-in finder/);

describe("Sky Replacement", () => {
  it("finds the sky without the AI server and replaces it with a built-in sky", async () => {
    const { onApply } = open();
    await found();
    expect(replace()).toBeEnabled();
    const skies = screen.getByRole("radiogroup", { name: "Built-in skies" });
    await userEvent.click(within(skies).getByRole("radio", { name: "Sunset" }));
    expect(within(skies).getByRole("radio", { name: "Sunset" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(replace());
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    const r = onApply.mock.calls[0][0];
    expect(r.photoId).toBe("photo");
    // A layer mask at the size the photo's masks are kept at.
    expect(r.mask).toMatchObject(maskPixelSize({ x: 10, y: 5, width: 80, height: 50 }));
    expect(r.mask.src).toMatch(/^data:image\/png/);
    expect(r.sky.name).toBe("Sky – Sunset");
    expect(r.sky.src).toMatch(/^data:image\//);
    // Fitted: the sky covers the photo's width and reaches above its top.
    expect(r.sky.frame.x).toBeLessThanOrEqual(1e-6);
    expect(r.sky.frame.x + r.sky.frame.width).toBeGreaterThanOrEqual(80 - 1e-6);
    expect(r.sky.frame.y).toBeLessThanOrEqual(1e-6);
    // A sunset for a blue sky: the foreground goes warmer.
    const [red, , blue] = [1, 3, 5].map((k) => parseInt(r.match.color.slice(k, k + 2), 16));
    expect(r.match.density).toBeGreaterThan(0);
    expect(red).toBeGreaterThan(blue);
    expect(r.names).toEqual({ colour: "Foreground colour", lighting: "Foreground lighting" });
  });

  it("darkens the foreground under a night sky", async () => {
    const { onApply } = open();
    await found();
    await userEvent.click(screen.getByRole("radio", { name: "Starry night" }));
    await userEvent.click(replace());
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0].match.exposure).toBeLessThan(-0.3);
  });

  it("makes a mask that hides the sky and keeps the land", async () => {
    const { onApply } = open();
    await found();
    await userEvent.click(replace());
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    const { src, pxWidth, pxHeight } = onApply.mock.calls[0][0].mask;
    const mask = decodePng(src);
    expect([mask.width, mask.height]).toEqual([pxWidth, pxHeight]);
    const at = (fx: number, fy: number) => mask.grey[Math.floor(fy * mask.height) * mask.width + Math.floor(fx * mask.width)];
    // Black (the new sky shows) up top, white (the photo shows) on the land, the edge near 60 %.
    for (const fx of [0.1, 0.5, 0.9]) {
      expect(at(fx, 0.1)).toBeLessThan(20);
      expect(at(fx, 0.45)).toBeLessThan(40);
      expect(at(fx, 0.75)).toBeGreaterThan(235);
      expect(at(fx, 0.95)).toBeGreaterThan(235);
    }
  });

  it("follows the settings: Lighting at 0 changes nothing, and the sky can be flipped and moved", async () => {
    const { onApply } = open();
    await found();
    fireEvent.change(screen.getByRole("slider", { name: /Match lighting/ }), { target: { value: "0" } });
    fireEvent.change(screen.getByRole("slider", { name: /Horizon/ }), { target: { value: "-10" } });
    await userEvent.click(screen.getByRole("switch", { name: "Flip the sky" }));
    await userEvent.click(replace());
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    const r = onApply.mock.calls[0][0];
    expect(r.match).toEqual({ color: "#ffffff", density: 0, exposure: 0 });
    expect(r.sky.flip).toBe(true);
  });

  it("uses a picture of the user's own", async () => {
    const { onApply } = open();
    await found();
    await userEvent.upload(screen.getByLabelText("Sky picture"), new File([new Uint8Array([137, 80, 78, 71])], "alps-sunset.png", { type: "image/png" }));
    const mine = await screen.findByRole("radio", { name: "alps-sunset" });
    expect(mine).toHaveAttribute("aria-checked", "true");
    await userEvent.click(replace());
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    const r = onApply.mock.calls[0][0];
    expect(r.sky.name).toBe("Sky – alps-sunset");
    // The picture itself, not a copy.
    expect(r.sky.src).toMatch(/^data:image\/png;base64,/);
  });

  it("refuses a file that isn't a picture", async () => {
    open();
    await found();
    await userEvent.upload(screen.getByLabelText("Sky picture"), new File(["x"], "notes.txt", { type: "text/plain" }), { applyAccept: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a picture file");
  });

  it("asks the AI server first, and says when the built-in finder had to stand in", async () => {
    const run = vi.fn(async () => {
      throw new Error("server error");
    });
    open({ ai: { can: (c) => c === "segment_text", run: run as never, cancel: vi.fn() } });
    expect(await screen.findByText(/The AI server couldn’t find the sky, so the built-in finder did/)).toBeInTheDocument();
    expect(run).toHaveBeenCalledWith("segment_text", expect.objectContaining({ prompt: "sky", image: expect.stringMatching(/^data:image\/png/) }), expect.any(String));
    expect(replace()).toBeEnabled();
  });

  it("stops the AI server's job when closed while it looks", async () => {
    const cancel = vi.fn();
    const { unmount } = open({ ai: { can: () => true, run: (() => new Promise(() => undefined)) as never, cancel } });
    await waitFor(() => expect(screen.getByText("Finding the sky…")).toBeInTheDocument());
    unmount();
    expect(cancel).toHaveBeenCalled();
  });

  it("says when there is no sky, and still lets the sky go behind to be painted in by hand", async () => {
    pixels.photo = outdoor(480, 300, false);
    try {
      const { onApply } = open();
      expect(await screen.findByText(/No sky found in this photo/)).toBeInTheDocument();
      expect(replace()).toBeEnabled();
      await userEvent.click(replace());
      await waitFor(() => expect(onApply).toHaveBeenCalled());
    } finally {
      pixels.photo = outdoor(480, 300);
    }
  });

  it("offers to keep the photo's own mask only when it has one", async () => {
    open();
    await found();
    expect(screen.queryByRole("switch", { name: "Keep the layer’s own mask too" })).toBeNull();
  });
});
