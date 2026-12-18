import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY, normalizeDesign } from "./lib/storage";
import type { AppState, LabelDesign, NodeGraph, SmartObjectElement } from "./types";

/**
 * The filter graph of a smart object, end to end: opening it, adding and
 * wiring nodes, bypassing, deleting, undoing — and what the Layers panel and
 * a saved file make of it. jsdom draws no pixels, so the pictures themselves
 * are covered by the graph's own unit tests.
 */

// Whole windows driven through the UI: the 5 s default is too tight on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const smart = () => saved()?.designs[0].elements.find((e) => e.type === "smart") as SmartObjectElement | undefined;
const graph = () => smart()?.graph;
const kinds = () => graph()?.nodes.map((n) => n.kind);
const wires = (g: NodeGraph | undefined = graph()) =>
  (g?.wires ?? []).map((w) => `${g?.nodes.find((n) => n.id === w.from)?.kind}>${g?.nodes.find((n) => n.id === w.to)?.kind}.${w.port}`).sort();

const blur = { id: "f1", enabled: true, settings: { kind: "gaussianBlur", radius: 4 }, blendMode: "normal", opacity: 100 };

const seed = (extra: Partial<SmartObjectElement> = { filters: [blur] as SmartObjectElement["filters"] }) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    smartObjects: [
      {
        id: "src",
        name: "Photo",
        width: 30,
        height: 20,
        elements: [{ id: "in", type: "shape", name: "Box", x: 0, y: 0, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: { style: "none", width: 0, color: "#000000", radius: 0 } }],
      },
    ],
    elements: [
      { id: "logo", type: "shape", name: "Logo", x: 60, y: 10, width: 20, height: 20, rotation: 0, visible: true, fill: "#cc0000", border: { style: "none", width: 0, color: "#000000", radius: 0 } },
      { id: "photo", type: "smart", name: "Photo", x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, sourceId: "src", ...extra },
    ],
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
};

const open = async () => {
  render(<App />);
  await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Photo" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Filter" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Filter graph…" }));
  return screen.findByRole("dialog", { name: "Filter graph of Photo" });
};
const node = (ed: HTMLElement, name: string) => within(ed).getByRole("button", { name: `${name} node` });
const add = async (ed: HTMLElement, name: string) => {
  await userEvent.click(within(ed).getByRole("button", { name: "Add node" }));
  const menu = await screen.findByRole("dialog", { name: "Add a node" });
  await userEvent.type(within(menu).getByLabelText("Search nodes…"), name);
  await userEvent.click(within(menu).getByRole("button", { name }));
};

