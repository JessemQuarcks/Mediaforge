import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FocusStackDialog from "./FocusStackDialog";
import type { LabelDesign } from "../types";
import type { Rgba } from "../lib/panorama/features";
import { blurGray } from "../lib/panorama/features";
import type { PhotoSource } from "../lib/panorama/sources";
import type { Stacked } from "../lib/focusStack/sources";
import { inShootingOrder } from "../lib/focusStack/sources";
import { placePanorama } from "../lib/panorama/place";
import { NO_BORDER } from "../lib/defaults";
import { photo, scene } from "../lib/panorama/scenes.test-helpers";

/**
 * The Focus Stack dialog: frames in, options chosen, the real stack run, a
 * result out. jsdom can't decode a picture, so the frames' pixels are
 * handed over by name; everything after that — aligning, measuring,
 * choosing, masking, encoding — is the real thing.
 */

vi.setConfig({ testTimeout: 60_000 });

const W = 200;
const H = 140;
const world = scene(W + 20, H + 20, 5);
const sharp = photo(world, W, H, (x, y) => ({ x: x + 10, y: y + 10 }));
/** The scene in focus on one side of `split` only. */
const half = (left: boolean): Rgba => {
  const data = new Uint8ClampedArray(sharp.data);
  for (let c = 0; c < 3; c += 1) {
    const plane = Float32Array.from({ length: W * H }, (_, i) => sharp.data[i * 4 + c]);
    const soft = blurGray({ width: W, height: H, data: plane }, 3).data;
    for (let i = 0; i < W * H; i += 1) if (i % W < W / 2 !== left) data[i * 4 + c] = soft[i];
  }
  return { width: W, height: H, data };
};
const shots: Record<string, Rgba> = { "IMG_2": half(false), "IMG_10": half(true), near: half(true), far: half(false) };
vi.mock("../lib/panorama/load", () => ({
  loadPhoto: vi.fn(async (source: PhotoSource) => shots[source.name] ?? null),
}));

const design: LabelDesign = { id: "d1", name: "Label", width: 100, height: 70, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, elements: [] };
const layer = (name: string): PhotoSource => ({ kind: "layer", key: name, name, layerId: `layer-${name}`, src: "data:image/png;base64,iVBORw0KGgo=" });
const file = (name: string) => new File([new Uint8Array([137, 80, 78, 71])], `${name}.png`, { type: "image/png" });

const open = (initial: PhotoSource[] = []) => {
  const onApply = vi.fn<(stacked: Stacked, options: { hide: string[] }) => void>();
  const onClose = vi.fn();
  render(<FocusStackDialog design={design} initial={initial} onApply={onApply} onClose={onClose} />);
  return { onApply, onClose };
};
const frameNames = () =>
  within(screen.getByRole("list", { name: "Frames" }))
    .getAllByRole("listitem")
    .map((li) => li.querySelector("div > div")?.textContent);

