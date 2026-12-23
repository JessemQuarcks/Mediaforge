import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { PX_PER_MM } from "./lib/units";
import { DEFAULT_TYPOGRAPHY } from "./lib/defaults";
import type { AppState, BarcodeElement, LabelDesign, LabelElement, PrintSettings } from "./types";

/**
 * Barcode layers through the real editor: dropping one with the tool, its
 * Properties tab, tying its value to a text or serial-number layer, and the
 * print sheet drawing the right code on every label. (That the bars are the
 * right bars is lib/barcode/barcode.test.ts.)
 */

const saved = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null)?.designs[0];
const savedCodes = () => (saved()?.elements ?? []).filter((e): e is BarcodeElement => e.type === "barcode");
const viewport = () => document.querySelector(".canvas-viewport") as HTMLElement;
const surface = () => document.querySelector("[data-label-surface]") as HTMLElement;
const sheet = () => document.querySelector(".print-sheet") as HTMLElement;
const at = (mm: number) => mm * PX_PER_MM;

/** The codes drawn in `root`, as "kind=value". */
const drawn = (root: HTMLElement) => [...root.querySelectorAll("svg[data-barcode]")].map((s) => `${s.getAttribute("data-barcode")}=${s.getAttribute("data-barcode-value")}`);
const onCanvas = () => drawn(surface());
const onSheet = () => drawn(sheet());

const layers: LabelElement[] = [
  { id: "batch", type: "text", name: "Batch", x: 5, y: 5, width: 40, height: 8, rotation: 0, visible: true, text: "LOT-22", typography: { ...DEFAULT_TYPOGRAPHY } },
  { id: "sn", type: "number", name: "Serial", x: 5, y: 15, width: 40, height: 8, rotation: 0, visible: true, prefix: "GH", suffix: "", padTo: 3, typography: { ...DEFAULT_TYPOGRAPHY } },
];

const code = (over: Partial<BarcodeElement> = {}): BarcodeElement => ({
  id: "code",
  type: "barcode",
  name: "QR Code",
  x: 60,
  y: 20,
  width: 20,
  height: 20,
  rotation: 0,
  visible: true,
  symbology: "qr",
  value: "hello",
  quietZone: 4,
  ...over,
});

const seed = (elements: LabelElement[] = layers, print: PrintSettings = { startNumber: 1, count: 3, gap: 2 }, extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Seeded",
    width: 100,
    height: 60,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements,
    ...extra,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print } satisfies AppState));
};

const setup = async (...args: Parameters<typeof seed>) => {
  seed(...args);
  render(<App />);
  await userEvent.keyboard("{Control>}1{/Control}");
};

const clickLabel = (x: number, y: number) => {
  fireEvent.pointerDown(viewport(), { button: 0, clientX: at(x), clientY: at(y) });
  fireEvent.pointerUp(window, { clientX: at(x), clientY: at(y) });
};
const selectLayer = (name: string) => userEvent.click(screen.getByRole("button", { name: `Select ${name}` }));
const status = () => screen.getByTestId("barcode-status");
/** A field of the Properties panel (the options bar has a Kind of its own). */
const field = (label: string) => within(screen.getByRole("region", { name: "Properties panel" })).getByLabelText(label);
const type = async (field: HTMLElement, value: string) => {
  await userEvent.clear(field);
  if (value) await userEvent.type(field, value);
  // Left, as a number field commits then.
  fireEvent.blur(field);
};

