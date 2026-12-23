import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { framesOf } from "./lib/animation/frames";
import { defaultWorkspace, layoutOf, normalizeLayout } from "./lib/workspace";
import type { AppState, LabelDesign, LabelElement } from "./types";

/**
 * The Timeline panel through the real editor: frames made from the layers,
 * what selecting, adding, duplicating, reordering and deleting them does to
 * the design, the preview on the canvas, and the GIF export from the menu
 * to the file handed to the browser. (The frame model, the encoder and the
 * export pipeline have their own tests under lib/animation.)
 */

// jsdom can't draw a design: the export is given blank frames of the right size, and what it saves is caught.
const saves = vi.hoisted(() => [] as { blob: Blob; filename: string }[]);
vi.mock("./lib/smartRender", async (original) => ({
  ...(await original<typeof import("./lib/smartRender")>()),
  rasterizeDesign: async (design: LabelDesign, { width, height }: { width: number; height: number }) => {
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    // One pixel says which layers showed, so frames differ as they should.
    design.elements.forEach((e, i) => e.visible && data.set([200, 30 * i, 0, 255], i * 4));
    return { width, height, data };
  },
}));
vi.mock("./lib/export/render", async (original) => ({
  ...(await original<typeof import("./lib/export/render")>()),
  saveBlob: (blob: Blob, filename: string) => saves.push({ blob, filename }),
}));

/** A blob's bytes (jsdom's Blob has no arrayBuffer()). */
const bytesOf = (blob: Blob) =>
  new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

const shape = (id: string, name: string, x: number): LabelElement =>
  ({
    id,
    type: "shape",
    name,
    x,
    y: 10,
    width: 20,
    height: 20,
    rotation: 0,
    visible: true,
    fill: "#ff0000",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
  }) as LabelElement;

const seed = (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Blinker",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [shape("box", "Box", 10), shape("dot", "Dot", 60)],
    ...extra,
  };
  const state: AppState = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

const saved = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState).designs[0];
/** The frames as they are now: the stored snapshot of the frame on show is only refreshed when it is left — the layers are that frame. */
const savedFrames = () => framesOf(saved());
const savedLayer = (id: string) => saved().elements.find((e) => e.id === id) as LabelElement;

/** The editor with the Timeline panel (collapsed on the right to begin with) open. */
const setup = async (extra?: Partial<LabelDesign>) => {
  seed(extra);
  render(<App />);
  await userEvent.click(screen.getByRole("button", { name: "Expand Timeline panel" }));
};

const panel = () => screen.getByRole("region", { name: "Timeline panel" });
const frames = () => {
  const list = within(panel()).queryByRole("listbox", { name: "Frames" });
  return list ? within(list).queryAllByRole("option") : [];
};
const frame = (n: number) => within(panel()).getByRole("option", { name: `Frame ${n}` });
const selectedFrame = () => frames().findIndex((f) => f.getAttribute("aria-selected") === "true") + 1;
const press = (name: string) => userEvent.click(within(panel()).getByRole("button", { name }));
const onCanvas = (id: string) => document.querySelector(`.canvas-viewport [data-element-id="${id}"]`);
const eye = (name: string) => screen.getByRole("button", { name: new RegExp(`^(Hide|Show) ${name}$`) });

/** Two frames: Dot shows in the first and is hidden in the second. */
const blinker = async () => {
  await press("Create frame animation");
  await press("New frame");
  await userEvent.click(eye("Dot"));
  await waitFor(() => expect(savedFrames()[1]?.layers.dot.visible).toBe(false));
};

beforeEach(() => {
  saves.length = 0;
});

