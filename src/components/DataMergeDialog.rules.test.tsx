import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DataMergeDialog from "./DataMergeDialog";
import type { ImageElement, LabelDesign, PrintData, PrintSettings, TextElement } from "../types";
import { DEFAULT_TYPOGRAPHY, NO_BORDER } from "../lib/defaults";

/** Layers that follow the data — visibility, colour, picture — and records put right by hand. */

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const base = { x: 0, y: 0, width: 40, height: 8, rotation: 0, visible: true, typography: { ...DEFAULT_TYPOGRAPHY, color: "#111111" } };
const product: TextElement = { ...base, id: "t-product", type: "text", name: "Product", text: "Name here" };
const price: TextElement = { ...base, id: "t-price", type: "text", name: "Price", text: "0.00" };
const badge: TextElement = { ...base, id: "t-badge", type: "text", name: "Organic badge", text: "BIO" };
const photo: ImageElement = { x: 0, y: 10, width: 10, height: 10, rotation: 0, visible: true, id: "i-photo", type: "image", name: "Photo", src: PNG, fit: "contain" };
const design: LabelDesign = {
  id: "d1",
  name: "Jar",
  width: 60,
  height: 30,
  unit: "mm",
  background: "#ffffff",
  border: { ...NO_BORDER },
  elements: [product, price, badge, photo],
};
const print: PrintSettings = { startNumber: 1, count: 50, gap: 4 };

const SHEET = ["Product,Price,Organic,Picture", "Lemon peel,\"4,50\",yes,lemon.png", "Orange peel,12.00,no,orange", "Lime juice,19.90,yes,lemon"];
const file = (lines = SHEET, name = "run.csv") => new File([lines.join("\n")], name, { type: "text/csv" });

const open = (props: Partial<Parameters<typeof DataMergeDialog>[0]> = {}) => {
  const onApply = vi.fn<(data: PrintData) => void>();
  render(<DataMergeDialog design={design} print={print} onApply={onApply} onClose={vi.fn()} {...props} />);
  return { onApply };
};
const load = async (f = file()) => {
  await userEvent.upload(screen.getByLabelText("CSV file"), f);
  await screen.findByTestId("csv-summary");
};
const labels = () => Array.from(screen.getByTestId("sheet-preview").children) as HTMLElement[];
const texts = (label: HTMLElement) => Array.from(label.querySelectorAll("span")).map((s) => s.textContent);
const colourOf = (label: HTMLElement, text: string) => {
  let node = Array.from(label.querySelectorAll("span")).find((s) => s.textContent === text) as HTMLElement | null;
  while (node && !node.style.color) node = node.parentElement;
  return node?.style.color;
};
const bind = (what: string) => userEvent.selectOptions(screen.getByLabelText("Bind a layer to the data"), what);
const card = (name: string) => screen.getByRole("group", { name });
const record = () => screen.getByRole("group", { name: "This record" });
const apply = () => userEvent.click(screen.getByRole("button", { name: /Use these \d+ rows/ }));

