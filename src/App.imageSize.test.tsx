import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, LabelDesign, LabelElement } from "./types";

/**
 * Image ▸ Image Size and Image ▸ Canvas Size in the editor. The arithmetic
 * is covered by lib/imageSize's tests; here, that the dialogs show it, keep
 * it, and apply it to the design as one undo step.
 */

const text = (): LabelElement =>
  ({
    id: "t",
    type: "text",
    name: "Title",
    x: 10,
    y: 10,
    width: 40,
    height: 10,
    rotation: 0,
    visible: true,
    text: "Lime",
    typography: { fontFamily: "Arial", fontSize: 12, fontWeight: 400, italic: false, underline: false, color: "#000000", align: "left", verticalAlign: "top", letterSpacing: 0, lineHeight: 1.2, textTransform: "none" },
  }) as LabelElement;

const seed = (extra: Partial<LabelDesign> = {}) => {
  const design: LabelDesign = {
    id: "d1",
    name: "Sizes",
    width: 100,
    height: 50,
    unit: "mm",
    background: "#ffffff",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    fonts: [],
    elements: [text()],
    ...extra,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
};

const saved = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState).designs[0];
const openMenu = async (...path: (string | RegExp)[]) => {
  for (const name of path) await userEvent.click(await screen.findByRole("menuitem", { name }));
};
const dialog = (name: string) => screen.findByRole("dialog", { name });
/** A number field by its label; the unit it shows sits in the label after it. */
const field = (d: HTMLElement, label: string) =>
  within(d).getByLabelText(new RegExp(`^${label}\\s*(mm|cm|in|pt|px|%|ppi|px/cm)?$`)) as HTMLInputElement;
const type = async (input: HTMLInputElement, value: string) => {
  await userEvent.clear(input);
  // Enter commits a number field (and, in a dialog, doesn't press OK).
  await userEvent.type(input, `${value}{Enter}`);
};
const ok = (d: HTMLElement) => within(d).getByRole("button", { name: /^OK$|Resampling/ });

describe("Image Size", () => {
  it("opens from the Image menu and Ctrl+Alt+I, showing pixels, print size and resolution together", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Image Size…/);
    let d = await dialog("Image Size");
    expect(field(d, "Pixel width").value).toBe("1181");
    expect(field(d, "Pixel height").value).toBe("591");
    expect(field(d, "Print width").value).toBe("100");
    expect(field(d, "Resolution").value).toBe("300");
    expect(within(d).getByText(/Now: 1181 × 591 px · 100 × 50 mm at 300 ppi/)).toBeInTheDocument();
    await userEvent.click(within(d).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Image Size" })).toBeNull());

    fireEvent.keyDown(window, { key: "i", code: "KeyI", ctrlKey: true, altKey: true });
    d = await dialog("Image Size");
    expect(d).toBeInTheDocument();
  });

  it("resampling to a higher resolution keeps the print size and adds pixels", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Image Size…/);
    const d = await dialog("Image Size");
    await type(field(d, "Resolution"), "600");
    expect(field(d, "Pixel width").value).toBe("2362");
    expect(field(d, "Print width").value).toBe("100");
    expect(within(d).getByText(/After: 2362 × 1181 px · 100 × 50 mm at 600 ppi/)).toBeInTheDocument();
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved().resolution).toBe(600));
    expect(saved()).toMatchObject({ width: 100, height: 50 });
    expect((saved().elements[0] as Extract<LabelElement, { type: "text" }>).typography.fontSize).toBe(12);
  });

  it("without resampling, the pixels stay and a new resolution changes the print size — the artwork with it", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Image Size…/);
    const d = await dialog("Image Size");
    await userEvent.click(within(d).getByRole("switch", { name: "Resample" }));
    expect(within(d).queryByLabelText("Pixel width")).toBeNull();
    expect(within(d).getByTestId("fixed-pixels")).toHaveTextContent("1181 × 591 px");
    await type(field(d, "Resolution"), "600");
    expect(field(d, "Print width").value).toBe("50");
    expect(field(d, "Print height").value).toBe("25");
    expect(within(d).getByTestId("fixed-pixels")).toHaveTextContent("1181 × 591 px");
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved()).toMatchObject({ width: 50, height: 25, resolution: 600 }));
    const t = saved().elements[0] as Extract<LabelElement, { type: "text" }>;
    expect(t).toMatchObject({ x: 5, y: 5, width: 20, height: 5 });
    expect(t.typography.fontSize).toBe(6);
  });

  it("takes print sizes in inches: 5 in at 300 ppi is 1500 px, and the height follows", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Image Size…/);
    const d = await dialog("Image Size");
    await userEvent.selectOptions(within(d).getByLabelText("Print unit"), "in");
    await type(field(d, "Print width"), "5");
    expect(field(d, "Pixel width").value).toBe("1500");
    expect(field(d, "Print height").value).toBe("2.5");
    expect(field(d, "Pixel height").value).toBe("750");
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved().width).toBeCloseTo(127, 6));
    expect(saved().height).toBeCloseTo(63.5, 6);
  });

  it("unlinked, width and height change on their own", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Image Size…/);
    const d = await dialog("Image Size");
    const link = within(d).getByRole("button", { name: /keep their proportions/ });
    expect(link).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(link);
    await type(field(d, "Pixel height"), "1000");
    expect(field(d, "Pixel width").value).toBe("1181");
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved().height).toBeCloseTo((1000 / 300) * 25.4, 6));
    expect(saved().width).toBe(100);
  });

  it("won't apply what can't be printed, and says why", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Image Size…/);
    const d = await dialog("Image Size");
    await type(field(d, "Resolution"), "5");
    expect(within(d).getByRole("alert")).toHaveTextContent(/between 10 and 2400/);
    expect(ok(d)).toBeDisabled();
  });

  it("is one undo step", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Image Size…/);
    const d = await dialog("Image Size");
    await type(field(d, "Print width"), "200");
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved().width).toBe(200));
    fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => expect(saved().width).toBe(100));
    expect(saved().elements[0]).toMatchObject({ x: 10, width: 40 });
  });

  it("Export starts at the resolution the design was given", async () => {
    seed({ resolution: 450 });
    render(<App />);
    await openMenu("File", /^Export image or PDF…/);
    const d = await screen.findByRole("dialog", { name: /Export/ });
    await waitFor(() => expect((within(d).getByLabelText(/^Resolution|^DPI/) as HTMLInputElement).value).toBe("450"));
  });
});