describe("the Timeline panel", () => {
  it("is a panel of its own, collapsed on the right until wanted, and arrives in layouts saved before it existed", async () => {
    seed();
    render(<App />);
    expect(screen.getByRole("button", { name: "Expand Timeline panel" })).toBeInTheDocument();
    const old = layoutOf(defaultWorkspace());
    const { timeline: _gone, ...panels } = old.panels;
    void _gone;
    const next = normalizeLayout({ ...old, panels, panelOrder: old.panelOrder.filter((id) => id !== "timeline") });
    expect(next.panels.timeline).toMatchObject({ visible: true, collapsed: true, dock: "right" });
    expect(next.panelOrder).toContain("timeline");
  });

  it("starts an animation from the design as it stands", async () => {
    await setup();
    expect(frames()).toHaveLength(0);
    expect(saved().animation).toBeUndefined();
    await press("Create frame animation");
    expect(frames()).toHaveLength(1);
    expect(selectedFrame()).toBe(1);
    await waitFor(() => expect(savedFrames()).toHaveLength(1));
    expect(savedFrames()[0].layers).toEqual({ box: { x: 10, y: 10, visible: true }, dot: { x: 60, y: 10, visible: true } });
    expect(saved().animation?.loop).toBe(0);
  });

  it("a frame is the layers: hiding one on frame 2 changes frame 2 only, and each frame shows as it was left", async () => {
    await setup();
    await blinker();
    expect(selectedFrame()).toBe(2);
    expect(onCanvas("dot")).toBeNull();
    expect(savedFrames().map((f) => f.layers.dot.visible)).toEqual([true, false]);

    await userEvent.click(frame(1));
    expect(selectedFrame()).toBe(1);
    expect(onCanvas("dot")).not.toBeNull();
    await waitFor(() => expect(savedLayer("dot").visible).toBe(true));
    // The Layers panel is the same layers: its eye is open again.
    expect(eye("Dot")).toHaveAccessibleName("Hide Dot");

    await userEvent.click(frame(2));
    expect(onCanvas("dot")).toBeNull();
    expect(eye("Dot")).toHaveAccessibleName("Show Dot");
  });

  it("a frame remembers where layers sit: one nudged on frame 2 is back in place on frame 1", async () => {
    await setup();
    await press("Create frame animation");
    await press("New frame");
    await userEvent.click(within(screen.getByRole("region", { name: "Layers panel" })).getByRole("button", { name: "Box" }));
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await waitFor(() => expect(savedLayer("box").x).toBeGreaterThan(10));
    const moved = savedLayer("box").x;
    await userEvent.click(frame(1));
    await waitFor(() => expect(savedLayer("box").x).toBe(10));
    await userEvent.click(frame(2));
    await waitFor(() => expect(savedLayer("box").x).toBe(moved));
    expect(savedFrames().map((f) => f.layers.box.x)).toEqual([10, moved]);
  });

  it("duplicates, reorders and deletes frames", async () => {
    await setup();
    await blinker();
    const [one, two] = savedFrames().map((f) => f.id);

    await userEvent.click(frame(1));
    await press("Duplicate frame");
    expect(frames()).toHaveLength(3);
    expect(selectedFrame()).toBe(2);
    await waitFor(() => expect(savedFrames()).toHaveLength(3));
    const copy = savedFrames()[1].id;
    expect(savedFrames().map((f) => f.id)).toEqual([one, copy, two]);
    expect(savedFrames()[1].layers).toEqual(savedFrames()[0].layers);

    // The copy to the end, then the first frame after the one hiding Dot.
    await press("Move frame later");
    await waitFor(() => expect(savedFrames().map((f) => f.id)).toEqual([one, two, copy]));
    expect(selectedFrame()).toBe(3);
    expect(within(panel()).getByRole("button", { name: "Move frame later" })).toBeDisabled();
    await userEvent.click(frame(1));
    expect(within(panel()).getByRole("button", { name: "Move frame earlier" })).toBeDisabled();
    await press("Move frame later");
    await waitFor(() => expect(savedFrames().map((f) => f.id)).toEqual([two, one, copy]));

    // Deleting the frame on show brings up the one that takes its place.
    await press("Delete frame");
    await waitFor(() => expect(savedFrames().map((f) => f.id)).toEqual([two, copy]));
    expect(selectedFrame()).toBe(2);
    await userEvent.click(frame(1));
    await press("Delete frame");
    await press("Delete frame");
    // The last one gone, there is no animation, and the layers are as that frame had them.
    await waitFor(() => expect(saved().animation).toBeUndefined());
    expect(within(panel()).getByRole("button", { name: "Create frame animation" })).toBeInTheDocument();
    expect(savedLayer("dot").visible).toBe(true);
  });

  it("reorders by dragging a frame onto another", async () => {
    await setup();
    await blinker();
    const [one, two] = savedFrames().map((f) => f.id);
    const dataTransfer = { effectAllowed: "", setData: () => {} };
    fireEvent.dragStart(frame(2), { dataTransfer });
    fireEvent.dragOver(frame(1), { dataTransfer });
    fireEvent.drop(frame(1), { dataTransfer });
    await waitFor(() => expect(savedFrames().map((f) => f.id)).toEqual([two, one]));
  });

  it("sets each frame's delay in seconds, and one delay for every frame from the frame's menu", async () => {
    await setup();
    await blinker();
    const field = () => within(panel()).getByRole("spinbutton", { name: "Frame 1 delay, seconds" });
    expect(field()).toHaveValue("0.2");
    await userEvent.clear(field());
    await userEvent.type(field(), "1.5{Enter}");
    await waitFor(() => expect(savedFrames().map((f) => f.delay)).toEqual([1500, 200]));
    expect(within(panel()).getByTestId("timeline-summary")).toHaveTextContent("2 frames · 1.7 s");
    // Not a time: the old one stays.
    await userEvent.clear(field());
    await userEvent.type(field(), "soon{Enter}");
    expect(field()).toHaveValue("1.5");
    // Out of range: brought to the nearest a GIF can hold.
    await userEvent.clear(field());
    await userEvent.type(field(), "0{Enter}");
    await waitFor(() => expect(savedFrames()[0].delay).toBe(20));

    fireEvent.contextMenu(frame(2));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Use 0.2 s for Every Frame" }));
    await waitFor(() => expect(savedFrames().map((f) => f.delay)).toEqual([200, 200]));
  });

  it("sets how many times it plays", async () => {
    await setup();
    await press("Create frame animation");
    const looping = () => within(panel()).getByRole("combobox", { name: "Looping" });
    expect(looping()).toHaveValue("forever");
    await userEvent.selectOptions(looping(), "once");
    await waitFor(() => expect(saved().animation?.loop).toBe(1));
    await userEvent.selectOptions(looping(), "count");
    await waitFor(() => expect(saved().animation?.loop).toBe(2));
    const count = within(panel()).getByRole("textbox", { name: "Loop count" });
    await userEvent.clear(count);
    await userEvent.type(count, "5{Enter}");
    await waitFor(() => expect(saved().animation?.loop).toBe(5));
    await userEvent.selectOptions(looping(), "forever");
    await waitFor(() => expect(saved().animation?.loop).toBe(0));
  });

  it("frame commands undo; looking at another frame is not a step of its own", async () => {
    await setup();
    await blinker();
    await userEvent.click(frame(1));
    await userEvent.click(frame(2));
    // Undo takes back hiding Dot, then the second frame, then the animation.
    fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => expect(savedFrames().map((f) => f.layers.dot.visible)).toEqual([true, true]));
    fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => expect(savedFrames()).toHaveLength(1));
    fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => expect(saved().animation).toBeUndefined());
    expect(frames()).toHaveLength(0);
  });

  it("is saved with the design and is there again next time", async () => {
    await setup();
    await blinker();
    cleanup();
    render(<App />);
    expect(frames()).toHaveLength(2);
    expect(selectedFrame()).toBe(2);
    expect(onCanvas("dot")).toBeNull();
  });

  it("keeps its frames on a duplicated design, whose layers have new ids", async () => {
    await setup();
    await blinker();
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Duplicate design" }));
    await waitFor(() => expect((JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState).designs).toHaveLength(2));
    const copy = (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState).designs[1];
    const dot = copy.elements.find((e) => e.name === "Dot") as LabelElement;
    expect(dot.id).not.toBe("dot");
    expect(framesOf(copy).map((f) => f.layers[dot.id]?.visible)).toEqual([true, false]);
    // And it still animates: frame 1 of the copy shows Dot.
    await userEvent.click(frame(1));
    expect(onCanvas(dot.id)).not.toBeNull();
  });
});

