import { describe, expect, it } from "vitest";
import type { DataBinding, ImageElement, LabelDesign, PrintSettings, ShapeElement, TextElement } from "../types";
import { DEFAULT_TYPOGRAPHY, NO_BORDER } from "./defaults";
import {
  applyRecord,
  bindingOutcome,
  cellColor,
  cellImage,
  cellNumber,
  cellSaysYes,
  overrideKey,
  remapBindings,
  ruleHolds,
  shiftOverrides,
  unusableRecords,
} from "./dataRules";
import { buildPrintData, rowDesign, toTable } from "./printData";
import { normalizeState } from "./storage";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const PNG2 = "data:image/png;base64,AAAA";
const base = { x: 0, y: 0, width: 40, height: 8, rotation: 0, visible: true };
const name: TextElement = { ...base, id: "t-name", type: "text", name: "Product", text: "Name", typography: { ...DEFAULT_TYPOGRAPHY, color: "#111111" } };
const price: TextElement = { ...base, id: "t-price", type: "text", name: "Price", text: "0.00", typography: { ...DEFAULT_TYPOGRAPHY, color: "#111111" } };
const badge: ShapeElement = { ...base, id: "s-badge", type: "shape", name: "Organic badge", fill: "#2e7d32", border: { ...NO_BORDER } };
const photo: ImageElement = { ...base, id: "i-photo", type: "image", name: "Photo", src: "/own.png", fit: "contain" };
const design: LabelDesign = {
  id: "d1",
  name: "Jar",
  width: 60,
  height: 30,
  unit: "mm",
  background: "#ffffff",
  border: { ...NO_BORDER },
  elements: [name, price, badge, photo],
};

/** Columns: Product, Price, Organic, Photo. */
const rows = [
  ["Lemon peel", "4,50", "yes", "lemon.jpg"],
  ["Orange peel", "12.00", "no", "Orange"],
  ["Lime juice", "€ 19,90", "", "missing"],
];
const organic: DataBinding = { id: "b1", layerId: "s-badge", property: "visible", rules: [{ id: "r1", column: 2, op: "yes", value: "", result: "show" }], otherwise: "hide" };
const pricey: DataBinding = { id: "b2", layerId: "t-price", property: "color", rules: [{ id: "r2", column: 1, op: "gt", value: "10", result: "#c62828" }] };
const picture: DataBinding = {
  id: "b3",
  layerId: "i-photo",
  property: "image",
  column: 3,
  rules: [],
  images: [
    { name: "lemon.jpg", src: PNG },
    { name: "orange.png", src: PNG2 },
  ],
};
const bindings = [organic, pricey, picture];
const el = <T,>(d: LabelDesign, id: string) => d.elements.find((e) => e.id === id) as T;

describe("reading cells", () => {
  it("reads yes and no the way spreadsheets write them", () => {
    expect(["yes", "Y", "TRUE", "1", "x", "organic"].map(cellSaysYes)).toEqual([true, true, true, true, true, true]);
    expect(["", "  ", "no", "N", "False", "0", "nein", "-"].map(cellSaysYes)).toEqual([false, false, false, false, false, false, false, false]);
  });

  it("reads prices and amounts as numbers", () => {
    expect(cellNumber("12")).toBe(12);
    expect(cellNumber("4,50")).toBe(4.5);
    expect(cellNumber("€ 19,90")).toBe(19.9);
    expect(cellNumber("$1,299.00")).toBe(1299);
    expect(cellNumber("1.299,50 EUR")).toBe(1299.5);
    expect(cellNumber("1,299")).toBe(1299);
    expect(cellNumber("0,125")).toBe(0.125);
    expect(cellNumber("-3.5")).toBe(-3.5);
    expect(cellNumber("15 %")).toBe(15);
    expect(cellNumber("250 g")).toBe(250);
    expect(cellNumber("")).toBeNull();
    expect(cellNumber("Lemon")).toBeNull();
    expect(cellNumber("B12")).toBeNull();
    expect(cellNumber("12 x 3")).toBeNull();
  });

  it("reads colours by name, hex or function, and nothing else", () => {
    expect(cellColor("Red")).toBe("red");
    expect(cellColor(" #2E7D32 ")).toBe("#2e7d32");
    expect(cellColor("2e7d32")).toBe("#2e7d32");
    expect(cellColor("rgb(10, 20, 30)")).toBe("rgb(10, 20, 30)");
    expect(cellColor("organic")).toBeNull();
    expect(cellColor("url(x)")).toBeNull();
    expect(cellColor("")).toBeNull();
  });

  it("finds a picture by its file name, whatever the case, folder or extension", () => {
    expect(cellImage("LEMON", picture)).toBe(PNG);
    expect(cellImage("pictures/Orange.PNG", picture)).toBe(PNG2);
    expect(cellImage("https://example.com/a.png", picture)).toBe("https://example.com/a.png");
    expect(cellImage("missing", picture)).toBeNull();
    expect(cellImage("javascript:alert(1)", picture)).toBeNull();
    expect(cellImage("", picture)).toBeNull();
  });
});

