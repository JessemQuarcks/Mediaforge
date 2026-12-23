import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import { FILL_PATTERNS_KEY } from "./lib/fill/patterns";
import type { CustomPattern } from "./lib/fill/patterns";
import { DEFAULT_PATTERN } from "./lib/gradients";
import type { AppState, LabelDesign } from "./types";

/**
 * Fills end to end: Edit ▸ Fill…, the quick-fill keys, the Paint Bucket,
 * Content-Aware Fill and Define Pattern. jsdom has no 2D canvas, so the
 * label render is a stand-in (vertical stripes) and the pixels each fill
 * writes are caught on their way to PNG.
 */

const hoisted = vi.hoisted(() => ({
  encoded: [] as { width: number; height: number; data: Uint8ClampedArray }[],
  /** What each PNG data URL was made from: jsdom can't decode a picture, so a pattern's tile is handed back from here. */
  pictures: new Map<string, { width: number; height: number; data: Uint8ClampedArray }>(),
}));

vi.mock("./lib/selection/pixels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/selection/pixels")>();
  return {
    ...actual,
    encodeRgbaPng: (img: { width: number; height: number; data: Uint8ClampedArray }) => {
      const copy = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
      hoisted.encoded.push(copy);
      const url = actual.encodeRgbaPng(img);
      hoisted.pictures.set(url, copy);
      return url;
    },
    decodeToRgba: async (src: string, width?: number, height?: number) => {
      const known = hoisted.pictures.get(src);
      if (known && (width === undefined || width === known.width) && (height === undefined || height === known.height)) return { ...known, data: new Uint8ClampedArray(known.data) };
      return actual.decodeToRgba(src, width, height);
    },
  };
});

vi.mock("./lib/selection/compose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/selection/compose")>();
  return {
    ...actual,
    // The label as 4 px black-and-white stripes, whatever is asked for.
    composeRgba: async (design: LabelDesign, opts: { rect?: { width: number; height: number }; pxPerMm: number }) => {
      const r = opts.rect ?? { width: design.width, height: design.height };
      const w = Math.max(1, Math.round(r.width * opts.pxPerMm));
      const h = Math.max(1, Math.round(r.height * opts.pxPerMm));
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i += 1) {
        const v = Math.floor((i % w) / 4) % 2 ? 255 : 0;
        data.set([v, v, v, 255], i * 4);
      }
      return { width: w, height: h, data };
    },
  };
});

vi.setConfig({ testTimeout: 30_000 });

const PX_W = 40;
const PX_H = 20;

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedEl = (name: string) => saved()?.designs[0].elements.find((e) => e.name === name) as { src?: string } | undefined;
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const ants = () => document.querySelector('[data-testid="marching-ants"]');
const toolButton = (label: string) => screen.getByRole("button", { name: `${label} tool` });
/** The last pixels written to the "Paint" layer (40 × 20 px). */
const lastFill = () => [...hoisted.encoded].reverse().find((img) => img.width === PX_W && img.height === PX_H);
const pixel = (x: number, y: number) => {
  const img = lastFill()!;
  return Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
};

const seed = () => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 20,
    height: 10,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [
      { id: "paint", type: "raster", name: "Paint", x: 0, y: 0, width: 20, height: 10, rotation: 0, visible: true, src: "", pxWidth: PX_W, pxHeight: PX_H },
    ],
  };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

const at = (mm: number) => mm * PX_PER_MM;

const drag = (from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(viewport(), { button: 0, clientX: at(from[0]), clientY: at(from[1]) });
  fireEvent.pointerMove(window, { clientX: at((from[0] + to[0]) / 2), clientY: at((from[1] + to[1]) / 2) });
  fireEvent.pointerMove(window, { clientX: at(to[0]), clientY: at(to[1]) });
  fireEvent.pointerUp(window, { clientX: at(to[0]), clientY: at(to[1]) });
};

