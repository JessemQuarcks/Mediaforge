import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PanoramaDialog from "./PanoramaDialog";
import type { LabelDesign } from "../types";
import type { Merged } from "../lib/panorama/place";
import type { PhotoSource } from "../lib/panorama/sources";
import { NO_BORDER } from "../lib/defaults";
import { scene, turned } from "../lib/panorama/scenes.test-helpers";

/**
 * The Merge to Panorama dialog: photos in, options chosen, the real merge
 * run, a result out. jsdom can't decode a picture, so the photos' pixels are
 * handed over by name; everything after that — matching, aligning,
 * blending, encoding — is the real thing.
 */

vi.setConfig({ testTimeout: 60_000 });

const world = scene(1400, 420);
const shots: Record<string, ReturnType<typeof turned>> = {
  left: turned(world, 330, -0.5),
  middle: turned(world, 330, 0),
  right: turned(world, 330, 0.5),
  stray: scene(300, 220, 99),
};
vi.mock("../lib/panorama/load", () => ({
  loadPhoto: vi.fn(async (source: PhotoSource) => shots[source.name] ?? null),
}));

const design: LabelDesign = { id: "d1", name: "Label", width: 120, height: 40, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, elements: [] };
const layer = (name: string): PhotoSource => ({ kind: "layer", key: name, name, layerId: `layer-${name}`, src: "data:image/png;base64,iVBORw0KGgo=" });
const file = (name: string) => new File([new Uint8Array([137, 80, 78, 71])], `${name}.png`, { type: "image/png" });

const open = (initial: PhotoSource[] = []) => {
  const onApply = vi.fn<(merged: Merged, options: { hide: string[]; layout: string }) => void>();
  const onClose = vi.fn();
  render(<PanoramaDialog design={design} initial={initial} onApply={onApply} onClose={onClose} />);
  return { onApply, onClose, dialog: screen.getByRole("dialog", { name: "Merge to Panorama" }) };
};
/** Each photo listed: its name, and where it came from. */
const photoNames = () =>
  within(screen.getByRole("list", { name: "Photos" }))
    .getAllByRole("listitem")
    .map((li) => Array.from(li.querySelectorAll("div > div"), (d) => d.textContent).join(" · "));

describe("Merge to Panorama dialog", () => {
  it("needs two photos, takes files dropped or chosen, and lets one go again", async () => {
    open();
    expect(screen.getByRole("button", { name: "Merge 0 photos" })).toBeDisabled();
    expect(screen.getByText("Add at least two overlapping photos.")).toBeInTheDocument();
    await userEvent.upload(screen.getByLabelText("Photo files"), [file("left"), file("middle")]);
    await waitFor(() => expect(photoNames()).toEqual(["left · From a file", "middle · From a file"]));
    expect(screen.getByRole("button", { name: "Merge 2 photos" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Remove left" }));
    expect(photoNames()).toEqual(["middle · From a file"]);
    expect(screen.getByRole("button", { name: "Merge 1 photo" })).toBeDisabled();
  });

  it("refuses files that aren't pictures", async () => {
    open();
    await userEvent.upload(screen.getByLabelText("Photo files"), [new File(["x"], "notes.txt", { type: "text/plain" }), file("left")], { applyAccept: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Only pictures can be merged");
    await waitFor(() => expect(photoNames()).toEqual(["left · From a file"]));
  });

  it("explains each layout and picks Auto to begin with", async () => {
    open();
    const group = screen.getByRole("radiogroup", { name: "Layout" });
    expect(within(group).getAllByRole("radio").map((r) => r.querySelector("span")?.textContent)).toEqual(["Auto", "Perspective", "Cylindrical", "Reposition"]);
    expect(within(group).getByRole("radio", { name: /^Auto/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(group).getByRole("radio", { name: /^Cylindrical/ }));
    expect(within(group).getByRole("radio", { name: /^Cylindrical/ })).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByRole("radio", { name: /wrapped round a cylinder/ })).toBeInTheDocument();
  });

  it("merges the selected layers into masked layers, and offers to hide the originals", async () => {
    const { onApply } = open([layer("left"), layer("middle"), layer("right")]);
    expect(screen.getByRole("switch", { name: "Hide the layers it is made from" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("radio", { name: /^Cylindrical/ }));
    await userEvent.click(screen.getByRole("button", { name: "Merge 3 photos" }));
    await waitFor(() => expect(onApply).toHaveBeenCalled(), { timeout: 30_000 });
    const [merged, options] = onApply.mock.calls[0];
    expect(merged.layout).toBe("cylindrical");
    expect(merged.cropped).toBe(true);
    expect(merged.layers.map((l) => l.name)).toEqual(["left", "middle", "right"]);
    for (const l of merged.layers) {
      expect(l.src).toMatch(/^data:image\/png;base64,/);
      expect(l.mask?.src).toMatch(/^data:image\/png;base64,/);
      expect(l.x + l.width).toBeLessThanOrEqual(merged.width);
    }
    expect(options.hide).toEqual(["layer-left", "layer-middle", "layer-right"]);
  });

  it("stacks without masks when not blending, and keeps the originals when asked", async () => {
    const { onApply } = open([layer("left"), layer("middle")]);
    await userEvent.click(screen.getByRole("switch", { name: "Blend images together" }));
    expect(screen.getByText(/lined up and stacked, without masks/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Hide the layers it is made from" }));
    await userEvent.click(screen.getByRole("button", { name: "Merge 2 photos" }));
    await waitFor(() => expect(onApply).toHaveBeenCalled(), { timeout: 30_000 });
    const [merged, options] = onApply.mock.calls[0];
    expect(merged.layers.every((l) => l.mask === null)).toBe(true);
    expect(options.hide).toEqual([]);
  });

  it("names the photos that matched nothing, and says so when none did", async () => {
    const first = open([layer("left"), layer("middle"), layer("stray")]);
    await userEvent.click(screen.getByRole("button", { name: "Merge 3 photos" }));
    await waitFor(() => expect(first.onApply).toHaveBeenCalled(), { timeout: 30_000 });
    expect(first.onApply.mock.calls[0][0].dropped).toEqual(["stray"]);
    first.dialog.remove();

    const second = open([layer("left"), layer("stray")]);
    await userEvent.click(within(second.dialog).getByRole("button", { name: "Merge 2 photos" }));
    expect(await within(second.dialog).findByRole("alert", {}, { timeout: 30_000 })).toHaveTextContent("None of these photos overlap enough");
    expect(second.onApply).not.toHaveBeenCalled();
    expect(within(second.dialog).getByRole("button", { name: "Merge 2 photos" })).toBeEnabled();
  });

  it("stops when cancelled mid-merge, and applies nothing", async () => {
    const { onApply, onClose } = open([layer("left"), layer("middle"), layer("right")]);
    await userEvent.click(screen.getByRole("button", { name: "Merge 3 photos" }));
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 3000));
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
