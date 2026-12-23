import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ExportDialog from "./ExportDialog";
import type { ExportColour } from "./ExportDialog";
import { BUILTIN_CONDITIONS } from "../lib/color/press";
import { EXPORT_SETTINGS_KEY } from "../lib/export/plan";
import { DEFAULT_TYPOGRAPHY, NO_BORDER } from "../lib/defaults";
import type { ExportJob, ExportSettings } from "../lib/export/plan";
import { estimateExport, runArtboardExport, runExport, saveBlob } from "../lib/export/render";
import type { LabelDesign, TextElement } from "../types";

// Drawing needs a real canvas; here the dialog is what is under test.
vi.mock("../lib/export/render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/export/render")>();
  return { ...actual, estimateExport: vi.fn(), runExport: vi.fn(), runArtboardExport: vi.fn(), saveBlob: vi.fn(), supportsWebp: () => true };
});

const estimate = vi.mocked(estimateExport);
const run = vi.mocked(runExport);

const text: TextElement = {
  id: "t1",
  type: "text",
  name: "Product",
  text: "Lemon",
  x: 0,
  y: 0,
  width: 40,
  height: 8,
  rotation: 0,
  visible: true,
  typography: { ...DEFAULT_TYPOGRAPHY },
};
const design: LabelDesign = { id: "d1", name: "Jar", width: 60, height: 30, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, elements: [text] };
const job = (over: Partial<ExportJob> = {}): ExportJob => ({
  design,
  number: 1,
  print: { startNumber: 1, count: 50, gap: 4 },
  selection: null,
  layerIds: [],
  ...over,
});

const open = (over: Partial<ExportJob> = {}) => {
  const onClose = vi.fn();
  const notify = vi.fn();
  render(<ExportDialog job={job(over)} onClose={onClose} notify={notify} />);
  return { onClose, notify };
};
const pixels = () => screen.getByTestId("export-pixels").textContent;
const choose = (name: string) => userEvent.click(screen.getByRole("radio", { name }));
const lastSettings = () => estimate.mock.calls[estimate.mock.calls.length - 1][1];

beforeEach(() => {
  estimate.mockReset();
  run.mockReset();
  vi.mocked(saveBlob).mockReset();
  estimate.mockImplementation(async (_job, settings: ExportSettings) => ({
    bytes: settings.format === "jpeg" ? settings.quality * 1000 : 1_234_567,
    measured: true,
    width: 709,
    height: 354,
    preview: null,
  }));
});