const openMenu = async (...path: (string | RegExp)[]) => {
  for (const name of path) await userEvent.click(await screen.findByRole("menuitem", { name }));
};

const setup = async () => {
  hoisted.encoded.length = 0;
  seed();
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
  const layers = screen.getByRole("list", { name: "Layers" });
  await userEvent.click(within(layers).getByRole("button", { name: "Paint" }));
};

/** The Paint Bucket shares G with the Gradient tool, which the slot shows first: Shift+G steps to the bucket. */
const pickBucket = async () => {
  await userEvent.keyboard("{Shift>}g{/Shift}");
  expect(toolButton("Paint bucket")).toHaveAttribute("aria-pressed", "true");
};

/** Select the left half of the label with the rectangular marquee. */
const selectLeftHalf = async () => {
  await userEvent.keyboard("m");
  drag([0, 0], [10, 10]);
  await waitFor(() => expect(ants()).not.toBeNull());
};

const dialog = () => screen.getByRole("dialog");

describe("Edit ▸ Fill…", () => {
  it("lists every kind of contents and fills the selection with black", async () => {
    await setup();
    await selectLeftHalf();
    await openMenu("Edit", /^Fill…/);
    const contents = within(dialog()).getByLabelText("Contents") as HTMLSelectElement;
    expect(Array.from(contents.options).map((o) => o.textContent)).toEqual([
      "Foreground colour",
      "Background colour",
      "Colour…",
      "Content-Aware",
      "Pattern",
      "Black",
      "50% Grey",
      "White",
    ]);
    expect(within(dialog()).getByText(/Fills the selection on “Paint”/)).toBeInTheDocument();
    await userEvent.selectOptions(contents, "black");
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(savedEl("Paint")?.src).toMatch(/^data:image\/png/));
    expect(pixel(5, 5)).toEqual([0, 0, 0, 255]);
    expect(pixel(35, 5)[3]).toBe(0);
  });

  it("opens with Shift+F5 and Shift+Backspace, and fills a chosen colour at an opacity", async () => {
    await setup();
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    expect(within(dialog()).getByText(/Fills all of “Paint”/)).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    await userEvent.keyboard("{Shift>}{Backspace}{/Shift}");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "color");
    fireEvent.input(within(dialog()).getByLabelText("Fill colour"), { target: { value: "#ff0000" } });
    fireEvent.change(within(dialog()).getByLabelText("Opacity value"), { target: { value: "50" } });
    fireEvent.blur(within(dialog()).getByLabelText("Opacity value"));
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(lastFill()).toBeDefined());
    expect(pixel(30, 10)).toEqual([255, 0, 0, 128]);
  });

  it("remembers its settings: the next fill starts from them", async () => {
    await setup();
    await openMenu("Edit", /^Fill…/);
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "pattern");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Script"), "brick");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Mode"), "multiply");
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(lastFill()).toBeDefined());
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    expect(within(dialog()).getByLabelText("Contents")).toHaveValue("pattern");
    expect(within(dialog()).getByLabelText("Script")).toHaveValue("brick");
    expect(within(dialog()).getByLabelText("Mode")).toHaveValue("multiply");
    expect(within(dialog()).getByAltText("Pattern preview")).toBeInTheDocument();
  });

  it("fills with a pattern: tiles in two colours over the area", async () => {
    await setup();
    await openMenu("Edit", /^Fill…/);
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "pattern");
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Stripes" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(lastFill()).toBeDefined());
    const reds = new Set<number>();
    for (let x = 0; x < PX_W; x += 1) reds.add(pixel(x, 10)[0]);
    // Both the pattern colour and the ground show.
    expect(Math.min(...reds)).toBeLessThan(60);
    expect(Math.max(...reds)).toBe(255);
  });

  it("puts the fill on a new layer when asked", async () => {
    await setup();
    await openMenu("Edit", /^Fill…/);
    await userEvent.click(within(dialog()).getByLabelText("Fill on a new layer"));
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(saved()?.designs[0].elements.length).toBe(2));
    expect(savedEl("Paint")?.src).toBe("");
  });
});

