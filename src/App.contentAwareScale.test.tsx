import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { WORKSPACE_KEY } from "./lib/workspace";
import { PX_PER_MM } from "./lib/units";
import type { AppState, LabelDesign, LabelElement, RasterElement } from "./types";

/**
 * Edit ▸ Content-Aware Scale: a pixel layer scaled by taking seams out of
 * (or putting them into) its background, previewed live as the handles
 * move, and applied as one undo step.
 */

vi.setConfig({ testTimeout: 30_000 });

const hoisted = vi.hoisted(() => ({ encoded: [] as { width: number; height: number; data: Uint8ClampedArray }[] }));

// Every picture written is kept, to look at.
vi.mock("./lib/selection/pixels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/selection/pixels")>();
  return {
    ...actual,
    encodeRgbaPng: (img: { width: number; height: number; data: Uint8ClampedArray }) => {
      hoisted.encoded.push({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
      return actual.encodeRgbaPng(img);
    },
    // Alpha channels read as white over their left 30 % (there are no pictures to decode under test).
    decodeToGray: async (_src: string, width: number, height: number) => {
      const out = new Uint8ClampedArray(width * height);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width * 0.3; x += 1) out[y * width + x] = 255;
      return out;
    },
  };
});

/**
 * There is no canvas under test: a layer reads as a nearly flat grey
 * background with a textured red subject over the middle fifth of its
 * width (and the middle three-fifths of its height).
 */
vi.mock("./lib/selection/compose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/selection/compose")>();
  return {
    ...actual,
    layerPixels: async (el: LabelElement, _design: LabelDesign, pxPerMm: number) => {
      const w = Math.max(1, Math.round(el.width * pxPerMm));
      const h = Math.max(1, Math.round(el.height * pxPerMm));
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const subject = x >= w * 0.4 && x < w * 0.6 && y >= h * 0.2 && y < h * 0.8;
          const shade = ((x >> 1) + (y >> 1)) % 2 ? [230, 20, 30] : [190, 45, 55];
          const grey = 200 + ((x * 7 + y * 13) % 3) - 1;
          data.set(subject ? [...shade, 255] : [grey, grey, grey + 10, 255], (y * w + x) * 4);
        }
      }
      return { width: w, height: h, data };
    },
  };
});

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const photo: RasterElement = {
  id: "p",
  name: "Photo",
  type: "raster",
  x: 10,
  y: 10,
  width: 60,
  height: 30,
  rotation: 0,
  visible: true,
  src: PNG,
  pxWidth: 60,
  pxHeight: 30,
};

const start = async (elements: LabelElement[] = [photo], extra: Partial<LabelDesign> = {}) => {
  hoisted.encoded.length = 0;
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements,
    ...extra,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  // 100 %: 1 mm is exactly PX_PER_MM screen pixels.
  await userEvent.keyboard("{Control>}1{/Control}");
};

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;
const savedEl = (name = "Photo") => saved().designs[0].elements.find((e) => e.name === name) as RasterElement;
const savedWs = () => JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}");
const hit = (name: string) => screen.getByRole("button", { name: `Select ${name}` });
const mm = (v: number) => v * PX_PER_MM;
/** Click a layer on the canvas (its hit area lets clicks through where it is clear, so this goes straight to it). */
const pick = (name: string) => {
  const el = hit(name);
  fireEvent.pointerDown(el, { button: 0, clientX: mm(20), clientY: mm(20) });
  fireEvent.pointerUp(window, { clientX: mm(20), clientY: mm(20) });
};
const canvasImg = () => document.querySelector('[data-label-surface] img[alt="Photo"]') as HTMLImageElement | null;
const options = () => screen.getByRole("toolbar", { name: /tool options$/ });
const field = (name: string) => within(options()).getByRole("spinbutton", { name }) as HTMLInputElement;

/** Type a value into an options-bar field, and leave the field (so Enter and Esc go to the scale again). */
const typeInto = async (name: string, value: string) => {
  const input = field(name);
  await userEvent.clear(input);
  await userEvent.type(input, `${value}{Enter}`);
  input.blur();
};

