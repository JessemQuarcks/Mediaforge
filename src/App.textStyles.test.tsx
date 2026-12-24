import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { DEFAULT_TYPOGRAPHY } from "./lib/defaults";
import type { AppState, LabelDesign, LabelElement, TextElement, TextStyles, Typography } from "./types";

/** Window ▸ Styles, the style pickers in Character and Paragraph, the paragraph controls, and Window ▸ Glyphs. */

vi.setConfig({ testTimeout: 60_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const savedDesign = () => saved()!.designs[0];
const savedText = (id: string) => savedDesign().elements.find((e) => e.id === id) as TextElement;

const text = (id: string, name: string, words: string, typography: Partial<Typography> = {}, extra: Partial<TextElement> = {}): LabelElement =>
  ({
    id,
    type: "text",
    name,
    x: 5,
    y: 5,
    width: 60,
    height: 20,
    rotation: 0,
    visible: true,
    text: words,
    typography: { ...DEFAULT_TYPOGRAPHY, ...typography },
    ...extra,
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
    elements: [text("t1", "Title", "Lemon curd"), text("t2", "Body", "Ingredients: sugar, butter, eggs, lemons")],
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

const select = (name: string) => userEvent.click(screen.getByRole("button", { name: `Select ${name}` }));

/** The Properties panel, where the selected layer's settings are. */
const props = () => within(screen.getByRole("region", { name: "Properties panel" }));
const category = (name: string) => userEvent.click(props().getByRole("tab", { name }));

/** A number field, by the start of its label (its unit follows), typed into and left. */
const setNumber = (scope: ReturnType<typeof within>, label: string, value: string) => {
  const field = scope.getByRole("spinbutton", { name: new RegExp(`^${label}`) });
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};

/** Window ▸ Styles, brought forward from a style picker's link (it starts as a folded tab behind Character). */
const stylesPanel = async () => {
  if (!screen.queryByTestId("styles-panel")) await userEvent.click(props().getAllByRole("button", { name: "Styles panel" })[0]);
  return within(await screen.findByTestId("styles-panel"));
};

const body: TextStyles = {
  paragraph: [{ id: "body", name: "Body copy", props: { fontFamily: "Georgia, serif", fontSize: 8, lineHeight: 1.3, align: "justify", hyphenate: true } }],
  character: [{ id: "em", name: "Emphasis", props: { italic: true, color: "#990000" } }],
};

afterEach(() => localStorage.clear());

describe("Window ▸ Styles", () => {
  it("makes a paragraph style from the selected layer, names it, and applies it to another", async () => {
    start();
    await select("Title");
    await category("Character");
    // The layer's own settings first, then a style made from them.
    setNumber(props(), "Size", "14");
    await waitFor(() => expect(savedText("t1").typography.fontSize).toBe(14));
    await category("Paragraph");
    await userEvent.selectOptions(props().getByLabelText("Paragraph style"), "New style from this layer…");

    const dialog = within(await screen.findByRole("dialog", { name: "Paragraph Style Options" }));
    const name = dialog.getByLabelText("Style name");
    await userEvent.clear(name);
    await userEvent.type(name, "Heading");
    await userEvent.click(dialog.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(savedDesign().textStyles?.paragraph[0].name).toBe("Heading"));
    const id = savedDesign().textStyles!.paragraph[0].id;
    expect(savedDesign().textStyles!.paragraph[0].props.fontSize).toBe(14);
    expect(savedText("t1").paragraphStyle).toBe(id);

    // Applied to the other layer from the Styles panel: it takes the size.
    await select("Body");
    await category("Paragraph");
    const panel = await stylesPanel();
    await userEvent.click(panel.getByRole("button", { name: /Heading/ }));
    await waitFor(() => expect(savedText("t2").paragraphStyle).toBe(id));
    expect(savedText("t2").typography.fontSize).toBe(14);
    // Both layers are counted.
    expect(panel.getByTitle("2 layers use it: click to select them")).toBeInTheDocument();
  });

  it("changes every layer in a style when the style changes, keeping each layer's overrides", async () => {
    start({
      textStyles: body,
      elements: [
        text("t1", "Title", "Lemon curd", { ...body.paragraph[0].props }, { paragraphStyle: "body" }),
        // Its own size: an override.
        text("t2", "Body", "Sugar", { ...body.paragraph[0].props, fontSize: 12 }, { paragraphStyle: "body" }),
      ],
    });
    await select("Body");
    await category("Paragraph");
    // The picker shows the override.
    expect(props().getByLabelText("overridden")).toBeInTheDocument();
    await userEvent.click(props().getByRole("button", { name: "Style options…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Paragraph Style Options" }));
    expect(dialog.getByText("OK changes the 2 layers in this style (keeping what each has overridden).")).toBeInTheDocument();
    await userEvent.selectOptions(dialog.getByLabelText("Font"), dialog.getByRole("option", { name: /Courier/ }));
    setNumber(dialog, "Size", "9");
    await userEvent.click(dialog.getByRole("button", { name: "OK" }));

    await waitFor(() => expect(savedText("t1").typography.fontFamily).toMatch(/Courier/));
    expect(savedText("t1").typography.fontSize).toBe(9);
    expect(savedText("t2").typography.fontFamily).toMatch(/Courier/);
    // The override stands.
    expect(savedText("t2").typography.fontSize).toBe(12);

    // Clear overrides puts it back to the style.
    await userEvent.click(props().getByRole("button", { name: "Clear overrides" }));
    await waitFor(() => expect(savedText("t2").typography.fontSize).toBe(9));
    expect(props().queryByLabelText("overridden")).toBeNull();
  });

  it("sets a character style over the paragraph style, and deletes a style without changing how its layers look", async () => {
    start({ textStyles: body, elements: [text("t1", "Title", "Lemon curd", { ...body.paragraph[0].props }, { paragraphStyle: "body" })] });
    await select("Title");
    await category("Character");
    await userEvent.selectOptions(props().getByLabelText("Character style"), "Emphasis");
    await waitFor(() => expect(savedText("t1").characterStyle).toBe("em"));
    expect(savedText("t1").typography).toMatchObject({ italic: true, color: "#990000", fontFamily: "Georgia, serif" });

    const panel = await stylesPanel();
    await userEvent.click(panel.getByRole("button", { name: /Emphasis/ }));
    await userEvent.click(within(panel.getByRole("region", { name: "Character styles" })).getByRole("button", { name: /Delete style/ }));
    await waitFor(() => expect(savedDesign().textStyles?.character ?? []).toHaveLength(0));
    expect(savedText("t1").characterStyle).toBeUndefined();
    expect(savedText("t1").typography.italic).toBe(true);
  });

  it("undoes a style change, on every layer, in one step", async () => {
    start({ textStyles: body, elements: [text("t1", "Title", "a", { ...body.paragraph[0].props }, { paragraphStyle: "body" }), text("t2", "Body", "b", { ...body.paragraph[0].props }, { paragraphStyle: "body" })] });
    await select("Title");
    await category("Paragraph");
    await userEvent.click(props().getByRole("button", { name: "Style options…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Paragraph Style Options" }));
    setNumber(dialog, "Size", "20");
    await userEvent.click(dialog.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(savedText("t2").typography.fontSize).toBe(20));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(await screen.findByRole("menuitem", { name: /^Undo Edit style/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(savedText("t2").typography.fontSize).toBe(8));
    expect(savedText("t1").typography.fontSize).toBe(8);
    expect(savedDesign().textStyles!.paragraph[0].props.fontSize).toBe(8);
  });
});

describe("Paragraph controls", () => {
  it("justifies with the last line centred, hyphenates, and sets word spacing", async () => {
    start();
    await select("Body");
    await category("Paragraph");
    await userEvent.click(props().getByRole("button", { name: "Justify, last line centred" }));
    await waitFor(() => expect(savedText("t2").typography).toMatchObject({ align: "justify", alignLast: "center" }));
    await userEvent.click(props().getByRole("button", { name: "Align left" }));
    await waitFor(() => expect(savedText("t2").typography.align).toBe("left"));
    expect(savedText("t2").typography).not.toHaveProperty("alignLast");

    await userEvent.click(props().getByRole("switch", { name: "Hyphenate" }));
    await waitFor(() => expect(savedText("t2").typography.hyphenate).toBe(true));
    setNumber(props(), "Words with at least", "8");
    await waitFor(() => expect(savedText("t2").typography.hyphenMinWord).toBe(8));
    // The stored words never carry the breaks.
    expect(savedText("t2").text).toBe("Ingredients: sugar, butter, eggs, lemons");
    await waitFor(() => expect(document.querySelector('[data-label-surface] [data-text-layer="t2"]')?.textContent).toContain("­"));

    setNumber(props(), "Word spacing", "120");
    await waitFor(() => expect(savedText("t2").typography.wordSpacing).toBe(120));
  });

  it("sets tab stops, and Tab types a tab in the Content field once there are some", async () => {
    start();
    await select("Body");
    await category("Paragraph");
    const tabs = within(props().getByTestId("tab-stops"));
    await userEvent.click(tabs.getByRole("button", { name: "Add tab stop" }));
    await waitFor(() => expect(savedText("t2").typography.tabs).toEqual([{ position: 36, align: "left" }]));
    const stop = within(props().getByTestId("tab-stop"));
    await userEvent.click(stop.getByRole("button", { name: "Right" }));
    await userEvent.click(stop.getByRole("button", { name: "Fill the space with “.”" }));
    await waitFor(() => expect(savedText("t2").typography.tabs).toEqual([{ position: 36, align: "right", leader: "." }]));

    await category("Text");
    const content = props().getByLabelText("Content") as HTMLTextAreaElement;
    await userEvent.clear(content);
    await userEvent.type(content, "Sugar");
    await userEvent.keyboard("{Tab}");
    await userEvent.type(content, "12 g");
    await waitFor(() => expect(savedText("t2").text).toBe("Sugar\t12 g"));
    // On the canvas: the tab is a space with its dot leader.
    await waitFor(() => expect(document.querySelector('[data-label-surface] [data-text-layer="t2"] [data-tab]')).not.toBeNull());
  });
});

describe("Window ▸ Glyphs", () => {
  it("puts a glyph where the cursor was in the Content field, and remembers it", async () => {
    start();
    await select("Title");
    await category("Text");
    const content = props().getByLabelText("Content") as HTMLTextAreaElement;
    content.focus();
    content.setSelectionRange(5, 5);
    fireEvent.select(content); // NOSONAR: fireEvent is synchronous
    await menu("Window", "Glyphs");
    const panel = within(await screen.findByTestId("glyphs-panel"));
    expect(panel.getByText(/put it into “Title”/)).toBeInTheDocument();
    await userEvent.selectOptions(panel.getByLabelText("Show"), "Symbols");
    await userEvent.click(panel.getByRole("gridcell", { name: /estimated sign/ }));
    await waitFor(() => expect(savedText("t1").text).toBe("Lemon℮ curd"));
    // And it is first among the recent ones.
    await userEvent.selectOptions(panel.getByLabelText("Show"), "Recently used");
    expect(panel.getAllByRole("gridcell")[0]).toHaveAccessibleName(/estimated sign/);
  });

  it("finds glyphs by name or code", async () => {
    start();
    await menu("Window", "Glyphs");
    const panel = within(await screen.findByTestId("glyphs-panel"));
    await userEvent.type(panel.getByLabelText("Search"), "em dash");
    expect(panel.getAllByRole("gridcell").map((c) => c.textContent)).toEqual(["—"]);
    await userEvent.clear(panel.getByLabelText("Search"));
    await userEvent.type(panel.getByLabelText("Search"), "U+00BD");
    expect(panel.getAllByRole("gridcell").map((c) => c.textContent)).toEqual(["½"]);
  });
});