describe("quick fills", () => {
  // (jsdom can't decode a PNG back, so each fill starts from a fresh, empty layer.)
  it("Alt+Backspace fills with the foreground", async () => {
    await setup();
    await userEvent.keyboard("{Alt>}{Backspace}{/Alt}");
    await waitFor(() => expect(lastFill()).toBeDefined());
    expect(pixel(0, 0)).toEqual([0, 0, 0, 255]);
  });

  it("Ctrl+Backspace fills with the background", async () => {
    await setup();
    await userEvent.keyboard("{Control>}{Backspace}{/Control}");
    await waitFor(() => expect(lastFill()).toBeDefined());
    expect(pixel(39, 19)).toEqual([255, 255, 255, 255]);
  });

  it("are in the Edit menu", async () => {
    await setup();
    await openMenu("Edit", /^Fill with foreground colour/);
    await waitFor(() => expect(lastFill()).toBeDefined());
    expect(pixel(10, 10)).toEqual([0, 0, 0, 255]);
  });
});

describe("Paint Bucket", () => {
  it("is behind the Gradient tool on G, fills what it is clicked on, and shares blending with the Fill dialog", async () => {
    await setup();
    await userEvent.keyboard("g");
    expect(toolButton("Gradient")).toHaveAttribute("aria-pressed", "true");
    await pickBucket();
    // Once used, it is the tool G comes back to.
    await userEvent.keyboard("v");
    await userEvent.keyboard("g");
    expect(toolButton("Paint bucket")).toHaveAttribute("aria-pressed", "true");
    // Options bar: the same opacity the Fill dialog uses.
    fireEvent.change(screen.getByLabelText("Opacity"), { target: { value: "40" } });
    fireEvent.blur(screen.getByLabelText("Opacity"));
    await waitFor(() => expect(saved()).not.toBeNull());
    fireEvent.pointerDown(viewport(), { button: 0, clientX: at(5), clientY: at(5) });
    await waitFor(() => expect(lastFill()).toBeDefined());
    // An empty layer is one colour (transparent): it all fills, at 40%.
    expect(pixel(39, 19)).toEqual([0, 0, 0, 102]);
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    expect(within(dialog()).getByLabelText("Opacity value")).toHaveValue("40");
  });

  it("stays inside the selection", async () => {
    await setup();
    await selectLeftHalf();
    await pickBucket();
    fireEvent.pointerDown(viewport(), { button: 0, clientX: at(5), clientY: at(5) });
    await waitFor(() => expect(lastFill()).toBeDefined());
    expect(pixel(5, 5)[3]).toBe(255);
    expect(pixel(35, 5)[3]).toBe(0);
  });

  it("reads every layer with All layers on: a stripe of the label fills alone", async () => {
    await setup();
    await pickBucket();
    await userEvent.click(screen.getByRole("switch", { name: "All layers" }));
    await userEvent.click(screen.getByRole("switch", { name: "Anti-alias" }));
    fireEvent.pointerDown(viewport(), { button: 0, clientX: at(0.1), clientY: at(5) });
    await waitFor(() => expect(lastFill()).toBeDefined());
    // The first stripe (4 render px at selection resolution) fills, the next one doesn't.
    expect(pixel(0, 10)[3]).toBe(255);
    expect(pixel(20, 10)[3]).toBe(0);
  });
});

