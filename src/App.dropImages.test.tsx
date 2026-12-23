import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import type { AppState, ImageElement, LabelDesign, LabelElement } from "./types";

/**
 * Image files dragged in from the desktop: the highlight while they hover
 * over the canvas, where they land, several at once, and what isn't an image
 * being turned away — by name — without anything breaking.
 */

/** A file whose text says what it "is": `img:400x200` decodes to that size; anything else doesn't decode. */
const image = (name: string, size = "378x189", type = "image/png") => new File([`img:${size}`], name, { type });
const notImage = (name: string, type: string) => new File(["plain words"], name, { type });

/** Decodes what `image()` makes, and fails on everything else — as a browser does with a file that only claims to be an image. */
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  set src(value: string) {
    setTimeout(() => {
      const said = /^img:(\d+)x(\d+)$/.exec(atob(value.split(",")[1] ?? ""));
      if (!said) return this.onerror?.();
      this.naturalWidth = Number(said[1]);
      this.naturalHeight = Number(said[2]);
      this.onload?.();
    }, 0);
  }
}
beforeEach(() => vi.stubGlobal("Image", FakeImage));
afterEach(() => vi.unstubAllGlobals());

const design = (elements: LabelElement[] = []): LabelDesign => ({
  id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements,
});
const saved = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null)?.designs[0].elements ?? [];
const images = () => saved().filter((e): e is ImageElement => e.type === "image");
const onLabel = (e: LabelElement) => e.x >= -0.01 && e.y >= -0.01 && e.x + e.width <= 100.01 && e.y + e.height <= 50.01;

/** The editor at 100% (1 mm = PX_PER_MM px, the label's corner at the viewport's). */
const start = async (elements: LabelElement[] = []) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design(elements)], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
};
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const zone = () => document.querySelector<HTMLElement>("[data-drop-zone]");
/** A drag as the browser shows it before the drop: how many files, and their types — no names, no contents. */
const dragOf = (files: File[]) => ({ types: ["Files"], files, items: files.map((f) => ({ kind: "file", type: f.type })), dropEffect: "none" });
const at = (x: number, y: number) => ({ clientX: x * PX_PER_MM, clientY: y * PX_PER_MM });
/** (Built on a MouseEvent: jsdom's own drag events carry no pointer position.) */
const dropOn = (target: Element, files: File[], where = at(50, 25)) => {
  const event = new MouseEvent("drop", { bubbles: true, cancelable: true, ...where });
  Object.defineProperty(event, "dataTransfer", { value: dragOf(files) });
  fireEvent(target, event);
};
const toasts = () => [...document.querySelectorAll<HTMLElement>(".app-toast")].map((t) => `${t.dataset.tone}: ${t.querySelector('[role="status"], [role="alert"]')?.textContent}`);
const selectedOnCanvas = () => screen.getAllByRole("button", { name: /^Select / }).filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.getAttribute("aria-label"));