describe("Barcode tool", () => {
  it("Q picks it, and a click drops a QR Code as a layer of its own, with its Code tab open", async () => {
    await setup();
    await userEvent.keyboard("q");
    expect(screen.getByRole("button", { name: "Barcode tool" })).toHaveAttribute("aria-pressed", "true");
    clickLabel(70, 30);
    await waitFor(() => expect(savedCodes()).toHaveLength(1));
    const [qr] = savedCodes();
    expect(qr).toMatchObject({ symbology: "qr", name: "QR Code", width: 20, height: 20, quietZone: 4, lockAspect: true });
    // Centred on the click.
    expect([qr.x, qr.y]).toEqual([60, 20]);
    expect(onCanvas()).toEqual([`qr=${qr.value}`]);
    expect(field("Kind")).toHaveValue("qr");
    expect(within(screen.getByRole("list", { name: "Layers" })).getByText("QR Code")).toBeInTheDocument();
  });

  it("drops the kind picked in the options bar, at that kind's size; a drag sets the size", async () => {
    await setup();
    await userEvent.keyboard("q");
    await userEvent.selectOptions(within(screen.getByRole("toolbar", { name: "Barcode tool options" })).getByRole("combobox", { name: "Kind" }), "Code 128");
    clickLabel(50, 40);
    await waitFor(() => expect(savedCodes()).toHaveLength(1));
    expect(savedCodes()[0]).toMatchObject({ symbology: "code128", name: "Code 128", width: 45, height: 14, quietZone: 10 });
    expect(savedCodes()[0].lockAspect).toBeUndefined();

    await userEvent.keyboard("q");
    fireEvent.pointerDown(viewport(), { button: 0, clientX: at(10), clientY: at(30) });
    fireEvent.pointerMove(window, { clientX: at(40), clientY: at(40) });
    fireEvent.pointerMove(window, { clientX: at(70), clientY: at(50) });
    fireEvent.pointerUp(window, { clientX: at(70), clientY: at(50) });
    await waitFor(() => expect(savedCodes()).toHaveLength(2));
    expect(savedCodes()[1]).toMatchObject({ x: 10, y: 30, width: 60, height: 20 });
  });

  it("is in Layer ▸ New layer too", async () => {
    await setup();
    await userEvent.click(screen.getByRole("menuitem", { name: "Layer" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^New layer/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Barcode or QR code/ }));
    await waitFor(() => expect(savedCodes()).toHaveLength(1));
  });
});

