import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, LabelDesign, LabelElement, ShapeElement } from "./types";

/** Vectors in and out: SVG files placed and opened as editable layers, and SVG / vector PDF in the Export dialog. */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;

const box = (id: string, name: string, extra: Partial<ShapeElement> = {}): LabelElement =>
  ({ id, type: "shape", name, x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: { style: "none", width: 0, color: "#000000", radius: 0 }, ...extra }) as LabelElement;

const start = (elements: LabelElement[] = [box("a", "Box")]) => {
  const design: LabelDesign = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
};

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20">
  <g id="Badge"><rect id="Plate" width="40" height="20" rx="2" fill="#1d6f42"/><text x="20" y="13" font-size="6" text-anchor="middle" fill="#ffffff">LIME</text></g>
  <path id="Leaf" d="M2 2 C10 0 14 6 12 12 Z" fill="#00aa55"/>
</svg>`;

const svgFile = (text = SVG, name = "badge.svg") => {
  const file = new File([text], name, { type: "image/svg+xml" });
  // jsdom's File has no text() of its own.
  if (typeof file.text !== "function") Object.defineProperty(file, "text", { value: () => Promise.resolve(text) });
  return file;
};

afterEach(() => localStorage.clear());

describe("an SVG file", () => {
  it("is placed as layers to edit, under a group named for the file, as one undo step", async () => {
    start();
    await userEvent.upload(screen.getByLabelText("Choose images to place"), svgFile());
    await waitFor(() => expect(saved().designs[0].elements).toHaveLength(4));
    const design = saved().designs[0];
    const [, plate, word, leaf] = design.elements;
    // 40 × 20 mm, centred on the 100 × 50 mm label.
    expect(plate).toMatchObject({ type: "shape", name: "Plate", x: 30, y: 15, width: 40, height: 20, fill: "#1d6f42", border: { radius: 2 } });
    expect(word).toMatchObject({ type: "text", text: "LIME", textMode: "point", typography: { align: "center", color: "#ffffff" } });
    expect(leaf).toMatchObject({ type: "shape", shape: "path", name: "Leaf", fill: "#00aa55" });
    expect((leaf as ShapeElement).path!.subpaths[0].points.length).toBeGreaterThanOrEqual(2);
    expect(design.groups!.map((g) => g.name)).toEqual(["badge", "Badge"]);
    expect(design.groups![1].parentId).toBe(design.groups![0].id);
    expect(await screen.findByText(/3 editable layers from badge\.svg/)).toBeInTheDocument();
    // The layers are in the panel by name.
    expect(screen.getByRole("button", { name: "Select Leaf" })).toBeInTheDocument();
    // One step in Edit ▸ Undo takes the whole drawing out again.
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Undo Import SVG/ }));
    await waitFor(() => expect(saved().designs[0].elements).toHaveLength(1));
    expect(saved().designs[0].groups ?? []).toHaveLength(0);
  });

  it("opens through File ▸ Import as a design of its own size", async () => {
    start();
    await userEvent.upload(screen.getByLabelText(/^Import designs/), svgFile());
    await waitFor(() => expect(saved().designs).toHaveLength(2));
    const opened = saved().designs[1];
    expect(opened).toMatchObject({ name: "badge", width: 40, height: 20 });
    expect(opened.elements.map((e) => e.name)).toEqual(["Plate", "LIME", "Leaf"]);
    expect(opened.elements[0]).toMatchObject({ x: 0, y: 0, width: 40, height: 20 });
  });

  it("with nothing to edit in it is still placed, as the picture it is", async () => {
    start();
    await userEvent.upload(screen.getByLabelText("Choose images to place"), svgFile(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><foreignObject width="10" height="10"/></svg>`, "odd.svg"));
    // (Measuring a picture that never loads here gives up after three seconds.)
    await waitFor(() => expect(saved().designs[0].elements).toHaveLength(2), { timeout: 8000 });
    expect(saved().designs[0].elements[1]).toMatchObject({ type: "image", name: "odd" });
  });
});

describe("File ▸ Export as vectors", () => {
  const open = async () => {
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Export image or PDF/ }));
    return within(screen.getByRole("dialog"));
  };

  it("offers SVG, names the file, and says every layer stays a vector", async () => {
    start([box("a", "Box"), box("b", "Dot", { shape: "ellipse", x: 60 })]);
    const dialog = await open();
    await userEvent.selectOptions(dialog.getByLabelText("Format"), "svg");
    expect(dialog.getByTestId("export-file")).toHaveTextContent("Jar.svg");
    await waitFor(() => expect(dialog.getByTestId("export-vector-report")).toHaveTextContent("Every layer is written as vectors (2)."), { timeout: 5000 });
    // No JPEG quality, no colour profile, no plates: none of them is SVG's.
    expect(dialog.queryByLabelText("Quality")).toBeNull();
    expect(dialog.queryByRole("switch", { name: "Embed colour profile" })).toBeNull();
    // An SVG is vectors by nature: there is no switch for it.
    expect(dialog.queryByRole("switch", { name: "Vectors" })).toBeNull();
  });

  it("draws a PDF as vectors unless switched off, and remembers the choice", async () => {
    start();
    const dialog = await open();
    await userEvent.selectOptions(dialog.getByLabelText("Format"), "pdf");
    const vectors = dialog.getByRole("switch", { name: "Vectors" });
    expect(vectors).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(dialog.getByTestId("export-vector-report")).toHaveTextContent("Every layer is written as vectors (1)."), { timeout: 5000 });
    await userEvent.click(vectors);
    expect(dialog.getByLabelText("Quality")).toBeInTheDocument();
    expect(dialog.queryByTestId("export-vector-report")).toBeNull();
    await waitFor(() => expect(JSON.parse(localStorage.getItem("label-number-generator:export:v1")!).vector).toBe(false));
  });
});