describe("rules", () => {
  const holds = (op: Parameters<typeof ruleHolds>[0]["op"], value: string, cell: string) => ruleHolds({ column: 0, op, value }, [cell]);

  it("compares numbers as numbers, however they are written", () => {
    expect(holds("gt", "10", "€ 19,90")).toBe(true);
    expect(holds("gt", "10", "9.99")).toBe(false);
    expect(holds("gt", "10", "10")).toBe(false);
    expect(holds("gte", "10", "10,00")).toBe(true);
    expect(holds("lt", "5", "4,50")).toBe(true);
    expect(holds("lte", "4.5", "4,50")).toBe(true);
    // "9" is not more than "10", though it sorts after it as text.
    expect(holds("gt", "10", "9")).toBe(false);
  });

  it("never holds a comparison with something that is not a number", () => {
    expect(holds("gt", "10", "n/a")).toBe(false);
    expect(holds("lt", "10", "")).toBe(false);
    expect(holds("gt", "", "12")).toBe(false);
  });

  it("matches text without minding case or spaces, and numbers by value", () => {
    expect(holds("is", "organic", " Organic ")).toBe(true);
    expect(holds("is", "4.5", "4,50")).toBe(true);
    expect(holds("isNot", "organic", "conventional")).toBe(true);
    expect(holds("contains", "peel", "Dried Lemon PEELS")).toBe(true);
    expect(holds("contains", "", "anything")).toBe(false);
    expect(holds("empty", "", "  ")).toBe(true);
    expect(holds("filled", "", "x")).toBe(true);
    expect(holds("yes", "", "ja")).toBe(true);
    expect(holds("no", "", "")).toBe(true);
  });

  it("takes the first rule that holds, then the column, then the fallback", () => {
    const tiers: DataBinding = {
      id: "b",
      layerId: "t-price",
      property: "color",
      column: 0,
      rules: [
        { id: "a", column: 1, op: "gt", value: "100", result: "red" },
        { id: "b", column: 1, op: "gt", value: "10", result: "orange" },
      ],
      otherwise: "green",
    };
    expect(bindingOutcome(tiers, ["blue", "500"])).toEqual({ result: "red", from: 0 });
    expect(bindingOutcome(tiers, ["blue", "50"])).toEqual({ result: "orange", from: 1 });
    expect(bindingOutcome(tiers, ["blue", "5"])).toEqual({ result: "blue", from: "column" });
    expect(bindingOutcome(tiers, ["not a colour", "5"])).toEqual({ result: "green", from: "otherwise" });
    expect(bindingOutcome({ ...tiers, otherwise: undefined }, ["", "5"])).toEqual({ result: null, from: "design" });
  });
});