const isRed = (d: Uint8ClampedArray, p: number) => d[p * 4] > 170 && d[p * 4 + 1] < 70;
/** The red pixels in each row of a picture. */
const redPerRow = (img: { width: number; height: number; data: Uint8ClampedArray }) =>
  Array.from({ length: img.height }, (_, y) => {
    let n = 0;
    for (let x = 0; x < img.width; x += 1) if (isRed(img.data, y * img.width + x)) n += 1;
    return n;
  });

/** The last picture of this size written. */
const lastEncoded = (width: number, height: number) => [...hoisted.encoded].reverse().find((e) => e.width === width && e.height === height);

const begin = async () => {
  pick("Photo");
  await userEvent.keyboard("{Control>}{Alt>}{Shift>}c{/Shift}{/Alt}{/Control}");
  await waitFor(() => expect(within(options()).getByText("Content-Aware Scale")).toBeInTheDocument());
};

afterEach(() => vi.restoreAllMocks());

describe("starting Content-Aware Scale", () => {
  it("opens from the Edit menu on a pixel layer, with its own options and a live preview", async () => {
    await start();
    pick("Photo");
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Content-Aware Scale( |$)/ }));
    expect(field("Amount")).toHaveValue("100");
    expect(screen.getByRole("combobox", { name: "Protect" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "Protect skin tones" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("group", { name: "Free transform" })).toHaveAttribute("data-transform-mode", "scale");
    // The first preview takes the layer's place on the canvas.
    await waitFor(() => expect(canvasImg()?.getAttribute("src")).toMatch(/^data:image\/png/));
    expect(canvasImg()?.getAttribute("src")).not.toBe(PNG);
  });

  it("explains what it can't scale", async () => {
    await start([
      photo,
      { id: "t", name: "Title", type: "text", x: 5, y: 5, width: 30, height: 8, rotation: 0, visible: true, text: "Hi", typography: { fontFamily: "Arial", fontSize: 12, fontWeight: 400, italic: false, color: "#000000", align: "left", lineHeight: 1.2, letterSpacing: 0 } } as unknown as LabelElement,
    ]);
    pick("Title");
    await userEvent.keyboard("{Control>}{Alt>}{Shift>}c{/Shift}{/Alt}{/Control}");
    expect(await screen.findByText(/rasterize “Title” first/)).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton", { name: "Amount" })).toBeNull();
  });

  it("works on one layer at a time", async () => {
    await start([photo, { ...photo, id: "q", name: "Other", y: 42, height: 6 }]);
    pick("Photo");
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.keyboard("{Control>}{Alt>}{Shift>}c{/Shift}{/Alt}{/Control}");
    expect(await screen.findByText("Content-Aware Scale works on one layer at a time.")).toBeInTheDocument();
  });
});