describe("Content-Aware Fill", () => {
  it("needs a selection", async () => {
    await setup();
    await openMenu("Edit", /^Fill…/);
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "content-aware");
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(/select what to replace/i);
    expect(within(dialog()).getByRole("button", { name: "OK" })).toBeDisabled();
  });

  it("rebuilds the selection from what is around it, with its own options", async () => {
    await setup();
    await userEvent.keyboard("m");
    drag([8, 2], [12, 8]);
    await waitFor(() => expect(ants()).not.toBeNull());
    await openMenu("Edit", "Content-Aware Fill…");
    expect(within(dialog()).getByLabelText("Contents")).toHaveValue("content-aware");
    for (const name of ["Colour adaptation", "Scale", "Mirror", "Sample all layers"]) {
      expect(within(dialog()).getByLabelText(name)).toBeInTheDocument();
    }
    expect(within(dialog()).getByLabelText("Rotation adaptation")).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog()).getByLabelText("Quality"), "fast");
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(lastFill()).toBeDefined(), { timeout: 8000 });
    // Inside the hole: stripes again, black and white, not a grey smear.
    const values = new Set<number>();
    for (let x = 17; x < 23; x += 1) values.add(pixel(x, 10)[0]);
    expect([...values].some((v) => v < 64)).toBe(true);
    expect([...values].some((v) => v > 192)).toBe(true);
    // Outside the selection nothing was painted.
    expect(pixel(2, 10)[3]).toBe(0);
  }, 15000);
});

describe("Define Pattern", () => {
  it("makes a pattern from the selection that the Fill dialog and the bucket offer", async () => {
    localStorage.removeItem(FILL_PATTERNS_KEY);
    await setup();
    await selectLeftHalf();
    await openMenu("Edit", "Define Pattern…");
    const name = within(dialog()).getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Stripy");
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(FILL_PATTERNS_KEY) ?? "[]")).toHaveLength(1));
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "pattern");
    expect(within(dialog()).getByRole("radio", { name: "Defined pattern: Stripy" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    await pickBucket();
    await userEvent.selectOptions(screen.getByLabelText("Fill"), "pattern");
    expect((screen.getByLabelText("Pattern") as HTMLSelectElement).value).toMatch(/^custom:/);
  });
});

const storedPatterns = () => JSON.parse(localStorage.getItem(FILL_PATTERNS_KEY) ?? "[]") as CustomPattern[];
const setAmount = (label: string, value: number): void => {
  fireEvent.change(within(dialog()).getByLabelText(label), { target: { value: String(value) } });
  fireEvent.blur(within(dialog()).getByLabelText(label));
};
/** The slider's value: the number box beside it shows what was typed until it loses the focus. */
const amount = (label: string) => Number((within(dialog()).getByLabelText(label) as HTMLInputElement).value);

describe("pattern tiling", () => {
  /**
   * Fill the layer with the Stripes preset, after `adjust` has set the dialog up; the pixels of the row 5 px down.
   * In a fresh editor each time: jsdom can't read a layer's pixels back, so a layer takes one fill.
   */
  const stripeFill = async (adjust: () => void | Promise<void>) => {
    cleanup();
    await setup();
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "pattern");
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Stripes" }));
    await adjust();
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(lastFill()).toBeDefined(), { timeout: 4000 });
    return Array.from({ length: PX_W }, (_, x) => pixel(x, 5)[0]);
  };
  /** A tile across, in the layer's pixels (2 px per mm). */
  const TILE = DEFAULT_PATTERN.scale * 2;

  it("offsets move where the tiling starts, and are remembered like the rest", async () => {
    const plain = await stripeFill(() => setAmount("Offset across", 0));
    expect(new Set(plain).size).toBeGreaterThan(1);
    const moved = await stripeFill(() => setAmount("Offset across", 50));
    for (let x = TILE; x < PX_W; x += 1) expect(moved[x], `x=${x}`).toBe(plain[x - TILE / 2]);
    expect(moved).not.toEqual(plain);
    // The next fill starts from the offset.
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    expect(amount("Offset across")).toBe(50);
  }, 20000);

  it("Brick fill shifts rows by the amount set, or columns", async () => {
    await setup();
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "pattern");
    // Only Brick fill has a shift to set.
    expect(within(dialog()).queryByLabelText("Shift amount")).toBeNull();
    await userEvent.selectOptions(within(dialog()).getByLabelText("Script"), "brick");
    expect(amount("Shift amount")).toBe(50);
    expect(within(dialog()).getByLabelText("Shift")).toHaveValue("rows");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));

    const plain = await stripeFill(async () => {
      await userEvent.selectOptions(within(dialog()).getByLabelText("Script"), "none");
      setAmount("Offset across", 0);
    });
    await stripeFill(async () => {
      await userEvent.selectOptions(within(dialog()).getByLabelText("Script"), "brick");
      setAmount("Shift amount", 25);
    });
    // The first row of tiles is where it was; the second is a quarter of a tile along.
    const first = Array.from({ length: PX_W }, (_, x) => pixel(x, 2)[0]);
    const second = Array.from({ length: PX_W }, (_, x) => pixel(x, TILE + 2)[0]);
    expect(first).toEqual(plain);
    for (let x = TILE; x < PX_W; x += 1) expect(second[x], `x=${x}`).toBe(plain[x - TILE / 4]);
  }, 20000);

  it("scattered layouts have no offsets or edges to set", async () => {
    await setup();
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "pattern");
    expect(within(dialog()).getByLabelText("Offset across")).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog()).getByLabelText("Script"), "random");
    expect(within(dialog()).queryByLabelText("Offset across")).toBeNull();
    expect(within(dialog()).queryByLabelText("Seamless edges")).toBeNull();
  });
});