describe("layers that follow the data", () => {
  it("shows a layer only where a rule holds", async () => {
    open();
    await load();
    expect(labels().map((l) => texts(l).includes("BIO"))).toEqual([true, true, true]);

    await bind("Organic badge · visibility");
    const rule = within(card("Organic badge · visibility")).getByRole("group", { name: "Rule 1" });
    await userEvent.selectOptions(within(rule).getByLabelText("When"), "Organic");
    expect(within(rule).getByLabelText("Condition")).toHaveValue("yes");
    expect(labels().map((l) => texts(l).includes("BIO"))).toEqual([true, false, true]);

    // The other way round: hide it where the rule holds, show it otherwise.
    await userEvent.selectOptions(within(rule).getByLabelText("Then"), "Hide the layer");
    await userEvent.selectOptions(within(card("Organic badge · visibility")).getByLabelText("Otherwise"), "Show the layer");
    expect(labels().map((l) => texts(l).includes("BIO"))).toEqual([false, true, false]);
  });

  it("colours a layer when a price exceeds an amount", async () => {
    const { onApply } = open();
    await load();
    // A column named like the layer is read outright; here the price decides by rule instead.
    await bind("Price · colour");
    const price = card("Price · colour");
    expect(within(price).getByLabelText("Read straight from")).toHaveValue("1");
    await userEvent.selectOptions(within(price).getByLabelText("Read straight from"), "— No column: only the rules decide —");
    await userEvent.click(within(price).getByRole("button", { name: "Add a rule" }));
    const rule = within(price).getByRole("group", { name: "Rule 1" });
    await userEvent.selectOptions(within(rule).getByLabelText("When"), "Price");
    await userEvent.selectOptions(within(rule).getByLabelText("Condition"), "is more than");
    await userEvent.type(within(rule).getByLabelText("This value"), "10");
    await userEvent.selectOptions(screen.getByLabelText("Price"), "Price");

    expect(colourOf(labels()[0], "4,50")).toBe("rgb(17, 17, 17)");
    expect(colourOf(labels()[1], "12.00")).toBe("rgb(198, 40, 40)");
    expect(colourOf(labels()[2], "19.90")).toBe("rgb(198, 40, 40)");

    await apply();
    const data = onApply.mock.calls[0][0];
    expect(data.columns).toEqual(["Product", "Price"]);
    expect(data.bindings).toEqual([
      { id: expect.any(String), layerId: "t-price", property: "color", rules: [{ id: expect.any(String), column: 1, op: "gt", value: "10", result: "#c62828" }] },
    ]);
  });

  it("swaps an image layer's picture for the one a cell names", async () => {
    open();
    await load();
    await bind("Photo · picture");
    const pictures = card("Photo · picture");
    await userEvent.selectOptions(within(pictures).getByLabelText("Read straight from"), "Picture");
    // Nothing to choose between yet: every record keeps the layer's own picture, and says so.
    expect(within(pictures).getByTestId("binding-unusable")).toHaveTextContent("3 records ask for a picture that has not been added");

    await userEvent.upload(within(pictures).getByLabelText("Pictures for Photo"), new File(["x"], "lemon.png", { type: "image/png" }));
    await within(pictures).findByText("lemon.png");
    const srcs = labels().map((l) => l.querySelector("img")?.getAttribute("src"));
    expect(srcs[0]).toMatch(/^data:image\/png;base64,/);
    expect(srcs[0]).not.toBe(PNG);
    expect(srcs[1]).toBe(PNG);
    expect(srcs[2]).toBe(srcs[0]);
    expect(within(pictures).getByTestId("binding-unusable")).toHaveTextContent("1 record asks for a picture");
  });

  it("can be used with bindings alone, and not with nothing", async () => {
    open();
    await load(file(["A,B", "1,yes", "2,no"]));
    expect(screen.getByRole("button", { name: "Use these rows" })).toBeDisabled();
    expect(screen.getByText("Point at least one column at a layer, or bind a layer to the data.")).toBeInTheDocument();
    await bind("Organic badge · visibility");
    expect(screen.getByRole("button", { name: "Use these 2 rows" })).toBeEnabled();
  });

  it("keeps the rules, by column name, when another file is chosen", async () => {
    open();
    await load();
    await bind("Organic badge · visibility");
    await userEvent.selectOptions(within(card("Organic badge · visibility")).getByLabelText("When"), "Organic");
    await load(file(["Organic,Product", "no,Lemon peel", "yes,Orange peel"], "next.csv"));
    expect(within(card("Organic badge · visibility")).getByLabelText("When")).toHaveValue("0");
    expect(labels().map((l) => texts(l).includes("BIO"))).toEqual([false, true]);
  });
});