describe("the filter graph", () => {
  it("shows a layer's smart filters as a chain of nodes, and becomes the layer's filtering once edited", async () => {
    seed();
    const ed = await open();
    expect(Array.from(ed.querySelectorAll("[data-node-kind]")).map((n) => n.getAttribute("aria-label"))).toEqual(["Contents node", "Gaussian Blur node", "Output node"]);
    // Looking changes nothing: the layer still has its list.
    expect(graph()).toBeUndefined();

    // Bypass the blur with its eye: now the layer has a graph, and the list is in it.
    await userEvent.click(within(ed).getByRole("button", { name: "Bypass Gaussian Blur" }));
    await waitFor(() => expect(kinds()).toEqual(["source", "filter", "output"]));
    expect(graph()?.nodes[1]).toMatchObject({ enabled: false, settings: { kind: "gaussianBlur", radius: 4 } });
    expect(smart()?.filters).toBeUndefined();
    expect(wires()).toEqual(["filter>output.in", "source>filter.in"]);
    expect(within(ed).getByRole("button", { name: "Turn on Gaussian Blur" })).toBeInTheDocument();

    // Undo, from inside the editor: back to the list.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(graph()).toBeUndefined());
    expect(smart()?.filters).toHaveLength(1);
  });

  it("adds a node on the selected wire, branches from a node, and joins the branches with a blend", async () => {
    seed();
    const ed = await open();
    // On the wire into the output: after the blur.
    await userEvent.click(within(ed).getByRole("button", { name: "Wire from Gaussian Blur to Output (In)" }));
    await add(ed, "Invert");
    await waitFor(() => expect(wires()).toEqual(["adjustment>output.in", "filter>adjustment.in", "source>filter.in"]));

    // From the contents: a second branch.
    await userEvent.click(node(ed, "Contents"));
    await add(ed, "Blend");
    await waitFor(() => expect(wires()).toContain("source>blend.base"));

    // Wire the first branch into the blend's Top, and the blend into the output, from the inspector.
    await userEvent.selectOptions(within(ed).getByLabelText("Input: Top"), "Invert");
    await userEvent.click(node(ed, "Output"));
    await userEvent.selectOptions(within(ed).getByLabelText("Input"), "Blend");
    await waitFor(() => expect(wires()).toEqual(["adjustment>blend.top", "blend>output.in", "filter>adjustment.in", "source>blend.base", "source>filter.in"]));

    // A loop is never on offer: the blend can't feed the blur that feeds it.
    await userEvent.click(node(ed, "Gaussian Blur"));
    const options = within(within(ed).getByLabelText("Input")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Nothing", "Contents"]);

    // Its blending: multiply at 60 %.
    await userEvent.click(node(ed, "Blend"));
    await userEvent.selectOptions(within(ed).getByLabelText("Mode"), "multiply");
    await waitFor(() => expect(graph()?.nodes.find((n) => n.kind === "blend")).toMatchObject({ blendMode: "multiply" }));
  });

  it("closes the chain behind a deleted node, and never deletes the output", async () => {
    seed();
    const ed = await open();
    await userEvent.click(node(ed, "Gaussian Blur"));
    await userEvent.click(within(ed).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(wires()).toEqual(["source>output.in"]));
    await userEvent.click(node(ed, "Output"));
    expect(within(ed).queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.keyDown(window, { key: "Delete" });
    expect(kinds()).toEqual(["source", "output"]);
  });

  it("brings another layer in, and masks with this layer's filter mask", async () => {
    seed();
    const ed = await open();
    await add(ed, "Another layer");
    await waitFor(() => expect(kinds()).toContain("layer"));
    // Any layer but itself.
    const layers = within(within(ed).getByLabelText("Layer")).getAllByRole("option").map((o) => o.textContent);
    expect(layers).toEqual(["Logo"]);
    expect(graph()?.nodes.find((n) => n.kind === "layer")).toMatchObject({ layerId: "logo", fit: "place" });
    await userEvent.selectOptions(within(ed).getByLabelText("Placement"), "stretch");
    await waitFor(() => expect(graph()?.nodes.find((n) => n.kind === "layer")).toMatchObject({ fit: "stretch" }));

    fireEvent.keyDown(window, { key: "Escape" });
    await add(ed, "Filter mask");
    // This layer has none: the node says so rather than silently masking nothing.
    expect(await within(ed).findByRole("note")).toHaveTextContent(/has no filter mask/);
  });

  it("is one row in the Layers panel, which opens it; a plain chain can go back to a list", async () => {
    seed();
    const ed = await open();
    await userEvent.click(within(ed).getByRole("button", { name: "Bypass Gaussian Blur" }));
    await waitFor(() => expect(graph()).toBeDefined());
    await userEvent.click(within(ed).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Filter graph of Photo" })).toBeNull();

    const row = within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Filter graph of Photo" });
    expect(row).toHaveTextContent("Filter graph · 3 nodes");
    await userEvent.click(row);
    const again = await screen.findByRole("dialog", { name: "Filter graph of Photo" });
    await userEvent.click(within(again).getByRole("button", { name: "Back to a filter list" }));
    await waitFor(() => expect(graph()).toBeUndefined());
    expect(smart()?.filters).toEqual([{ ...blur, enabled: false }]);
  });

  it("adds a filter from the Filter menu to the end of a graph", async () => {
    seed({
      graph: {
        nodes: [
          { id: "s", kind: "source", x: 0, y: 0 },
          { id: "adj", kind: "adjustment", x: 200, y: 0, adjustment: { kind: "invert" } },
          { id: "o", kind: "output", x: 400, y: 0 },
        ],
        wires: [
          { from: "s", to: "adj", port: "in" },
          { from: "adj", to: "o", port: "in" },
        ],
      },
    });
    render(<App />);
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Photo" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Filter" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Noise" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Despeckle" }));
    await waitFor(() => expect(wires()).toEqual(["adjustment>filter.in", "filter>output.in", "source>adjustment.in"]));
    expect(smart()?.filters).toBeUndefined();
  });
});

describe("a saved filter graph", () => {
  it("is read back sound: bad nodes and loops dropped, the graph in place of the list", () => {
    const d = normalizeDesign({
      name: "X",
      width: 100,
      height: 50,
      smartObjects: [{ id: "src", name: "S", width: 10, height: 10, elements: [] }],
      elements: [
        {
          id: "p",
          type: "smart",
          name: "P",
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          sourceId: "src",
          filters: [blur],
          graph: {
            nodes: [
              { id: "s", kind: "source", x: 0, y: 0 },
              { id: "f", kind: "filter", x: 1, y: 1, settings: { kind: "gaussianBlur", radius: 3 }, blendMode: "nonsense", opacity: 250 },
              { id: "bad", kind: "filter", x: 0, y: 0, settings: { kind: "no-such-filter" } },
              { id: "weird", kind: "teleport", x: 0, y: 0 },
              { id: "m", kind: "mask", from: "own", x: 0, y: 0 },
              { id: "o", kind: "output", x: 2, y: 2 },
            ],
            wires: [
              { from: "s", to: "f", port: "in" },
              { from: "f", to: "o", port: "in" },
              { from: "o", to: "f", port: "in" },
              { from: "bad", to: "o", port: "in" },
              { from: "s", to: "f", port: "sideways" },
            ],
          },
        },
      ],
    });
    const el = d?.elements[0] as SmartObjectElement;
    expect(el.graph?.nodes.map((n) => n.id)).toEqual(["s", "f", "o"]);
    expect(el.graph?.nodes[1]).toMatchObject({ blendMode: "normal", opacity: 100 });
    expect(wires(el.graph)).toEqual(["filter>output.in", "source>filter.in"]);
    expect(el.filters).toBeUndefined();
  });
});