describe("Canvas Size", () => {
  it("opens from the Image menu and Ctrl+Alt+C; grows about the centre by default, the artwork staying put", async () => {
    seed();
    render(<App />);
    fireEvent.keyDown(window, { key: "c", code: "KeyC", ctrlKey: true, altKey: true });
    const d = await dialog("Canvas Size");
    expect(within(d).getByRole("radio", { name: "Anchor centre" })).toHaveAttribute("aria-checked", "true");
    await type(field(d, "Width"), "120");
    await type(field(d, "Height"), "70");
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved()).toMatchObject({ width: 120, height: 70 }));
    // 10 mm added on each side: the text is 10 mm further from the edges, its size unchanged.
    expect(saved().elements[0]).toMatchObject({ x: 20, y: 20, width: 40, height: 10 });
  });

  it("anchored top-left, the label grows right and down only", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Canvas Size…/);
    const d = await dialog("Canvas Size");
    await userEvent.click(within(d).getByRole("radio", { name: "Anchor top left" }));
    await type(field(d, "Width"), "150");
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved().width).toBe(150));
    expect(saved().elements[0]).toMatchObject({ x: 10, y: 10 });
  });

  it("takes pixels at the document's resolution, and relative sizes", async () => {
    seed({ resolution: 300 });
    render(<App />);
    await openMenu("Image", /^Canvas Size…/);
    let d = await dialog("Canvas Size");
    await userEvent.selectOptions(within(d).getByLabelText("Unit"), "px");
    expect(field(d, "Width").value).toBe("1181");
    await type(field(d, "Width"), "1200");
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved().width).toBeCloseTo(101.6, 3));

    await openMenu("Image", /^Canvas Size…/);
    d = await dialog("Canvas Size");
    await userEvent.selectOptions(within(d).getByLabelText("Unit"), "mm");
    await userEvent.click(within(d).getByRole("switch", { name: "Relative" }));
    expect(field(d, "Height").value).toBe("0");
    await type(field(d, "Height"), "10");
    await userEvent.click(ok(d));
    await waitFor(() => expect(saved().height).toBe(60));
  });

  it("offers to delete cropped pixels only when shrinking, and refuses a size that's too small", async () => {
    seed();
    render(<App />);
    await openMenu("Image", /^Canvas Size…/);
    const d = await dialog("Canvas Size");
    expect(within(d).queryByRole("switch", { name: "Delete cropped pixels" })).toBeNull();
    await type(field(d, "Width"), "80");
    expect(within(d).getByRole("switch", { name: "Delete cropped pixels" })).toBeInTheDocument();
    await type(field(d, "Width"), "0.5");
    expect(within(d).getByRole("alert")).toHaveTextContent(/between 1 and 2000/);
    expect(ok(d)).toBeDisabled();
  });
});