describe("applyRecord", () => {
  it("shows, colours and pictures layers as the record decides", () => {
    const first = applyRecord(design, rows[0], bindings);
    expect(el<ShapeElement>(first, "s-badge").visible).toBe(true);
    expect(el<TextElement>(first, "t-price").typography.color).toBe("#111111");
    expect(el<ImageElement>(first, "i-photo").src).toBe(PNG);

    const second = applyRecord(design, rows[1], bindings);
    expect(el<ShapeElement>(second, "s-badge").visible).toBe(false);
    expect(el<TextElement>(second, "t-price").typography.color).toBe("#c62828");
    expect(el<ImageElement>(second, "i-photo").src).toBe(PNG2);
  });

  it("leaves a layer as designed when the data asks for what cannot be done", () => {
    const third = applyRecord(design, rows[2], bindings);
    expect(el<ImageElement>(third, "i-photo")).toBe(photo);
    expect(unusableRecords(picture, rows)).toBe(1);
  });

  it("keeps untouched layers the same objects, and an untouched design itself", () => {
    const first = applyRecord(design, rows[0], bindings);
    expect(first.elements[0]).toBe(name);
    expect(first.elements[1]).toBe(price);
    expect(first.elements[2]).toBe(badge);
    expect(applyRecord(design, rows[0], [organic, pricey])).toBe(design);
    expect(applyRecord(design, rows[0], undefined)).toBe(design);
    expect(applyRecord(design, rows[0], [{ ...organic, layerId: "gone" }])).toBe(design);
  });

  it("colours shapes by their fill and reads visibility straight from a column", () => {
    const fill: DataBinding = { id: "f", layerId: "s-badge", property: "color", column: 0, rules: [] };
    expect(el<ShapeElement>(applyRecord(design, ["gold"], [fill]), "s-badge").fill).toBe("gold");
    const direct: DataBinding = { id: "v", layerId: "s-badge", property: "visible", column: 2, rules: [] };
    expect(el<ShapeElement>(applyRecord(design, rows[0], [direct]), "s-badge").visible).toBe(true);
    expect(el<ShapeElement>(applyRecord(design, rows[2], [direct]), "s-badge").visible).toBe(false);
  });

  it("overrides one record without touching the rule", () => {
    // The sheet says "no", but this one is organic.
    const overrides = { [overrideKey("s-badge", "visible")]: "show", [overrideKey("t-price", "color")]: "#000000", [overrideKey("t-name", "text")]: "Orange peel (organic)" };
    const fixed = applyRecord(design, rows[1], bindings, overrides);
    expect(el<ShapeElement>(fixed, "s-badge").visible).toBe(true);
    expect(el<TextElement>(fixed, "t-price").typography.color).toBe("#000000");
    expect(el<TextElement>(fixed, "t-name").text).toBe("Orange peel (organic)");
    // The same rules, the same row, no override: still what the data says.
    expect(el<ShapeElement>(applyRecord(design, rows[1], bindings), "s-badge").visible).toBe(false);
  });

  it("ignores an override that says nothing usable", () => {
    const out = applyRecord(design, rows[1], bindings, { [overrideKey("t-price", "color")]: "not a colour" });
    expect(el<TextElement>(out, "t-price").typography.color).toBe("#c62828");
  });
});