describe("stepping through the records", () => {
  it("shows one record at a time, with its cells, and turns the sheet with it", async () => {
    open();
    await load(file(["Product,Lot", ...Array.from({ length: 30 }, (_, i) => `Item ${i + 1},L${i + 1}`)]));
    expect(screen.getByTestId("record-position")).toHaveTextContent("Record 1 of 30");
    expect(screen.getByTestId("record-cells")).toHaveTextContent("Product:Item 1Lot:L1");
    expect(within(record()).getByRole("button", { name: "Back one record" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Record 1" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(within(record()).getByRole("button", { name: "Forward one record" }));
    expect(screen.getByTestId("record-position")).toHaveTextContent("Record 2 of 30");
    expect(screen.getByRole("button", { name: "Record 2" })).toHaveAttribute("aria-pressed", "true");

    // Clicking a label picks its record.
    await userEvent.click(screen.getByRole("button", { name: "Record 24" }));
    expect(screen.getByTestId("record-cells")).toHaveTextContent("Product:Item 24Lot:L24");
    // Stepping past the last label of a sheet turns to the next one.
    await userEvent.click(within(record()).getByRole("button", { name: "Forward one record" }));
    expect(screen.getByText("Sheet 2 of 2 · rows 25–30")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record 25" })).toHaveAttribute("aria-pressed", "true");
    // And turning the sheet shows its first record.
    await userEvent.click(screen.getByRole("button", { name: "‹ Previous" }));
    expect(screen.getByTestId("record-position")).toHaveTextContent("Record 1 of 30");
  });

  it("overrides one record and leaves the rule to the rest", async () => {
    const { onApply } = open();
    await load();
    await bind("Organic badge · visibility");
    await userEvent.selectOptions(within(card("Organic badge · visibility")).getByLabelText("When"), "Organic");
    expect(labels().map((l) => texts(l).includes("BIO"))).toEqual([true, false, true]);

    // The sheet has the orange peel down as not organic. It is.
    await userEvent.click(screen.getByRole("button", { name: "Record 2" }));
    const here = within(record()).getByLabelText("Organic badge · visibility here");
    expect(within(here).getByRole("option", { name: "Follow the data (hidden)" })).toBeInTheDocument();
    await userEvent.selectOptions(here, "Show the layer");
    await userEvent.clear(within(record()).getByLabelText("Product · text"));
    await userEvent.type(within(record()).getByLabelText("Product · text"), "Orange peel (organic)");

    expect(labels().map((l) => texts(l).includes("BIO"))).toEqual([true, true, true]);
    expect(texts(labels()[1])[0]).toBe("Orange peel (organic)");
    expect(screen.getByTestId("override-count")).toHaveTextContent("1 record is overridden by hand.");
    expect(screen.getByRole("button", { name: "Record 2" })).toHaveAttribute("data-overridden");
    expect(screen.getByRole("button", { name: "Record 3" })).not.toHaveAttribute("data-overridden");

    // The rule is as it was: turn it round and every record but the overridden one follows.
    await userEvent.selectOptions(within(card("Organic badge · visibility")).getByLabelText("Condition"), "is no");
    expect(labels().map((l) => texts(l).includes("BIO"))).toEqual([false, true, false]);
    await userEvent.selectOptions(within(card("Organic badge · visibility")).getByLabelText("Condition"), "is yes");

    await apply();
    const data = onApply.mock.calls[0][0];
    expect(data.overrides).toEqual({ 1: { "t-badge:visible": "show", "t-product:text": "Orange peel (organic)" } });
    // The data itself is kept as the file had it.
    expect(data.rows[1]).toEqual(["Orange peel", "12.00", "no"]);
  });

  it("puts a record back on the data", async () => {
    open();
    await load();
    await bind("Organic badge · visibility");
    await userEvent.selectOptions(within(card("Organic badge · visibility")).getByLabelText("When"), "Organic");
    await userEvent.click(screen.getByRole("button", { name: "Record 2" }));
    await userEvent.selectOptions(within(record()).getByLabelText("Organic badge · visibility here"), "Show the layer");
    expect(texts(labels()[1])).toContain("BIO");

    await userEvent.click(within(record()).getByRole("button", { name: "Follow the data again" }));
    expect(texts(labels()[1])).not.toContain("BIO");
    expect(screen.queryByTestId("override-count")).not.toBeInTheDocument();
    expect(within(record()).queryByRole("button", { name: "Follow the data again" })).not.toBeInTheDocument();
  });

  it("gives one record a colour of its own", async () => {
    open();
    await load();
    await userEvent.selectOptions(screen.getByLabelText("Price"), "Price");
    await bind("Price · colour");
    const rule = within(card("Price · colour"));
    await userEvent.selectOptions(rule.getByLabelText("Read straight from"), "— No column: only the rules decide —");
    await userEvent.click(rule.getByRole("button", { name: "Add a rule" }));
    await userEvent.selectOptions(rule.getByLabelText("When"), "Price");
    await userEvent.type(rule.getByLabelText("This value"), "10");

    await userEvent.click(screen.getByRole("button", { name: "Record 3" }));
    await userEvent.selectOptions(within(record()).getByLabelText("Price · colour here"), "A colour of its own");
    const own = within(record()).getByLabelText("Colour for this record");
    expect(own).toHaveValue("#c62828");
    await userEvent.clear(own);
    await userEvent.type(own, "#2e7d32{Enter}");
    expect(colourOf(labels()[2], "19.90")).toBe("rgb(46, 125, 50)");
    expect(colourOf(labels()[1], "12.00")).toBe("rgb(198, 40, 40)");
  });

  it("reopens on the run's bindings and overrides", () => {
    const data: PrintData = {
      fileName: "old.csv",
      designId: "d1",
      columns: ["Product", "Organic"],
      rows: [["Lemon peel", "yes"], ["Orange peel", "no"], ["Lime juice", "no"]],
      mapping: { "t-product": 0 },
      bindings: [{ id: "b1", layerId: "t-badge", property: "visible", rules: [{ id: "r1", column: 1, op: "yes", value: "", result: "show" }], otherwise: "hide" }],
      overrides: { 1: { "t-badge:visible": "show" } },
    };
    open({ print: { ...print, data } });
    expect(within(card("Organic badge · visibility")).getByLabelText("When")).toHaveValue("1");
    expect(labels().map((l) => texts(l).includes("BIO"))).toEqual([true, true, false]);
    expect(screen.getByTestId("override-count")).toBeInTheDocument();
  });
});
