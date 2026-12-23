import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { DUOTONE_PRESETS } from "./lib/duotone/model";
import type { AppState, LabelDesign, LabelElement } from "./types";

/** Image ▸ Mode ▸ Duotone…: the dialog, what it leaves on the design, and how the label is then drawn. */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedDesign = () => saved()!.designs[0];

const shape = (id: string, name: string): LabelElement =>
  ({
    id,
    type: "shape",
    name,
    x: 10,
    y: 10,
    width: 30,
    height: 20,
    rotation: 0,
    visible: true,
    fill: "#336699",
    border: { style: "solid", width: 1, color: "#000000", radius: 0 },
  }) as LabelElement;

const start = (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Jar",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [shape("box", "Box")],
    ...extra,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
};

const menu = async (...path: string[]) => {
  for (const label of path) {
    const el = screen.queryByRole("menuitem", { name: label }) ?? screen.getByRole("menuitemcheckbox", { name: new RegExp(`^${label}( |$)`) });
    await userEvent.click(el);
  }
};

const openDialog = async () => {
  await menu("Image", "Mode", "Duotone…");
  return within(await screen.findByRole("dialog", { name: "Duotone Options" }));
};

afterEach(() => localStorage.clear());

describe("Image ▸ Mode ▸ Duotone…", () => {
  it("opens on a preset, and puts the design in its inks only when confirmed", async () => {
    start();
    const dialog = await openDialog();
    expect((dialog.getByLabelText("Presets") as HTMLSelectElement).value).toBe("warm-red");
    expect((dialog.getByLabelText("Type") as HTMLSelectElement).value).toBe("2");
    const rows = within(dialog.getByRole("list", { name: "Inks" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect((dialog.getByLabelText("Ink 1") as HTMLSelectElement).value).toBe("process:black");
    // Nothing has changed yet.
    expect(savedDesign().colorMode).toBeUndefined();
    expect(savedDesign().spotInks).toBeUndefined();

    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Duotone Options" })).toBeNull());
    expect(savedDesign().colorMode).toBeUndefined();
    expect(savedDesign().duotone).toBeUndefined();

    const again = await openDialog();
    await userEvent.click(again.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(savedDesign().colorMode).toEqual({ model: "duotone", depth: 8 }));
    const design = savedDesign();
    expect(design.spotInks).toHaveLength(1);
    expect(design.spotInks![0]).toMatchObject({ name: "Warm Red", kind: "spot" });
    expect(design.duotone!.inks).toEqual([
      { process: "black", curve: DUOTONE_PRESETS[0].inks[0].curve },
      { inkId: design.spotInks![0].id, curve: DUOTONE_PRESETS[0].inks[1].curve },
    ]);
    // The layers keep their own colours: the mode is how they are shown and printed.
    expect((design.elements[0] as { fill: string }).fill).toBe("#336699");
    expect(await screen.findByText(/Duotone: the design shows and prints in Black \+ Warm Red/)).toBeInTheDocument();
  });

  it("draws the label through the inks' curves, and stops when the mode is left", async () => {
    start();
    const dialog = await openDialog();
    await userEvent.click(dialog.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(savedDesign().colorMode?.model).toBe("duotone"));
    await waitFor(() => expect(document.querySelector('filter[id$="-duotone"]')).not.toBeNull());
    const filter = document.querySelector('filter[id$="-duotone"]')!;
    expect(filter.querySelector("feComponentTransfer feFuncR")!.getAttribute("tableValues")!.split(" ")).toHaveLength(65);
    const filtered = [...document.querySelectorAll<HTMLElement>("div")].filter((d) => d.style.filter === `url(#${filter.id})`);
    expect(filtered.length).toBeGreaterThan(0);
    // The mode is ticked, with the others a click away.
    await menu("Image", "Mode");
    expect(screen.getByRole("menuitemcheckbox", { name: /^Duotone…/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /^RGB Color/ }));
    await waitFor(() => expect(savedDesign().colorMode).toBeUndefined());
    await waitFor(() => expect(document.querySelector('filter[id$="-duotone"]')).toBeNull());
    // The duotone is kept for the way back.
    expect(savedDesign().duotone!.inks).toHaveLength(2);
  });

  it("changes type, preset and ink, and keeps only the inks the duotone ends up in", async () => {
    start();
    const dialog = await openDialog();
    await userEvent.selectOptions(dialog.getByLabelText("Presets"), "warm-tritone");
    expect(within(dialog.getByRole("list", { name: "Inks" })).getAllByRole("listitem")).toHaveLength(3);
    expect((dialog.getByLabelText("Type") as HTMLSelectElement).value).toBe("3");
    // Down to a duotone: the last ink goes.
    await userEvent.selectOptions(dialog.getByLabelText("Type"), "2");
    expect(within(dialog.getByRole("list", { name: "Inks" })).getAllByRole("listitem")).toHaveLength(2);
    // The second ink is renamed to what the print shop calls it.
    await userEvent.click(dialog.getByRole("button", { name: "Edit the curve of Sepia Brown" }));
    const name = dialog.getByLabelText("Ink name");
    await userEvent.clear(name);
    await userEvent.type(name, "PANTONE 469 C");
    expect(dialog.getByRole("img", { name: "Curve of PANTONE 469 C" })).toBeInTheDocument();
    // Black gives way to cyan.
    await userEvent.selectOptions(dialog.getByLabelText("Ink 1"), "process:cyan");
    await userEvent.click(dialog.getByRole("button", { name: "OK" }));

    await waitFor(() => expect(savedDesign().colorMode?.model).toBe("duotone"));
    const design = savedDesign();
    // Warm Red (the opening preset's) and Straw Yellow (the tritone's third) were made in the dialog and dropped from the duotone: they are not kept.
    expect(design.spotInks!.map((i) => i.name)).toEqual(["PANTONE 469 C"]);
    expect(design.duotone!.inks.map((i) => i.process ?? i.inkId)).toEqual(["cyan", design.spotInks![0].id]);
  });

  it("shapes an ink's curve by dragging its points, with paper held at no ink", async () => {
    start();
    const dialog = await openDialog();
    await userEvent.click(dialog.getByRole("button", { name: "Edit the curve of Warm Red" }));
    const graph = dialog.getByRole("img", { name: "Curve of Warm Red" }) as unknown as SVGSVGElement;
    // The graph is 255 units square, drawn here at one pixel a unit.
    graph.getBoundingClientRect = () => ({ left: 0, top: 0, width: 255, height: 255, right: 255, bottom: 255, x: 0, y: 0, toJSON: () => ({}) });
    const points = () => [...graph.querySelectorAll("circle")];
    const before = points().length;
    expect(before).toBe(DUOTONE_PRESETS[0].inks[1].curve.length);

    // The first point is paper: dragging it puts no ink there, and makes no new point.
    fireEvent.pointerDown(points()[0], { clientX: 0, clientY: 255 });
    fireEvent.pointerMove(graph, { clientX: 60, clientY: 100 });
    fireEvent.pointerMove(graph, { clientX: 90, clientY: 60 });
    fireEvent.pointerUp(graph);
    expect(points()).toHaveLength(before);
    expect(points()[0].getAttribute("cx")).toBe("0");
    expect(points()[0].getAttribute("cy")).toBe("255");

    // The last point down to 80 % ink: the darkest grey prints less of the red.
    fireEvent.pointerDown(points()[before - 1], { clientX: 255, clientY: 20 });
    fireEvent.pointerMove(graph, { clientX: 255, clientY: 51 });
    fireEvent.pointerUp(graph);
    expect(within(dialog.getByRole("table", { name: "Ink at each grey" })).getByText("80 % ink")).toBeInTheDocument();

    // Straightened, it is ink for grey, one for one.
    await userEvent.click(dialog.getByRole("button", { name: "Straight curve" }));
    expect(points()).toHaveLength(2);
    expect(within(dialog.getByRole("table", { name: "Ink at each grey" })).getByText("50 % ink")).toBeInTheDocument();

    fireEvent.pointerDown(points()[1], { clientX: 255, clientY: 0 });
    fireEvent.pointerMove(graph, { clientX: 255, clientY: 51 });
    fireEvent.pointerUp(graph);
    await userEvent.click(dialog.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(savedDesign().duotone!.inks[1].curve).toEqual([[0, 0], [255, 204]]));
    // The black's curve is as the preset left it.
    expect(savedDesign().duotone!.inks[0].curve).toEqual(DUOTONE_PRESETS[0].inks[0].curve);
  });

  it("opens again on the design's own duotone, to change it", async () => {
    const ink = { id: "blue", name: "Reflex Blue", color: "#001489", kind: "spot" as const };
    start({
      spotInks: [ink],
      colorMode: { model: "duotone", depth: 8 },
      duotone: { inks: [{ process: "black", curve: [[0, 0], [255, 255]] }, { inkId: "blue", curve: [[0, 0], [128, 160], [255, 255]] }] },
    });
    await waitFor(() => expect(document.querySelector('filter[id$="-duotone"]')).not.toBeNull());
    const dialog = await openDialog();
    expect((dialog.getByLabelText("Ink 2") as HTMLSelectElement).value).toBe("spot:blue");
    // Not one of the presets.
    expect((dialog.getByLabelText("Presets") as HTMLSelectElement).value).toBe("");
    // The second ink is taken out again.
    await userEvent.click(dialog.getAllByRole("button", { name: "Remove" })[1]);
    await userEvent.click(dialog.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(savedDesign().duotone!.inks).toHaveLength(1));
    // The ink was the design's before: it stays in Window ▸ Spot inks.
    expect(savedDesign().spotInks).toHaveLength(1);
  });
});