describe("scaling", () => {
  it("narrows through the background and keeps the subject whole, as one undo step", async () => {
    await start();
    await begin();
    await typeInto("W", "60");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(savedEl().pxWidth).toBe(36));
    const el = savedEl();
    expect(el).toMatchObject({ width: 36, height: 30, pxWidth: 36, pxHeight: 30, x: 22, y: 10 });
    expect(el.src).toMatch(/^data:image\/png/);
    // The subject is 12 px wide on every row through it, as it was; only the background gave way.
    const out = lastEncoded(36, 30)!;
    const rows = redPerRow(out);
    expect(rows.slice(6, 24).every((n) => n === 12)).toBe(true);
    expect(rows.slice(0, 6).every((n) => n === 0)).toBe(true);

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(savedEl()).toMatchObject({ width: 60, pxWidth: 60, src: PNG }));
  });

  it("widens through the background too", async () => {
    await start();
    await begin();
    await typeInto("W", "140");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(savedEl().pxWidth).toBe(84));
    expect(redPerRow(lastEncoded(84, 30)!).slice(6, 24).every((n) => n === 12)).toBe(true);
  });

  it("follows a dragged handle with a fresh preview", async () => {
    await start();
    await begin();
    await waitFor(() => expect(canvasImg()?.getAttribute("src")).toMatch(/^data:image\/png/));
    const before = hoisted.encoded.length;
    // The right-hand handle, from the layer's right edge (70 mm) to 46 mm: 36 mm wide.
    const handle = document.querySelector('[data-handle="e"]') as HTMLElement;
    fireEvent.pointerDown(handle, { button: 0, clientX: mm(70), clientY: mm(25) });
    fireEvent.pointerMove(window, { clientX: mm(46), clientY: mm(25) });
    fireEvent.pointerUp(window, { clientX: mm(46), clientY: mm(25) });
    await waitFor(() => expect(hoisted.encoded.slice(before).some((e) => e.width === 36 && e.height === 30)).toBe(true));
    expect(field("W")).toHaveValue("60");
    const frame = hoisted.encoded.slice(before).find((e) => e.width === 36)!;
    expect(redPerRow(frame).slice(6, 24).every((n) => n === 12)).toBe(true);
  });

  it("with Amount at 0 is an ordinary scale, and remembers the Amount", async () => {
    await start();
    await begin();
    await typeInto("Amount", "0");
    await typeInto("W", "50");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(savedEl().pxWidth).toBe(30));
    // Squeezed with everything else: about half its width.
    expect(Math.max(...redPerRow(lastEncoded(30, 30)!))).toBeLessThanOrEqual(7);
    expect(savedWs().contentAwareScale).toMatchObject({ amount: 0 });
  });

  it("cancels with Esc, leaving the layer as it was", async () => {
    await start();
    await begin();
    await typeInto("W", "60");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Amount" })).toBeNull());
    expect(savedEl()).toMatchObject({ width: 60, pxWidth: 60, src: PNG });
    expect(canvasImg()?.getAttribute("src")).toBe(PNG);
  });

  it("keeps other transforms out until it is finished", async () => {
    await start();
    await begin();
    await userEvent.keyboard("{Control>}t{/Control}");
    expect(await screen.findByText(/Finish Content-Aware Scale first/)).toBeInTheDocument();
    expect(field("Amount")).toBeInTheDocument();
    // Its right-click menu offers only what fits.
    fireEvent.contextMenu(document.querySelector('[data-handle="e"]') as HTMLElement, { clientX: mm(70), clientY: mm(25) });
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitemcheckbox", { name: "Warp" })).toBeNull();
  });
});

describe("protection", () => {
  it("offers nothing to protect until there is a selection or an alpha channel", async () => {
    await start();
    await begin();
    const protect = screen.getByRole("combobox", { name: "Protect" });
    expect(within(protect).getAllByRole("option").map((o) => o.textContent)).toEqual(["None"]);
  });

  it("lists the design's alpha channels, and keeps seams out of the one picked", async () => {
    // White over the label's left 30 mm: the layer's first 20 px, plain background left of the subject.
    await start([photo], { channels: [{ id: "a1", name: "Keep left", src: PNG, pxWidth: 100, pxHeight: 50 }] });
    await begin();
    const protect = screen.getByRole("combobox", { name: "Protect" });
    expect(within(protect).getAllByRole("option").map((o) => o.textContent)).toEqual(["None", "Keep left"]);
    await userEvent.selectOptions(protect, "Keep left");
    expect(protect).toHaveValue("a1");
    await typeInto("W", "60");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(savedEl().pxWidth).toBe(36));
    const out = lastEncoded(36, 30)!;
    // The 20 protected columns all survive, so the subject still starts 20 or more px in (unprotected, seams take from both sides).
    const row = 15;
    let first = -1;
    for (let x = 0; x < out.width && first < 0; x += 1) if (isRed(out.data, row * out.width + x)) first = x;
    expect(first).toBeGreaterThanOrEqual(20);
    expect(redPerRow(out)[row]).toBe(12);
  });

  it("without protection, takes from the background on both sides", async () => {
    await start();
    await begin();
    await typeInto("W", "60");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(savedEl().pxWidth).toBe(36));
    const out = lastEncoded(36, 30)!;
    let first = -1;
    for (let x = 0; x < out.width && first < 0; x += 1) if (isRed(out.data, 15 * out.width + x)) first = x;
    expect(first).toBeLessThan(20);
  });

  it("remembers skin-tone protection for next time", async () => {
    await start();
    await begin();
    await userEvent.click(screen.getByRole("button", { name: "Protect skin tones" }));
    expect(screen.getByRole("button", { name: "Protect skin tones" })).toHaveAttribute("aria-pressed", "true");
    expect(savedWs().contentAwareScale).toMatchObject({ skin: true });
  });
});