describe("the pattern library", () => {
  /** A pattern called Stripy, defined from the left half of the label, and the Fill dialog open on it. */
  const defined = async () => {
    localStorage.removeItem(FILL_PATTERNS_KEY);
    await setup();
    await selectLeftHalf();
    await openMenu("Edit", "Define Pattern…");
    const name = within(dialog()).getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Stripy");
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(storedPatterns()).toHaveLength(1));
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "pattern");
  };
  const tuneAndSave = async () => {
    setAmount("Pattern scale", 150);
    setAmount("Pattern angle", 30);
    setAmount("Offset down", -25);
    setAmount("Seamless edges", 20);
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save tiling with pattern" }));
    await waitFor(() => expect(storedPatterns()[0].tiling).toBeDefined());
  };

  it("a defined pattern has seamless edges to set; the presets, drawn to repeat, don't", async () => {
    await defined();
    expect(within(dialog()).getByLabelText("Seamless edges")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Stripes" }));
    expect(within(dialog()).queryByLabelText("Seamless edges")).toBeNull();
  });

  it("keeps a tiling with a pattern, and picking the pattern later puts it back", async () => {
    await defined();
    expect(within(dialog()).getByTestId("saved-tiling")).toHaveTextContent("No tiling saved with this pattern yet.");
    await tuneAndSave();
    expect(storedPatterns()[0].tiling).toMatchObject({ scale: 150, angle: 30, offsetX: 0, offsetY: -25, seamless: 20, script: "none" });
    expect(within(dialog()).getByTestId("saved-tiling")).toHaveTextContent("These are the settings saved with this pattern.");

    // Later, with other settings in use (another pattern, another scale)…
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Stripes" }));
    setAmount("Pattern scale", 400);
    setAmount("Pattern angle", 0);
    await userEvent.selectOptions(within(dialog()).getByLabelText("Script"), "brick");
    // …picking the pattern lays it out as it was saved.
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Defined pattern: Stripy" }));
    expect(amount("Pattern scale")).toBe(150);
    expect(amount("Pattern angle")).toBe(30);
    expect(amount("Offset down")).toBe(-25);
    expect(amount("Seamless edges")).toBe(20);
    expect(within(dialog()).getByLabelText("Script")).toHaveValue("none");

    // A change is offered to be saved over it, or dropped for the saved one.
    setAmount("Pattern scale", 90);
    expect(within(dialog()).getByTestId("saved-tiling")).toHaveTextContent("Changed from the tiling saved with this pattern.");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Use saved" }));
    expect(amount("Pattern scale")).toBe(150);
    setAmount("Pattern scale", 90);
    await userEvent.click(within(dialog()).getByRole("button", { name: "Update saved tiling" }));
    await waitFor(() => expect(storedPatterns()[0].tiling?.scale).toBe(90));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Forget" }));
    await waitFor(() => expect(storedPatterns()[0].tiling).toBeUndefined());
  });

  it("the Paint Bucket's pattern list brings the saved tiling too", async () => {
    await defined();
    await tuneAndSave();
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Stripes" }));
    setAmount("Pattern scale", 400);
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await pickBucket();
    await userEvent.selectOptions(screen.getByLabelText("Fill"), "pattern");
    await userEvent.selectOptions(screen.getByLabelText("Pattern"), `custom:${storedPatterns()[0].id}`);
    await openMenu("Edit", /^Fill…/);
    expect(within(dialog()).getByRole("radio", { name: "Defined pattern: Stripy" })).toHaveAttribute("aria-checked", "true");
    expect(amount("Pattern scale")).toBe(150);
    expect(amount("Seamless edges")).toBe(20);
  });

  it("renames a pattern where it is picked, and refuses a name another pattern has", async () => {
    await defined();
    const id = storedPatterns()[0].id;
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));
    const field = within(dialog()).getByLabelText("Pattern name");
    await userEvent.clear(field);
    await userEvent.type(field, "Pinstripe{Enter}");
    await waitFor(() => expect(storedPatterns()[0].name).toBe("Pinstripe"));
    // Enter renamed; it did not press the dialog's OK.
    expect(within(dialog()).getByRole("radio", { name: "Defined pattern: Pinstripe" })).toHaveAttribute("aria-checked", "true");
    expect(storedPatterns()[0].id).toBe(id);

    // A second pattern can't take the first one's name; defining one of the same name numbers it.
    await userEvent.type(within(dialog()).getByLabelText("New pattern name"), "pinstripe");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Define" }));
    await waitFor(() => expect(storedPatterns().map((p) => p.name)).toEqual(["Pinstripe", "pinstripe (2)"]));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));
    await userEvent.clear(within(dialog()).getByLabelText("Pattern name"));
    await userEvent.type(within(dialog()).getByLabelText("Pattern name"), "PINSTRIPE{Enter}");
    expect(await screen.findByText(/already a pattern preset called “Pinstripe”/)).toBeInTheDocument();
    expect(storedPatterns().map((p) => p.name)).toEqual(["Pinstripe", "pinstripe (2)"]);
  });

  it("is the preset library's Patterns: thumbnails, rename, delete — and a fill that used a deleted pattern falls back", async () => {
    await defined();
    await userEvent.click(within(dialog()).getByRole("button", { name: /^Manage patterns…/ }));
    const library = await screen.findByRole("dialog", { name: "Preset library" });
    expect(within(library).getByRole("button", { name: "Patterns (1)" })).toHaveAttribute("aria-pressed", "true");
    const row = within(library).getByRole("listitem", { name: "Stripy" });
    expect(row).toHaveTextContent(/10(\.\d)? × 10 mm tile/);
    // The tile itself is the thumbnail.
    expect(row.querySelector("img[data-pattern-thumb]")).toHaveAttribute("src", storedPatterns()[0].src);

    await userEvent.click(within(row).getByRole("button", { name: "Rename Stripy" }));
    const field = within(library).getByLabelText("New name for Stripy");
    await userEvent.clear(field);
    await userEvent.type(field, "Awning{Enter}");
    await waitFor(() => expect(storedPatterns()[0].name).toBe("Awning"));

    await userEvent.click(within(library).getByRole("button", { name: "Delete Awning" }));
    await userEvent.click(within(within(library).getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(storedPatterns()).toHaveLength(0));
    await userEvent.click(within(library).getByRole("button", { name: "Done" }));

    // The fill settings pointed at it: the dialog offers the presets, with nothing of the pattern left.
    await userEvent.keyboard("{Shift>}{F5}{/Shift}");
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "pattern");
    expect(within(dialog()).queryByRole("radio", { name: /^Defined pattern/ })).toBeNull();
    expect(within(dialog()).getByText(/no longer in the library/)).toBeInTheDocument();
  });

  it("exports a pattern set to a file and imports it back", async () => {
    await defined();
    await tuneAndSave();
    const original = storedPatterns()[0];
    await userEvent.click(within(dialog()).getByRole("button", { name: /^Manage patterns…/ }));
    const library = await screen.findByRole("dialog", { name: "Preset library" });

    // Export: caught on its way to the browser.
    const saved: { text: string; name: string }[] = [];
    const realCreate = URL.createObjectURL;
    const realClick = HTMLAnchorElement.prototype.click;
    const blobs = new Map<string, Blob>();
    URL.createObjectURL = (b: Blob | MediaSource) => {
      const url = `blob:test-${blobs.size}`;
      blobs.set(url, b as Blob);
      return url;
    };
    URL.revokeObjectURL ??= () => {};
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      const blob = blobs.get(this.href);
      if (blob) saved.push({ text: "", name: this.download });
      pending.push(
        new Promise<void>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            saved[saved.length - 1].text = String(reader.result);
            resolve();
          };
          reader.readAsText(blob as Blob);
        })
      );
    };
    const pending: Promise<void>[] = [];
    try {
      await userEvent.click(within(library).getByRole("button", { name: "Export shown (1)" }));
      const setName = within(library).getByLabelText("Set name");
      await userEvent.clear(setName);
      await userEvent.type(setName, "Awnings{Enter}");
      await Promise.all(pending);
    } finally {
      URL.createObjectURL = realCreate;
      HTMLAnchorElement.prototype.click = realClick;
    }
    expect(saved.map((f) => f.name)).toEqual(["Awnings.presets.json"]);
    const file = JSON.parse(saved[0].text) as { presets: { kind: string; name: string; data: CustomPattern }[] };
    expect(file.presets).toHaveLength(1);
    expect(file.presets[0]).toMatchObject({ kind: "pattern", name: "Stripy", data: { src: original.src, widthMm: original.widthMm, heightMm: original.heightMm, tiling: { scale: 150, seamless: 20 } } });

    // Gone from the library, then brought back from the file.
    await userEvent.click(within(library).getByRole("button", { name: "Delete Stripy" }));
    await userEvent.click(within(within(library).getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(storedPatterns()).toHaveLength(0));
    await userEvent.upload(within(library).getByLabelText("Preset set files"), new File([saved[0].text], "Awnings.presets.json", { type: "application/json" }));
    const review = await within(library).findByRole("region", { name: "Import presets" });
    expect(within(review).getAllByRole("status")[0]).toHaveTextContent("1 new");
    await userEvent.click(within(review).getByRole("button", { name: /^Import/ }));
    await waitFor(() => expect(storedPatterns()).toHaveLength(1));
    expect(storedPatterns()[0]).toMatchObject({ name: "Stripy", src: original.src, widthMm: original.widthMm, heightMm: original.heightMm, tiling: original.tiling });
  });
});