describe("the export dialog", () => {
  it("opens on the flattened label as a PNG at print resolution", async () => {
    open();
    expect(screen.getByRole("radio", { name: "Flattened composite" })).toBeChecked();
    expect(screen.getByLabelText("Format")).toHaveValue("png");
    expect(screen.getByLabelText(/^Resolution/)).toHaveValue("300");
    expect(screen.getByLabelText(/^Scale/)).toHaveValue("312.5");
    expect(pixels()).toBe("709 × 354 px");
    expect(screen.getByTestId("export-file")).toHaveTextContent("Jar.png");
    expect(await screen.findByText("≈ 1.23 MB")).toBeInTheDocument();
  });

  it("keeps scale and resolution in step, whichever is typed", async () => {
    open();
    const scale = screen.getByLabelText(/^Scale/);
    await userEvent.clear(scale);
    await userEvent.type(scale, "100{Enter}");
    expect(screen.getByLabelText(/^Resolution/)).toHaveValue("96");
    expect(pixels()).toBe("227 × 113 px");

    const dpi = screen.getByLabelText(/^Resolution/);
    await userEvent.clear(dpi);
    await userEvent.type(dpi, "144{Enter}");
    expect(screen.getByLabelText(/^Scale/)).toHaveValue("150");

    await userEvent.click(screen.getByRole("button", { name: "600 DPI" }));
    expect(screen.getByLabelText(/^Scale/)).toHaveValue("625");
    expect(pixels()).toBe("1417 × 709 px");
  });

  it("offers quality for JPEG and transparency for PNG", async () => {
    open();
    expect(screen.getByRole("switch", { name: "Keep transparency" })).toBeChecked();
    expect(screen.queryByLabelText("Quality")).toBeNull();

    await userEvent.selectOptions(screen.getByLabelText("Format"), "jpeg");
    expect(screen.queryByRole("switch", { name: "Keep transparency" })).toBeNull();
    expect(screen.getByText(/JPEG has no transparency/)).toBeInTheDocument();
    expect(await screen.findByText("≈ 90.0 KB")).toBeInTheDocument();

    // The estimate follows the slider.
    fireEvent.change(screen.getByLabelText("Quality"), { target: { value: "40" } });
    fireEvent.blur(screen.getByLabelText("Quality"));
    expect(await screen.findByText("≈ 40.0 KB")).toBeInTheDocument();
    expect(lastSettings()).toMatchObject({ format: "jpeg", quality: 40 });

    await userEvent.selectOptions(screen.getByLabelText("Format"), "png");
    await userEvent.click(screen.getByRole("switch", { name: "Keep transparency" }));
    await waitFor(() => expect(lastSettings()).toMatchObject({ format: "png", transparent: false }));
  });

  it("offers the selection only when there is one", async () => {
    open();
    expect(screen.getByRole("radio", { name: "Selection" })).toBeDisabled();
    expect(screen.getByText("Select an area or some layers first.")).toBeInTheDocument();
  });

  it("exports the selected layers when no area is selected", async () => {
    open({ layerIds: ["t1"] });
    await choose("Selection");
    expect(screen.getByText(/The 1 selected layer on its own/)).toBeInTheDocument();
    expect(screen.getByTestId("export-file")).toHaveTextContent("Jar-selection.png");
    // Trimmed to what the layers draw: known once measured.
    expect(pixels()).toBe("up to 709 × 354 px");
    estimate.mockResolvedValue({ bytes: 5000, measured: true, width: 400, height: 80, preview: null });
    await userEvent.click(screen.getByRole("button", { name: "150 DPI" }));
    await waitFor(() => expect(pixels()).toBe("400 × 80 px"));
  });

  it("exports the selected area at its own size", async () => {
    const data = new Uint8ClampedArray(60 * 30);
    for (let y = 5; y < 15; y += 1) for (let x = 10; x < 30; x += 1) data[y * 60 + x] = 255;
    open({ selection: { width: 60, height: 30, pxPerMm: 1, data }, layerIds: ["t1"] });
    await choose("Selection");
    expect(screen.getByText("The selected area, cut out along the selection's edge.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "96 DPI" }));
    // 20 × 10 mm at 96 DPI, out to the pixels its edges touch.
    expect(pixels()).toBe("77 × 39 px");
  });

  it("lays the print sheet out on paper at the resolution asked for", async () => {
    open();
    await choose("Print sheet");
    expect(pixels()).toBe("2480 × 3508 px");
    expect(screen.getByTestId("export-sheet")).toHaveTextContent("50 labels · 3 × 8 per page with the 8 mm print margin · 3 pages");
    expect(screen.getByTestId("export-file")).toHaveTextContent("Jar-sheet-png.zip · 3 PNG files in one zip");

    await userEvent.selectOptions(screen.getByLabelText("Format"), "pdf");
    expect(screen.getByTestId("export-file")).toHaveTextContent("Jar-sheet.pdf · One PDF of 3 pages");
    // A PDF is drawn as vectors unless told otherwise: no JPEG quality to choose, and no resolution to be soft at.
    expect(screen.getByRole("switch", { name: "Vectors" })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByLabelText("Quality")).toBeNull();
    await userEvent.click(screen.getByRole("switch", { name: "Vectors" }));
    expect(screen.getByLabelText("Quality")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Paper"), "letter");
    expect(pixels()).toBe("2550 × 3300 px");

    await userEvent.click(screen.getByRole("button", { name: "96 DPI" }));
    expect(screen.getByText(/Under 150 DPI a printed sheet looks soft/)).toBeInTheDocument();
  });

  it("refuses a resolution the browser cannot draw", async () => {
    open();
    await choose("Print sheet");
    const dpi = screen.getByLabelText(/^Resolution/);
    await userEvent.clear(dpi);
    await userEvent.type(dpi, "1200{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(/too many pixels.*The most it can draw is \d+ DPI/);
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    expect(screen.getByTestId("export-estimate")).toHaveTextContent("—");
  });

  it("says a guess is a guess", async () => {
    estimate.mockResolvedValue({ bytes: 200_000, measured: false, width: 709, height: 354, preview: null });
    open();
    expect(await screen.findByText("roughly 200 KB")).toBeInTheDocument();
  });

  it("exports with the settings shown, saves the file and closes", async () => {
    const blob = new Blob(["x".repeat(2048)], { type: "image/jpeg" });
    run.mockResolvedValue({ blob, filename: "Jar.jpg", pages: 1 });
    const { onClose, notify } = open();
    await userEvent.selectOptions(screen.getByLabelText("Format"), "jpeg");
    fireEvent.change(screen.getByLabelText("Quality"), { target: { value: "75" } });
    fireEvent.blur(screen.getByLabelText("Quality"));
    await userEvent.click(screen.getByRole("button", { name: "150 DPI" }));
    await userEvent.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(run.mock.calls[0][1]).toMatchObject({ format: "jpeg", source: "composite", dpi: 150, quality: 75 });
    expect(saveBlob).toHaveBeenCalledWith(blob, "Jar.jpg");
    expect(notify).toHaveBeenCalledWith("success", "Exported Jar.jpg (2.05 KB).");
    // Next time the dialog opens as it was left.
    expect(JSON.parse(localStorage.getItem(EXPORT_SETTINGS_KEY)!)).toMatchObject({ format: "jpeg", dpi: 150, quality: 75 });
  });

  it("stays open and says why when the export fails", async () => {
    const { ExportError } = await import("../lib/export/render");
    run.mockRejectedValue(new ExportError("This browser cannot write WebP files."));
    const { onClose } = open();
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This browser cannot write WebP files.");
    expect(onClose).not.toHaveBeenCalled();
    expect(saveBlob).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
  });

  it("reopens with the last settings, but not on a selection that is gone", () => {
    localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify({ format: "jpeg", source: "selection", dpi: 150, quality: 60, transparent: true, paperId: "a4" }));
    open();
    expect(screen.getByRole("radio", { name: "Flattened composite" })).toBeChecked();
    expect(screen.getByLabelText("Format")).toHaveValue("jpeg");
    expect(screen.getByLabelText(/^Resolution/)).toHaveValue("150");
  });

  it("opened for one layer, exports just that layer under its own name", async () => {
    // File ▸ Export was last used on the print sheet: a quick export neither follows that nor changes it.
    localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify({ format: "png", source: "sheet", dpi: 300, quality: 90, transparent: true, paperId: "a4" }));
    run.mockResolvedValue({ blob: new Blob(["x"]), filename: "Product.jpg", pages: 1 });
    const { onClose } = open({ layerIds: ["t1"], only: { name: "Product", kind: "layer" } });
    expect(screen.getByRole("dialog", { name: "Quick export" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "What to export" })).toBeNull();
    expect(screen.getByTestId("export-only")).toHaveTextContent("Product");
    expect(screen.getByTestId("export-only")).toHaveTextContent("This layer on its own");
    expect(screen.getByTestId("export-file")).toHaveTextContent("Product.png");

    await userEvent.selectOptions(screen.getByLabelText("Format"), "jpeg");
    expect(screen.getByTestId("export-file")).toHaveTextContent("Product.jpg");
    await screen.findByText("≈ 90.0 KB");
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(run.mock.calls[0][0]).toMatchObject({ layerIds: ["t1"], only: { name: "Product" } });
    expect(run.mock.calls[0][1]).toMatchObject({ source: "selection", format: "jpeg" });
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "Product.jpg");
    // The format is remembered; what File ▸ Export exports is left as it was.
    expect(JSON.parse(localStorage.getItem(EXPORT_SETTINGS_KEY) ?? "{}")).toMatchObject({ format: "jpeg", source: "sheet" });
  });
});

describe("exporting a document with several artboards", () => {
  const runAll = vi.mocked(runArtboardExport);
  const front: LabelDesign = { ...design, id: "front", name: "Jar label", artboard: { documentId: "doc", name: "Front" } };
  const back: LabelDesign = { ...design, id: "back", name: "Jar label", width: 60, height: 40, elements: [], artboard: { documentId: "doc", name: "Back", copies: 3 } };
  const small: LabelDesign = { ...design, id: "small", name: "Jar label", width: 30, height: 15, artboard: { documentId: "doc", name: "Small", skip: true } };
  const openDoc = (over: Partial<ExportJob> = {}) => {
    const onArtboardOutput = vi.fn();
    const onClose = vi.fn();
    render(<ExportDialog job={job({ design: front, artboards: [front, back, small], ...over })} onClose={onClose} notify={vi.fn()} onArtboardOutput={onArtboardOutput} />);
    return { onArtboardOutput, onClose };
  };
  const tick = (name: string) => screen.getByRole("checkbox", { name: `Export ${name}` });
  const copies = (name: string) => screen.getByRole("spinbutton", { name: `Copies of ${name}` });

  beforeEach(() => {
    runAll.mockReset();
    runAll.mockResolvedValue({ blob: new Blob(["zip"]), filename: "Jar label-artboards-png.zip", pages: 4 });
  });

  it("lists the artboards as they were last set: ticked or not, and how many of each", () => {
    openDoc();
    expect(tick("Front")).toBeChecked();
    expect(tick("Back")).toBeChecked();
    expect(tick("Small")).not.toBeChecked();
    expect(copies("Front")).toHaveValue("1");
    expect(copies("Back")).toHaveValue("3");
    expect(copies("Small")).toBeDisabled();
    // One Front and three Backs: four pictures, zipped.
    expect(screen.getByTestId("export-file")).toHaveTextContent("Jar label-artboards-png.zip · 4 PNG files in one zip");
    // The size shown is the open artboard's.
    expect(pixels()).toBe("709 × 354 px");
    expect(screen.getByTestId("export-artboards")).toHaveTextContent("The preview and the size are of “Front”.");
  });

  it("exports the ticked artboards, each as many times as asked, and remembers the choice", async () => {
    const { onArtboardOutput, onClose } = openDoc();
    await userEvent.click(tick("Small"));
    fireEvent.change(copies("Small"), { target: { value: "2" } });
    fireEvent.blur(copies("Small"));
    await userEvent.click(tick("Front"));
    expect(onArtboardOutput.mock.calls).toEqual([
      ["small", { include: true, copies: 1 }],
      ["small", { include: true, copies: 2 }],
      ["front", { include: false, copies: 1 }],
    ]);
    expect(screen.getByTestId("export-file")).toHaveTextContent("5 PNG files in one zip");
    // The open artboard is no longer among them: the first chosen is measured instead.
    expect(pixels()).toBe("709 × 472 px");
    expect(screen.getByTestId("export-artboards")).toHaveTextContent("of “Back”");

    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(run).not.toHaveBeenCalled();
    const [documentName, parts] = runAll.mock.calls[0];
    expect(documentName).toBe("Jar label");
    expect(parts.map((p) => [p.stem, p.job.number])).toEqual([
      ["Jar label-Back-01", 1],
      ["Jar label-Back-02", 2],
      ["Jar label-Back-03", 3],
      ["Jar label-Small-01", 1],
      ["Jar label-Small-02", 2],
    ]);
    expect(vi.mocked(saveBlob)).toHaveBeenCalledWith(expect.any(Blob), "Jar label-artboards-png.zip");
  });

  it("writes one PDF, a page per copy", async () => {
    openDoc();
    await userEvent.selectOptions(screen.getByLabelText("Format"), "pdf");
    expect(screen.getByTestId("export-file")).toHaveTextContent("Jar label-artboards.pdf · One PDF of 4 pages");
  });

  it("can't export with every artboard unticked", async () => {
    openDoc();
    await userEvent.click(tick("Front"));
    await userEvent.click(tick("Back"));
    expect(pixels()).toBe("No artboard is chosen");
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
  });

  it("counts prints on the sheet, an artboard's own sheets each", async () => {
    openDoc();
    await choose("Print sheet");
    expect(screen.getByRole("spinbutton", { name: "Prints of Back" })).toHaveValue("3");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Prints of Front" }), { target: { value: "40" } });
    fireEvent.blur(screen.getByRole("spinbutton", { name: "Prints of Front" }));
    // 60 × 30 mm: 24 to an A4 sheet, so 40 Fronts are two sheets and 3 Backs one.
    expect(screen.getByTestId("export-file")).toHaveTextContent("3 PNG files in one zip");
    expect(screen.getByTestId("export-sheet")).toHaveTextContent(/^40 labels/);
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(runAll).toHaveBeenCalled());
    expect(runAll.mock.calls[0][1].map((p) => [p.stem, p.job.print.count])).toEqual([
      ["Jar label-Front-sheet", 40],
      ["Jar label-Back-sheet", 3],
    ]);
  });

  it("keeps a selection and slices to the open artboard", async () => {
    openDoc({ layerIds: ["t1"] });
    await choose("Selection");
    expect(screen.queryByRole("checkbox", { name: "Export Front" })).not.toBeInTheDocument();
    expect(screen.getByText(/A selection and slices are of the open artboard, “Front”, only/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(runAll).not.toHaveBeenCalled();
  });

  it("offers no artboards for a design that stands alone", () => {
    open();
    expect(screen.queryByRole("group", { name: "Artboards" })).not.toBeInTheDocument();
  });
});

describe("PDF/X-4", () => {
  const press = (findings: { severity: "error" | "warning" | "info"; code: string; message: string }[] = [], local: "granted" | "prompt" = "granted") => ({
    findings,
    page: { width: 82, height: 52 },
    bleed: 3,
    fromDieline: false,
    local,
  });
  const cmyk = BUILTIN_CONDITIONS[0];
  const proof = { intent: "relative" as const, blackPoint: true, paper: false };
  const openPress = (colour?: Partial<ExportColour>) => {
    const onChoose = vi.fn();
    const onLoad = vi.fn(async () => null);
    render(
      <ExportDialog
        job={job({ color: { condition: cmyk, settings: proof } })}
        onClose={vi.fn()}
        notify={vi.fn()}
        colour={{ conditions: BUILTIN_CONDITIONS, condition: cmyk, settings: proof, onChoose, onLoad, ...colour }}
      />
    );
    return { onChoose, onLoad };
  };
  const turnOn = async () => {
    await userEvent.selectOptions(screen.getByLabelText("Format"), "pdf");
    await userEvent.click(screen.getByRole("switch", { name: "PDF/X-4 (for the press)" }));
  };

  it("is offered for a PDF of the label, and takes the plainer PDF choices' place", async () => {
    openPress();
    expect(screen.queryByRole("switch", { name: "PDF/X-4 (for the press)" })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Format"), "pdf");
    expect(screen.getByRole("switch", { name: "Vectors" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "PDF/X-4" })).toBeNull();
    await userEvent.click(screen.getByRole("switch", { name: "PDF/X-4 (for the press)" }));
    const panel = screen.getByRole("group", { name: "PDF/X-4" });
    expect(within(panel).getByLabelText(/^Bleed/)).toHaveValue("3");
    expect(within(panel).getByRole("switch", { name: "Crop marks" })).toBeChecked();
    expect(within(panel).getByRole("switch", { name: "Registration marks" })).not.toBeChecked();
    expect(within(panel).getByRole("switch", { name: "Black as black ink only" })).toBeChecked();
    // It decides colour, vectors and the profile for itself.
    for (const name of ["Vectors", "Separations", "Embed colour profile"]) expect(screen.queryByRole("switch", { name })).toBeNull();
    expect(screen.queryByLabelText("Colour")).toBeNull();
    await waitFor(() => expect(lastSettings().pdfx.enabled).toBe(true));
    // A cut-out piece is no page for a press.
    await userEvent.click(screen.getByRole("switch", { name: "PDF/X-4 (for the press)" }));
    expect(screen.queryByRole("group", { name: "PDF/X-4" })).toBeNull();
  });

  it("sets the bleed, the marks and the black, and remembers them", async () => {
    openPress();
    await turnOn();
    const panel = screen.getByRole("group", { name: "PDF/X-4" });
    const bleed = within(panel).getByLabelText(/^Bleed/);
    await userEvent.clear(bleed);
    await userEvent.type(bleed, "5{Enter}");
    await userEvent.click(within(panel).getByRole("switch", { name: "Registration marks" }));
    await userEvent.click(within(panel).getByRole("switch", { name: "Colour bars" }));
    await userEvent.click(within(panel).getByRole("switch", { name: "Black as black ink only" }));
    await waitFor(() =>
      expect(lastSettings().pdfx).toEqual({ enabled: true, bleed: 5, marks: { crop: true, bleed: false, registration: true, colorBars: true }, markOffset: 2, pureBlack: false })
    );
    expect(JSON.parse(localStorage.getItem(EXPORT_SETTINGS_KEY) ?? "{}").pdfx).toMatchObject({ enabled: true, bleed: 5 });
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(run.mock.calls[0][1].pdfx).toMatchObject({ enabled: true, bleed: 5, pureBlack: false });
  });

  it("chooses the output profile, and loads one", async () => {
    const { onChoose, onLoad } = openPress();
    await turnOn();
    const profile = screen.getByLabelText("Output profile");
    expect(profile).toHaveValue(cmyk.id);
    // A built-in condition is a model, and is called one.
    expect(within(profile).getAllByRole("option").map((o) => o.textContent)).toEqual(BUILTIN_CONDITIONS.map((c) => `${c.name} (model)`));
    await userEvent.selectOptions(profile, BUILTIN_CONDITIONS[1].id);
    expect(onChoose).toHaveBeenCalledWith(BUILTIN_CONDITIONS[1].id);
    const file = new File([new Uint8Array(4)], "press.icc");
    await userEvent.upload(screen.getByLabelText("ICC profile file"), file);
    expect(onLoad).toHaveBeenCalledWith(file);
    // What went wrong with a profile is said where it was loaded.
    onLoad.mockResolvedValueOnce("This is not an ICC profile." as never);
    await userEvent.upload(screen.getByLabelText("ICC profile file"), file);
    expect(await screen.findByText("This is not an ICC profile.")).toBeInTheDocument();
  });

  it("exports with the print condition as it is now, not as it was when the dialog opened", async () => {
    const other = BUILTIN_CONDITIONS[1];
    openPress({ condition: other });
    await turnOn();
    await waitFor(() => expect(estimate.mock.calls[estimate.mock.calls.length - 1][0].color?.condition).toBe(other));
  });

  it("lists what the preflight found, and won't write a file with an error in it", async () => {
    estimate.mockImplementation(async () => ({
      bytes: 1000,
      measured: true,
      width: 709,
      height: 354,
      preview: null,
      vector: { vector: 2, raster: [], dropped: [] },
      press: press([
        { severity: "error", code: "ink-names", message: "Spot ink names are used twice: Gold." },
        { severity: "warning", code: "bleed", message: "Box stops at the cut." },
        { severity: "info", code: "fonts", message: "1 font embedded: Arial." },
      ]),
    }));
    openPress();
    await turnOn();
    const list = await screen.findByRole("list", { name: "Preflight" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => [li.getAttribute("data-severity"), li.textContent])).toEqual([
      ["error", "✕ Spot ink names are used twice: Gold."],
      ["warning", "⚠ Box stops at the cut."],
      ["info", "· 1 font embedded: Arial."],
    ]);
    expect(screen.getByTestId("export-preflight")).toHaveTextContent("page 82 × 52 mm, 3 mm bleed");
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();

    // Warnings and notes alone let it through.
    estimate.mockImplementation(async () => ({ bytes: 1000, measured: true, width: 709, height: 354, preview: null, press: press([{ severity: "warning", code: "bleed", message: "Box stops at the cut." }]) }));
    await userEvent.click(within(screen.getByRole("group", { name: "PDF/X-4" })).getByRole("switch", { name: "Bleed marks" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Export" })).toBeEnabled());
  });

  it("offers to read this computer's fonts where the browser would ask at export", async () => {
    estimate.mockImplementation(async () => ({
      bytes: 1000,
      measured: true,
      width: 709,
      height: 354,
      preview: null,
      press: press([{ severity: "info", code: "font-ask", message: "Arial is read from this computer’s fonts when you export." }], "prompt"),
    }));
    openPress();
    await turnOn();
    const calls = () => estimate.mock.calls.length;
    const button = await screen.findByRole("button", { name: "Read this computer’s fonts now" });
    const before = calls();
    await userEvent.click(button);
    // Read or refused, the estimate is made again with what is known now.
    await waitFor(() => expect(calls()).toBeGreaterThan(before));
  });

  it("gives a print sheet no bleed or marks of its own", async () => {
    openPress();
    await turnOn();
    await choose("Print sheet");
    const panel = screen.getByRole("group", { name: "PDF/X-4" });
    expect(within(panel).queryByLabelText(/^Bleed/)).toBeNull();
    expect(within(panel).queryByRole("switch", { name: "Crop marks" })).toBeNull();
    expect(within(panel).getByText(/trimmed at the paper’s edge/)).toBeInTheDocument();
    // A selection is artwork only: the standard is not offered for it.
    await choose("Flattened composite");
    expect(screen.getByRole("switch", { name: "PDF/X-4 (for the press)" })).toBeChecked();
  });
});