describe("Focus Stack dialog", () => {
  it("needs two frames, takes files in the order they were shot, and lets them be reordered or removed", async () => {
    open();
    expect(screen.getByRole("button", { name: "Stack 0 frames" })).toBeDisabled();
    expect(screen.getByText("Add at least two frames.")).toBeInTheDocument();
    // Picked in any order: a camera's numbering puts 2 before 10.
    await userEvent.upload(screen.getByLabelText("Frame files"), [file("IMG_10"), file("IMG_2")]);
    await waitFor(() => expect(frameNames()).toEqual(["IMG_2", "IMG_10"]));
    expect(screen.getByRole("button", { name: "Stack 2 frames" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Move IMG_10 earlier" }));
    expect(frameNames()).toEqual(["IMG_10", "IMG_2"]);
    expect(screen.getByRole("button", { name: "Move IMG_10 earlier" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Remove IMG_10" }));
    expect(frameNames()).toEqual(["IMG_2"]);
    expect(screen.getByRole("button", { name: "Stack 1 frame" })).toBeDisabled();
    expect(inShootingOrder([{ name: "b10" }, { name: "B9" }, { name: "a" }]).map((f) => f.name)).toEqual(["a", "B9", "b10"]);
  });

  it("refuses files that aren't pictures", async () => {
    open();
    await userEvent.upload(screen.getByLabelText("Frame files"), [new File(["x"], "notes.txt", { type: "text/plain" }), file("IMG_2")], { applyAccept: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Only picture files can be stacked");
    await waitFor(() => expect(frameNames()).toEqual(["IMG_2"]));
  });

  it("starts with alignment, a moderate threshold and cropping on, and says what the threshold does as it moves", () => {
    open();
    expect(screen.getByRole("switch", { name: "Auto-align the frames" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Crop to the area every frame covers" })).toBeChecked();
    const threshold = screen.getByRole("slider", { name: /Sharpness threshold/ });
    expect(threshold).toHaveValue("15");
    expect(screen.getByText(/plain areas follow the detail near them/)).toBeInTheDocument();
    fireEvent.change(threshold, { target: { value: "0" } });
    expect(screen.getByText(/Every pixel takes whichever frame is sharpest/)).toBeInTheDocument();
    fireEvent.change(threshold, { target: { value: "80" } });
    expect(screen.getByText(/Only the crispest detail chooses for itself/)).toBeInTheDocument();
    // Nothing to hide when the frames are files.
    expect(screen.queryByRole("switch", { name: "Hide the source layers" })).toBeNull();
  });

  it("stacks the frames into a masked layer each, and hides the layers they came from", async () => {
    const { onApply } = open([layer("near"), layer("far")]);
    expect(screen.getByRole("switch", { name: "Hide the source layers" })).toBeChecked();
    fireEvent.change(screen.getByRole("slider", { name: /Feather/ }), { target: { value: "0" } });
    await userEvent.click(screen.getByRole("button", { name: "Stack 2 frames" }));
    await waitFor(() => expect(onApply).toHaveBeenCalled(), { timeout: 30_000 });
    const [stacked, options] = onApply.mock.calls[0];
    expect(options.hide).toEqual(["layer-near", "layer-far"]);
    expect(stacked).toMatchObject({ width: W, height: H, unaligned: [], cropped: false });
    expect(stacked.layers.map((l) => [l.name, l.width, l.height, l.mask?.pxWidth, l.mask?.pxHeight])).toEqual([
      ["near", W, H, W, H],
      ["far", W, H, W, H],
    ]);
    expect(stacked.layers.every((l) => l.src.startsWith("data:image/png") && l.mask?.src.startsWith("data:image/png"))).toBe(true);
    // Each frame supplies its own half.
    expect(stacked.usage.map((u) => [u.name, Math.round(u.share * 10) / 10])).toEqual([
      ["near", 0.5],
      ["far", 0.5],
    ]);

    // Put on the label: a group of pixel layers with masks, fitted and centred, the sources hidden.
    const source = { id: "layer-near", type: "raster", name: "near", x: 0, y: 0, width: 10, height: 7, rotation: 0, visible: true, src: "x", pxWidth: 1, pxHeight: 1 } as LabelDesign["elements"][number];
    let n = 0;
    const placed = placePanorama({ ...design, elements: [source] }, stacked, { hide: options.hide, name: "Focus stack" }, () => `id${(n += 1)}`)!;
    expect(placed.design.groups).toEqual([{ id: "id1", name: "Focus stack", visible: true, collapsed: false }]);
    expect(placed.design.elements.map((e) => [e.name, e.visible, e.groupId ?? null, "mask" in e && e.mask ? e.mask.enabled : null])).toEqual([
      ["near", false, null, null],
      ["near", true, "id1", true],
      ["far", true, "id1", true],
    ]);
    expect(placed.design.elements[1]).toMatchObject({ x: 0, y: 0, width: 100, height: 70 });
  });

  it("passes the settings on, and can stop a stack that is running", async () => {
    const { onApply, onClose } = open([layer("near"), layer("far")]);
    await userEvent.click(screen.getByRole("switch", { name: "Hide the source layers" }));
    await userEvent.click(screen.getByRole("switch", { name: "Auto-align the frames" }));
    await userEvent.click(screen.getByRole("button", { name: "Stack 2 frames" }));
    await waitFor(() => expect(onApply).toHaveBeenCalled(), { timeout: 30_000 });
    expect(onApply.mock.calls[0][1].hide).toEqual([]);

    onApply.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Stack 2 frames" }));
    // Cancel while it runs stops it; the dialog stays open, and nothing is applied.
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await new Promise((r) => setTimeout(r, 300));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Stack 2 frames" })).toBeEnabled();
  });

  it("says which frame couldn't be read", async () => {
    open([layer("near"), layer("missing")]);
    await userEvent.click(screen.getByRole("button", { name: "Stack 2 frames" }));
    expect(await screen.findByRole("alert", {}, { timeout: 30_000 })).toHaveTextContent("Couldn’t read missing.");
  });
});