describe("Fill Path", () => {
  it("uses the same dialog, with feather and anti-alias", async () => {
    await setup();
    await selectLeftHalf();
    await openMenu("Select", "Make work path from selection…");
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await userEvent.click(await screen.findByRole("button", { name: "Fill path with foreground colour" }));
    expect(within(dialog()).getByRole("heading", { name: "Fill Path" })).toBeInTheDocument();
    expect(within(dialog()).getByLabelText(/Feather radius/)).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog()).getByLabelText("Contents"), "black");
    await userEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(lastFill()).toBeDefined());
    expect(pixel(5, 5)).toEqual([0, 0, 0, 255]);
    expect(pixel(35, 5)[3]).toBe(0);
  });
});

describe("shortcuts", () => {
  it("moves View ▸ Grid to Ctrl+' now that G is the Gradient tool and the Paint Bucket", async () => {
    await setup();
    await userEvent.click(screen.getByRole("menuitem", { name: "View" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: /Grid/ })).toHaveTextContent("'");
  });
});

describe("Pattern Maker", () => {
  it("makes a seamless half-drop from the selection, saves it to the library, and fills with it", async () => {
    localStorage.removeItem(FILL_PATTERNS_KEY);
    await setup();
    await selectLeftHalf();
    await openMenu("Edit", "Pattern Maker…");
    const maker = screen.getByRole("dialog", { name: "Pattern Maker" });
    expect(within(within(maker).getByRole("group", { name: "Source" })).getByRole("button", { name: "Selection" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(within(maker).getByRole("group", { name: "Repeat type" })).getByRole("button", { name: "Half-drop" }));
    await waitFor(() => expect(within(maker).getByTestId("unit-size")).toHaveTextContent(/2 tiles/));
    const name = within(maker).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Ticking");
    await userEvent.click(within(maker).getByRole("button", { name: "Save and Fill…" }));

    // In the library: the baked repeat unit, kept with a plain tiling so the Fill dialog lays it out as made.
    await waitFor(() => expect(storedPatterns()).toHaveLength(1));
    const [stored] = storedPatterns();
    expect(stored.name).toBe("Ticking");
    expect(stored.tiling).toMatchObject({ script: "none", seamless: 0, scale: 100, angle: 0, offsetX: 0, offsetY: 0 });
    // The selection was 10 × 10 mm; 15 % blended off each way, two tiles across.
    expect(stored.widthMm).toBeCloseTo(17, 0);
    expect(stored.heightMm).toBeCloseTo(8.5, 0);

    // Straight on to Edit ▸ Fill, with Pattern and the new pattern chosen.
    const fill = await screen.findByRole("dialog", { name: /Fill/ });
    expect((within(fill).getByLabelText("Contents") as HTMLSelectElement).value).toBe("pattern");
    expect(within(fill).getByRole("radio", { name: "Defined pattern: Ticking" })).toHaveAttribute("aria-checked", "true");
    expect(amount("Seamless edges")).toBe(0);
    await userEvent.click(within(fill).getByRole("button", { name: "OK" }));
    // The fill wrote the pattern into the selection: the left half has the stripes, the right half nothing.
    await waitFor(() => expect(lastFill()).toBeDefined());
    const row = Array.from({ length: PX_W }, (_, x) => pixel(x, 10));
    expect(row.slice(0, 20).every((p) => p[3] === 255)).toBe(true);
    expect(row.slice(20).every((p) => p[3] === 0)).toBe(true);
    // Stripes — black and white both — not a flat colour.
    const greys = new Set(row.slice(0, 20).map((p) => (p[0] > 128 ? "light" : "dark")));
    expect(greys).toEqual(new Set(["light", "dark"]));
  });

  it("is in the Edit menu in Vector mode too, and saves from the whole label", async () => {
    localStorage.removeItem(FILL_PATTERNS_KEY);
    await setup();
    await userEvent.keyboard("{Control>}2{/Control}");
    await openMenu("Edit", "Pattern Maker…");
    const maker = screen.getByRole("dialog", { name: "Pattern Maker" });
    await waitFor(() => expect(within(maker).getByTestId("unit-size")).toHaveTextContent(/^Repeat unit/));
    await userEvent.click(within(maker).getByRole("button", { name: "Save to library" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Pattern Maker" })).toBeNull());
    expect(storedPatterns().map((p) => p.name)).toEqual(["Pattern 1"]);
    expect(await screen.findByText(/Pattern “Pattern 1” saved to the library/)).toBeInTheDocument();
  });
});