describe("playing the animation on the canvas", () => {
  /** Two quick frames, the second hiding Dot, with frame 2 left selected. */
  const quick = async () => {
    await blinker();
    for (const n of [1, 2]) {
      const field = within(panel()).getByRole("spinbutton", { name: `Frame ${n} delay, seconds` });
      await userEvent.clear(field);
      await userEvent.type(field, "0.05{Enter}");
    }
    await waitFor(() => expect(savedFrames().map((f) => f.delay)).toEqual([50, 50]));
  };
  const playingFrame = () => frames().findIndex((f) => f.getAttribute("aria-current") === "true") + 1;

  it("shows each frame in turn, from the first, without touching the design", async () => {
    await setup();
    await quick();
    const before = localStorage.getItem(STORAGE_KEY);
    await press("Play on the canvas");
    // Frame 2 is the one selected, yet the preview opens on frame 1: Dot is on the canvas.
    expect(playingFrame()).toBe(1);
    expect(onCanvas("dot")).not.toBeNull();
    await waitFor(() => expect(playingFrame()).toBe(2));
    expect(onCanvas("dot")).toBeNull();
    // Round again: it loops.
    await waitFor(() => expect(playingFrame()).toBe(1));
    expect(onCanvas("dot")).not.toBeNull();

    await press("Stop");
    expect(playingFrame()).toBe(0);
    // Back on the frame being edited, and nothing was changed by watching.
    expect(selectedFrame()).toBe(2);
    expect(onCanvas("dot")).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("plays as many times as the loop count says, then stops by itself", async () => {
    await setup();
    await quick();
    await userEvent.selectOptions(within(panel()).getByRole("combobox", { name: "Looping" }), "once");
    await press("Play on the canvas");
    const seen: number[] = [];
    await waitFor(() => {
      const now = playingFrame();
      if (seen[seen.length - 1] !== now) seen.push(now);
      expect(now).toBe(0);
    });
    expect(seen.filter((n) => n === 1).length).toBeLessThanOrEqual(1);
    expect(within(panel()).getByRole("button", { name: "Play on the canvas" })).toBeInTheDocument();
  });

  it("stops at Esc, at a press on the canvas — which does nothing else — and at an edit", async () => {
    await setup();
    await quick();
    await press("Play on the canvas");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(playingFrame()).toBe(0));

    await press("Play on the canvas");
    const before = localStorage.getItem(STORAGE_KEY);
    const viewport = document.querySelector(".canvas-viewport") as HTMLElement;
    fireEvent.pointerDown(onCanvas("box") ?? viewport, { button: 0, clientX: 60, clientY: 60 });
    fireEvent.pointerUp(window, { clientX: 60, clientY: 60 });
    await waitFor(() => expect(playingFrame()).toBe(0));
    expect(localStorage.getItem(STORAGE_KEY)).toBe(before);

    await press("Play on the canvas");
    await userEvent.click(eye("Box"));
    await waitFor(() => expect(playingFrame()).toBe(0));
    await waitFor(() => expect(savedLayer("box").visible).toBe(false));
  });
});

describe("exporting the animation", () => {
  const openDialog = async () => {
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Export animated GIF…" }));
  };

  it("with no frames, points at the Timeline panel instead of opening", async () => {
    seed();
    render(<App />);
    await openDialog();
    expect(await screen.findByText(/no frames to export yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Export animated GIF" })).toBeNull();
    expect(screen.getByRole("button", { name: "Collapse Timeline panel" })).toBeInTheDocument();
  });

  it("shows what will be written, at the scale asked for", async () => {
    await setup();
    await blinker();
    await press("Export GIF…");
    const dialog = await screen.findByRole("dialog", { name: "Export animated GIF" });
    expect(within(dialog).getByTestId("gif-frames")).toHaveTextContent("2 · 0.4 s a pass");
    expect(within(dialog).getByTestId("gif-loop")).toHaveTextContent("Forever");
    expect(within(dialog).getByTestId("gif-size")).toHaveTextContent("378 × 189 px");
    const scale = within(dialog).getByLabelText(/Scale/);
    await userEvent.clear(scale);
    await userEvent.type(scale, "50{Enter}");
    expect(within(dialog).getByTestId("gif-size")).toHaveTextContent("189 × 94 px");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Export animated GIF" })).toBeNull();
    expect(saves).toHaveLength(0);
  });

  it("writes the frames as one animated GIF, in the background, and says so when it is done", async () => {
    await setup();
    await blinker();
    await userEvent.selectOptions(within(panel()).getByRole("combobox", { name: "Looping" }), "count");
    await openDialog();
    const dialog = await screen.findByRole("dialog", { name: "Export animated GIF" });
    const scale = within(dialog).getByLabelText(/Scale/);
    await userEvent.clear(scale);
    await userEvent.type(scale, "25{Enter}");
    await userEvent.click(within(dialog).getByRole("button", { name: "Export" }));
    // The window closes at once; the work carries on behind the editor.
    expect(screen.queryByRole("dialog", { name: "Export animated GIF" })).toBeNull();
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].filename).toBe("Blinker.gif");
    expect(saves[0].blob.type).toBe("image/gif");
    const bytes = await bytesOf(saves[0].blob);
    expect(String.fromCharCode(...bytes.subarray(0, 6))).toBe("GIF89a");
    expect([bytes[6] | (bytes[7] << 8), bytes[8] | (bytes[9] << 8)]).toEqual([94, 47]);
    // "Times…" starts at three plays: the file counts the two repeats after the first.
    expect(saved().animation?.loop).toBe(3);
    const loopAt = String.fromCharCode(...bytes.subarray(0, 40)).indexOf("NETSCAPE2.0");
    expect(bytes[loopAt + 13]).toBe(2);
    // Two pictures, each with its delay.
    let pictures = 0;
    for (let i = 0; i < bytes.length - 8; i += 1) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4 && bytes[i + 4] === 20 && bytes[i + 8] === 0x2c) pictures += 1;
    expect(pictures).toBe(2);
    // Said as a success toast, so it is plain the export worked.
    const toast = (await screen.findByText(/Exported Blinker\.gif: 2 frames, 94 × 47 px/)).closest<HTMLElement>(".app-toast");
    expect(toast).toHaveAttribute("data-tone", "success");
    expect(within(toast!).getByRole("status")).toHaveTextContent(/^Exported Blinker\.gif/);
  });
});