describe("the drop highlight", () => {
  it("isn't there until files are dragged over the canvas, and goes when they leave", async () => {
    await start();
    expect(zone()).toBeNull();
    fireEvent.dragEnter(viewport(), { dataTransfer: dragOf([image("logo.png")]) });
    expect(zone()).toHaveAttribute("data-drop-zone", "images");
    expect(zone()).toHaveTextContent("Drop to add the image as a new layer");
    fireEvent.dragLeave(viewport(), { dataTransfer: dragOf([image("logo.png")]), relatedTarget: document.body });
    expect(zone()).toBeNull();
  });

  it("says how many images a drop would add, and how many other files it would skip", async () => {
    await start();
    const data = dragOf([image("a.png"), image("b.jpg", "10x10", "image/jpeg"), image("c.webp", "10x10", "image/webp")]);
    fireEvent.dragOver(viewport(), { dataTransfer: data });
    expect(zone()).toHaveTextContent("Drop to add 3 images as new layers");
    expect(data.dropEffect).toBe("copy");

    fireEvent.dragOver(viewport(), { dataTransfer: dragOf([image("a.png"), notImage("notes.txt", "text/plain"), notImage("report.pdf", "application/pdf")]) });
    expect(zone()).toHaveTextContent("Drop to add the image as a new layer");
    expect(zone()).toHaveTextContent("2 other files aren't images and will be skipped");
  });

  it("turns red and refuses the drop when nothing being dragged is an image", async () => {
    await start();
    const data = dragOf([notImage("notes.txt", "text/plain")]);
    fireEvent.dragOver(viewport(), { dataTransfer: data });
    expect(zone()).toHaveAttribute("data-drop-zone", "reject");
    expect(zone()).toHaveTextContent("Only images can be dropped here");
    expect(zone()).toHaveTextContent("JPG, PNG, GIF, WebP, AVIF, SVG or BMP");
    // The pointer shows "no drop", and the browser won't deliver one.
    expect(data.dropEffect).toBe("none");
  });

  it("doesn't refuse files whose kind the browser won't say until they are dropped", async () => {
    await start();
    const data = dragOf([new File(["?"], "photo.avif", { type: "" })]);
    fireEvent.dragOver(viewport(), { dataTransfer: data });
    expect(zone()).toHaveAttribute("data-drop-zone", "files");
    expect(zone()).toHaveTextContent("Drop to add to the label");
    expect(data.dropEffect).toBe("copy");
  });

  it("is not shown for drags that carry no files", async () => {
    await start();
    fireEvent.dragOver(viewport(), { dataTransfer: { types: ["text/plain"], files: [], items: [{ kind: "string", type: "text/plain" }] } });
    expect(zone()).toBeNull();
  });

  it("goes once the files are dropped", async () => {
    await start();
    fireEvent.dragOver(viewport(), { dataTransfer: dragOf([image("logo.png")]) });
    dropOn(viewport(), [image("logo.png")]);
    expect(zone()).toBeNull();
    await screen.findByRole("button", { name: "Select logo" });
  });
});

describe("dropping one image", () => {
  it("adds it as a new layer named after the file, centred where it was dropped, selected, and says so", async () => {
    await start();
    dropOn(viewport(), [image("logo.png", "76x38")], at(60, 30));
    await screen.findByRole("button", { name: "Select logo" });
    await waitFor(() => expect(images()).toHaveLength(1));
    const [logo] = images();
    expect(logo.src).toMatch(/^data:image\/png;base64,/);
    // 76 × 38 px is about 20 × 10 mm.
    expect(logo.width).toBeCloseTo(20.1, 0);
    expect(logo.x + logo.width / 2).toBeCloseTo(60, 0);
    expect(logo.y + logo.height / 2).toBeCloseTo(30, 0);
    expect(selectedOnCanvas()).toEqual(["Select logo"]);
    expect(toasts()).toEqual(['success: Placed "logo".']);
  });

  it("keeps it on the label when dropped at the label's very edge or out on the pasteboard", async () => {
    await start();
    dropOn(viewport(), [image("corner.png", "76x38")], at(1, 1));
    await waitFor(() => expect(images()).toHaveLength(1));
    expect(images()[0]).toMatchObject({ x: 0, y: 0 });
    dropOn(viewport(), [image("far.png", "76x38")], at(400, 300));
    await waitFor(() => expect(images()).toHaveLength(2));
    expect(images().every(onLabel)).toBe(true);
  });

  it("scales one larger than the label down to fit it", async () => {
    await start();
    dropOn(viewport(), [image("huge.png", "3000x2000")]);
    await waitFor(() => expect(images()).toHaveLength(1));
    expect(images()[0].height).toBeCloseTo(40);
    expect(images()[0].width).toBeCloseTo(60);
    expect(onLabel(images()[0])).toBe(true);
  });
});