describe("a run with bindings", () => {
  const table = toTable([["Product", "Price", "Organic", "Photo", "Notes"], ...rows.map((r) => [...r, "n"])], true);

  it("keeps the columns bindings read, re-indexed with the rest", () => {
    const data = buildPrintData(design, "x.csv", table, { "t-name": 0 }, { bindings, overrides: { 1: { [overrideKey("s-badge", "visible")]: "show" } } });
    expect(data.columns).toEqual(["Product", "Organic", "Price", "Photo"]);
    expect(data.bindings?.map((b) => [b.column, b.rules.map((r) => r.column)])).toEqual([[undefined, [1]], [undefined, [2]], [3, []]]);
    expect(data.overrides).toEqual({ 1: { "s-badge:visible": "show" } });
    expect(data.rows[2]).toEqual(["Lime juice", "", "€ 19,90", "missing"]);

    // Drawn from what was kept, the records come out as they did from the table.
    expect(el<ShapeElement>(rowDesign(design, data, 0), "s-badge").visible).toBe(true);
    expect(el<ShapeElement>(rowDesign(design, data, 1), "s-badge").visible).toBe(true);
    expect(el<TextElement>(rowDesign(design, data, 1), "t-name").text).toBe("Orange peel");
    expect(el<TextElement>(rowDesign(design, data, 2), "t-price").typography.color).toBe("#c62828");
    expect(el<ImageElement>(rowDesign(design, data, 1), "i-photo").src).toBe(PNG2);
  });

  it("drops what points at nothing: lost layers, wrong kinds of layer, rows that are not there", () => {
    const data = buildPrintData(design, "x.csv", table, { "t-name": 0 }, {
      bindings: [
        { ...organic, layerId: "gone" },
        { ...picture, layerId: "t-name" },
        { id: "e", layerId: "s-badge", property: "color", rules: [] },
        { ...organic, id: "twice" },
        organic,
      ],
      overrides: { 99: { "s-badge:visible": "show" }, 0: { "gone:visible": "show" } },
    });
    expect(data.bindings?.map((b) => b.id)).toEqual(["twice"]);
    expect(data.overrides).toBeUndefined();
  });

  it("says nothing of bindings when there are none", () => {
    const data = buildPrintData(design, "x.csv", table, { "t-name": 0 });
    expect("bindings" in data).toBe(false);
    expect("overrides" in data).toBe(false);
  });

  it("survives a save and a reload, and drops what a damaged file holds", () => {
    const data = buildPrintData(design, "x.csv", table, { "t-name": 0 }, { bindings, overrides: { 1: { [overrideKey("s-badge", "visible")]: "show" } } });
    const print: PrintSettings = { startNumber: 1, count: 1, gap: 4, data };
    const state = { version: 1, designs: [design], activeId: "d1", print };
    expect(normalizeState(JSON.parse(JSON.stringify(state)))?.print.data).toEqual(data);

    const damaged = {
      ...state,
      print: {
        ...print,
        data: {
          ...data,
          bindings: [
            { id: "a", layerId: "s-badge", property: "opacity", rules: [] },
            { id: "b", layerId: "s-badge", property: "visible", rules: [{ id: "r", column: 99, op: "yes", value: "", result: "show" }] },
            { id: "c", layerId: "t-price", property: "color", rules: [{ id: "r", column: 2, op: "gt", value: "10", result: "url(javascript:x)" }] },
            { id: "d", layerId: "i-photo", property: "image", column: 3, rules: [], images: [{ name: "x", src: "javascript:alert(1)" }, { name: "ok", src: PNG }] },
          ],
          overrides: { 0: { "i-photo:image": "ok", "s-badge:visible": "show" }, 7: { "i-photo:image": "ok" }, x: 3 },
        },
      },
    };
    const kept = normalizeState(JSON.parse(JSON.stringify(damaged)))?.print.data;
    expect(kept?.bindings).toEqual([{ id: "d", layerId: "i-photo", property: "image", column: 3, rules: [], images: [{ name: "ok", src: PNG }] }]);
    expect(kept?.overrides).toEqual({ 0: { "i-photo:image": "ok" } });
  });
});

describe("carrying bindings and overrides along", () => {
  it("finds a binding's columns again by name in another file", () => {
    const moved = remapBindings(bindings, ["Product", "Price", "Organic", "Photo"], ["photo", "ORGANIC", "Weight"]);
    expect(moved[0].rules[0].column).toBe(1);
    // "Price" is gone: so is the rule that read it.
    expect(moved[1].rules).toEqual([]);
    expect(moved[2].column).toBe(0);
    expect("column" in remapBindings([picture], ["a", "b", "c", "Photo"], ["x"])[0]).toBe(false);
  });

  it("moves overrides with their records", () => {
    expect(shiftOverrides({ 0: { a: "1" }, 3: { b: "2" } }, 1)).toEqual({ 1: { a: "1" }, 4: { b: "2" } });
    expect(shiftOverrides({ 0: { a: "1" }, 3: { b: "2" } }, -1)).toEqual({ 2: { b: "2" } });
  });
});