describe("Barcode properties", () => {
  it("a typed value is encoded as typed, and the status says what the code holds", async () => {
    await setup([...layers, code()]);
    await selectLayer("QR Code");
    expect(onCanvas()).toEqual(["qr=hello"]);
    await type(screen.getByLabelText("Value"), "https://example.com/p/42");
    await waitFor(() => expect(onCanvas()).toEqual(["qr=https://example.com/p/42"]));
    expect(within(status()).getByTestId("barcode-value")).toHaveTextContent("https://example.com/p/42");
    expect(status()).toHaveTextContent(/Version 2 · 25 × 25 modules of 0\.606 mm/);
    expect(status()).toHaveTextContent(/prints at the printer's full resolution/);
  });

  it("changes kind: the box, quiet zone and name follow, and the value is checked for the new kind", async () => {
    await setup([...layers, code({ value: "4006381333931" })]);
    await selectLayer("QR Code");
    await userEvent.selectOptions(field("Kind"), "EAN-13");
    await waitFor(() => expect(savedCodes()[0]).toMatchObject({ symbology: "ean13", name: "EAN-13", quietZone: 11, width: 38.6, height: 22 }));
    expect(onCanvas()).toEqual(["ean13=4006381333931"]);
    expect(status()).toHaveTextContent(/95 modules · narrowest bar 0\.33 mm/);

    // A wrong check digit is caught, not printed.
    await type(screen.getByLabelText("Value"), "4006381333930");
    await waitFor(() => expect(onCanvas()).toEqual([]));
    expect(surface().querySelector("[data-barcode-error]")).toHaveTextContent(/must be 1, not 0/);
    expect(within(status()).getByRole("alert")).toHaveTextContent(/Nothing is printed for this layer until it is fixed/);
  });

  it("sets the size and the quiet zone, and warns when the code gets too fine or too tight to scan", async () => {
    await setup([...layers, code()]);
    await selectLayer("QR Code");
    const svg = () => surface().querySelector("svg[data-barcode]") as SVGElement;
    // 21 modules + 4 each side.
    expect(svg().getAttribute("viewBox")).toBe("0 0 29 29");
    expect(screen.getByLabelText(/^Quiet zone/)).toHaveValue("4");

    await type(screen.getByLabelText(/^Quiet zone/), "8");
    await waitFor(() => expect(svg().getAttribute("viewBox")).toBe("0 0 37 37"));
    await waitFor(() => expect(savedCodes()[0].quietZone).toBe(8));
    expect(within(status()).queryByRole("alert")).toBeNull();

    await type(screen.getByLabelText(/^Quiet zone/), "1");
    await waitFor(() => expect(within(status()).getByRole("alert")).toHaveTextContent(/needs a quiet zone of 4 modules; this has 1/));

    await type(screen.getByLabelText(/^Quiet zone/), "4");
    await type(screen.getByLabelText(/^Size/), "6");
    await waitFor(() => expect(savedCodes()[0]).toMatchObject({ width: 6, height: 6 }));
    expect(within(status()).getByRole("alert")).toHaveTextContent(/Its modules are 0\.21 mm.*at least 7\.25 mm square/);
  });

  it("a linear code prints its value under the bars unless told not to", async () => {
    await setup([...layers, code({ symbology: "code128", name: "Code 128", value: "AB-12", width: 45, height: 14, quietZone: 10 })]);
    await selectLayer("Code 128");
    const svg = () => surface().querySelector("svg[data-barcode]") as SVGElement;
    expect(svg().querySelector("text")).toHaveTextContent("AB-12");
    await userEvent.click(screen.getByRole("switch", { name: "Print the value under the bars" }));
    await waitFor(() => expect(svg().querySelector("text")).toBeNull());
    await waitFor(() => expect(savedCodes()[0].showText).toBe(false));
  });
});

describe("A barcode tied to another layer", () => {
  it("tied to a text layer, it is remade whenever the text changes", async () => {
    await setup([...layers, code({ symbology: "code128", name: "Code 128", width: 60, height: 14, quietZone: 10 })]);
    await selectLayer("Code 128");
    await userEvent.selectOptions(screen.getByLabelText("Value from"), "Layer: Batch");
    await waitFor(() => expect(onCanvas()).toEqual(["code128=LOT-22"]));
    await waitFor(() => expect(savedCodes()[0].valueFrom).toEqual({ kind: "layer", id: "batch" }));
    // Nothing to type any more: the layer is the value.
    expect(screen.queryByLabelText("Value")).toBeNull();

    await selectLayer("Batch");
    await type(screen.getByRole("textbox", { name: /content|text/i }), "LOT-23/B");
    await waitFor(() => expect(onCanvas()).toEqual(["code128=LOT-23/B"]));
    // The code under the bars is the new text too, and the printed labels follow.
    expect(surface().querySelector("svg[data-barcode] text")).toHaveTextContent("LOT-23/B");
    await waitFor(() => expect(onSheet()).toEqual(["code128=LOT-23/B", "code128=LOT-23/B", "code128=LOT-23/B"]));
  });

  it("tied to the serial-number layer, every printed label carries the code for its own number", async () => {
    await setup([...layers, code()], { startNumber: 98, count: 4, gap: 2 });
    await selectLayer("QR Code");
    await userEvent.selectOptions(screen.getByLabelText("Value from"), "Layer: Serial (serial number)");
    await waitFor(() => expect(onCanvas()).toEqual(["qr=GH098"]));
    expect(status()).toHaveTextContent("On label #98 it says GH098");
    await waitFor(() => expect(onSheet()).toEqual(["qr=GH098", "qr=GH099", "qr=GH100", "qr=GH101"]));
    // Each label's code sits beside the same number in print.
    const labels = [...sheet().children] as HTMLElement[];
    labels.forEach((label, i) => expect(label).toHaveTextContent(`GH${String(98 + i).padStart(3, "0")}`));

    // Change how the number prints, and where the run starts: the codes follow both.
    await selectLayer("Serial");
    await type(screen.getByLabelText("Prefix"), "X-");
    await waitFor(() => expect(onCanvas()).toEqual(["qr=X-098"]));
    await type(screen.getByLabelText("Start at"), "7");
    await waitFor(() => expect(onCanvas()).toEqual(["qr=X-007"]));
    await waitFor(() => expect(onSheet()).toEqual(["qr=X-007", "qr=X-008", "qr=X-009", "qr=X-010"]));
  });

  it("tied to the serial number itself, with its own prefix and padding", async () => {
    await setup([code({ symbology: "ean13", name: "EAN-13", width: 38.6, height: 22, quietZone: 11, value: "590123412345" })], { startNumber: 41, count: 2, gap: 2 });
    await selectLayer("EAN-13");
    await userEvent.selectOptions(screen.getByLabelText("Value from"), "The serial number");
    // "41" is not twelve digits.
    await waitFor(() => expect(surface().querySelector("[data-barcode-error]")).toHaveTextContent(/needs 12 digits/));
    await type(screen.getByLabelText("Prefix"), "59012341");
    await type(screen.getByLabelText("Pad to digits"), "4");
    await waitFor(() => expect(onCanvas()).toEqual(["ean13=590123410041"]));
    await waitFor(() => expect(onSheet()).toEqual(["ean13=590123410041", "ean13=590123410042"]));
    // The digits under the bars include each label's own check digit.
    expect([...sheet().querySelectorAll("svg[data-barcode]")].map((s) => s.textContent)).toEqual(["5901234100410", "5901234100427"]);
  });

  it("back to a typed value starts from what the code said", async () => {
    await setup([...layers, code({ valueFrom: { kind: "layer", id: "batch" } })]);
    await selectLayer("QR Code");
    expect(onCanvas()).toEqual(["qr=LOT-22"]);
    await userEvent.selectOptions(screen.getByLabelText("Value from"), "A value typed here");
    await waitFor(() => expect(savedCodes()[0].valueFrom).toBeUndefined());
    expect(screen.getByLabelText("Value")).toHaveValue("LOT-22");
    expect(onCanvas()).toEqual(["qr=LOT-22"]);
  });

  it("says so when its layer is deleted, and prints nothing rather than a stale code", async () => {
    await setup([...layers, code({ valueFrom: { kind: "layer", id: "batch" } })]);
    await waitFor(() => expect(onSheet()).toHaveLength(3));
    await selectLayer("Batch");
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(surface().querySelector("[data-barcode-error]")).toHaveTextContent(/tied to is gone/));
    expect(onCanvas()).toEqual([]);
    await waitFor(() => expect(onSheet()).toEqual([]));
    expect(sheet().querySelector("[data-barcode-error]")).toBeNull();
    expect(screen.getByTestId("barcode-run-warning")).toHaveTextContent(/3 of 3 labels have a barcode that can't be made/);

    // Undo brings the layer, and the code, back.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(onCanvas()).toEqual(["qr=LOT-22"]));
    expect(screen.queryByTestId("barcode-run-warning")).toBeNull();
  });

  it("the print panel names the first label of a run whose code can't be made", async () => {
    const ean = code({ symbology: "ean13", name: "EAN", width: 38.6, height: 22, quietZone: 11, valueFrom: { kind: "serial", prefix: "59012341", suffix: "", padTo: 4 } });
    await setup([ean], { startNumber: 9998, count: 4, gap: 2 });
    const warning = await screen.findByTestId("barcode-run-warning");
    expect(warning).toHaveTextContent(/2 of 4 labels have a barcode that can't be made/);
    expect(warning).toHaveTextContent(/First on label #10000, “EAN”/);
    // The two good labels print their codes; the other two print none.
    await waitFor(() => expect(onSheet()).toEqual(["ean13=590123419998", "ean13=590123419999"]));
  });
});

describe("Barcodes and Grayscale mode", () => {
  it("draws the code outside the grey filter, so it still prints as vectors", async () => {
    await setup([...layers, code()], undefined, { colorMode: { model: "grayscale", depth: 8 } });
    const gray = surface().querySelector("[data-grayscale]") as HTMLElement;
    expect(gray).not.toBeNull();
    expect(gray.style.filter).toBe("grayscale(1)");
    // The text is greyed with the label; the code is beside the grey layer, not in it.
    expect(gray).toHaveTextContent("LOT-22");
    expect(gray.querySelector("svg[data-barcode]")).toBeNull();
    expect(onCanvas()).toEqual(["qr=hello"]);
    expect((gray.parentElement as HTMLElement).style.filter).toBe("");
    expect(screen.queryByTestId("barcode-picture-note")).toBeNull();
  });

  it("warns when something makes the browser print the code as a picture", async () => {
    const adjustment = { id: "adj", type: "adjustment", name: "Brightness", x: 0, y: 0, width: 100, height: 60, rotation: 0, visible: true, adjustment: { kind: "brightnessContrast", brightness: 10, contrast: 0, legacy: false } } as LabelElement;
    await setup([...layers, code(), adjustment]);
    expect(await screen.findByTestId("barcode-picture-note")).toHaveTextContent(/“QR Code”: Because of the adjustment layer “Brightness” above it.*300 dpi picture/);
  });
});