describe("dropping several images at once", () => {
  const three = () => [image("red.png", "400x200"), image("green.png", "200x200"), image("blue.png", "300x150")];

  it("adds them all, side by side on the label with none hidden, in the order given, all selected", async () => {
    await start();
    dropOn(viewport(), three());
    await waitFor(() => expect(images()).toHaveLength(3));
    expect(images().map((e) => e.name)).toEqual(["red", "green", "blue"]);
    expect(images().every(onLabel)).toBe(true);
    const [r, g, b] = images();
    expect(r.x + r.width).toBeLessThanOrEqual(g.x);
    expect(g.x + g.width).toBeLessThanOrEqual(b.x);
    await waitFor(() => expect(selectedOnCanvas()).toEqual(["Select red", "Select green", "Select blue"]));
    expect(toasts()).toEqual(["success: Placed 3 images."]);
  });

  it("takes them all back with one Undo", async () => {
    await start();
    dropOn(viewport(), three());
    await waitFor(() => expect(images()).toHaveLength(3));
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(images()).toHaveLength(0));
  });

  it("stacks them in the order given above the selected layer", async () => {
    const box = (id: string, name: string): LabelElement =>
      ({ id, type: "shape", name, x: 0, y: 0, width: 10, height: 10, rotation: 0, visible: true, fill: "#cccccc", border: { style: "none", width: 0, color: "#000000", radius: 0 } }) as LabelElement;
    await start([box("a", "Below"), box("b", "Above")]);
    await userEvent.click(screen.getByRole("button", { name: "Select Below" }));
    dropOn(viewport(), three());
    await waitFor(() => expect(saved()).toHaveLength(5));
    expect(saved().map((e) => e.name)).toEqual(["Below", "red", "green", "blue", "Above"]);
  });
});

describe("dropping what isn't an image", () => {
  it("adds nothing and names the file, and the editor carries on", async () => {
    await start();
    dropOn(viewport(), [notImage("notes.txt", "text/plain")]);
    await waitFor(() => expect(toasts()).toEqual(["error: “notes.txt” is a text file, not a picture. Use a JPG, PNG, GIF, WebP, AVIF, SVG or BMP."]));
    expect(saved()).toHaveLength(0);
    // Still working: an image dropped next goes in.
    dropOn(viewport(), [image("logo.png")]);
    await screen.findByRole("button", { name: "Select logo" });
  });

  it("adds the images of a mixed drop and says once which files it left out", async () => {
    await start();
    dropOn(viewport(), [image("red.png"), notImage("notes.txt", "text/plain"), image("green.png"), notImage("report.pdf", "application/pdf"), notImage("clip.mp4", "video/mp4")]);
    await waitFor(() => expect(images().map((e) => e.name)).toEqual(["red", "green"]));
    await waitFor(() =>
      expect(toasts()).toEqual([
        "success: Placed 2 images.",
        "error: 3 files aren't images, so they weren't added: “notes.txt”, “report.pdf” and 1 more. Use JPG, PNG, GIF, WebP, AVIF, SVG or BMP.",
      ])
    );
  });

  it("turns away a file that is an image in name only, rather than adding a blank layer", async () => {
    await start();
    dropOn(viewport(), [notImage("fake.png", "image/png"), new File([], "empty.png", { type: "image/png" }), image("real.png")]);
    await waitFor(() => expect(images().map((e) => e.name)).toEqual(["real"]));
    await waitFor(() =>
      expect(toasts()).toEqual([
        'success: Placed "real".',
        "error: 2 files couldn't be read as images, so they weren't added: “fake.png”, “empty.png”. They may be damaged, cut short, empty, or not really images.",
      ])
    );
  });

  it("turns away a folder, which arrives as a file of no kind", async () => {
    await start();
    dropOn(viewport(), [new File([], "Holiday photos", { type: "" })]);
    await waitFor(() => expect(toasts()[0]).toMatch(/^error: “Holiday photos” isn't an image/));
    expect(saved()).toHaveLength(0);
  });
});

describe("a file dropped beside the canvas", () => {
  const stray = (type: "dragover" | "drop", target: Element) => {
    const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
    event.dataTransfer = dragOf([image("logo.png")]);
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("is not opened by the browser in place of the editor, and adds nothing", async () => {
    await start();
    const panel = screen.getByRole("region", { name: "Layers panel" });
    expect(stray("dragover", panel)).toBe(true);
    expect(stray("drop", panel)).toBe(true);
    expect(zone()).toBeNull();
    expect(saved()).toHaveLength(0);
  });
});
