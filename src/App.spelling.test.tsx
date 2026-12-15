import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { DEFAULT_TYPOGRAPHY } from "./lib/defaults";
import { USER_DICTIONARY_KEY } from "./lib/spelling/userDictionary";
import type { AppState, LabelDesign, LabelElement, NumberElement, TextElement } from "./types";

/**
 * Spell check through the real editor, against the real dictionaries: the
 * underlines on the canvas, the Spelling panel's walk through the document,
 * every fix, the custom dictionary, and the per-design settings.
 *
 * jsdom has no custom highlights, so a stand-in registry records the ranges
 * the editor underlines; there is no worker either, so the dictionaries load
 * on the page — read from the packages the app ships them from.
 */

vi.mock("./lib/spelling/dictionaries", async (original) => ({
  ...(await original<typeof import("./lib/spelling/dictionaries")>()),
  fetchDictionary: async (urls: { aff: string; dic: string }) => ({
    aff: readFileSync(resolve(process.cwd(), `.${urls.aff}`), "utf8"),
    dic: readFileSync(resolve(process.cwd(), `.${urls.dic}`), "utf8"),
  }),
}));

class FakeHighlight {
  ranges: Range[];
  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}
let highlights: Map<string, FakeHighlight>;
beforeEach(() => {
  highlights = new Map();
  const g = globalThis as unknown as { CSS?: Record<string, unknown>; Highlight?: unknown };
  g.CSS = { ...(g.CSS ?? {}), highlights, escape: (s: string) => s };
  g.Highlight = FakeHighlight;
});
afterEach(() => {
  const g = globalThis as unknown as { CSS?: Record<string, unknown>; Highlight?: unknown };
  delete g.Highlight;
  if (g.CSS) delete g.CSS.highlights;
});

/** The words underlined on the canvas, and the one marked as current. */
const underlined = () => (highlights.get("label-spelling")?.ranges ?? []).map((r) => r.toString());
const marked = () => (highlights.get("label-spelling-current")?.ranges ?? []).map((r) => r.toString());

const typo = (extra: Partial<TextElement["typography"]> = {}) => ({ ...DEFAULT_TYPOGRAPHY, ...extra });
const text = (id: string, name: string, t: string, x: number, y: number, extra: Partial<TextElement> = {}): TextElement => ({
  id,
  type: "text",
  name,
  x,
  y,
  width: 80,
  height: 10,
  rotation: 0,
  visible: true,
  text: t,
  typography: typo(),
  ...extra,
});
const serial = (prefix: string): NumberElement => ({
  id: "n1",
  type: "number",
  name: "Batch",
  x: 5,
  y: 45,
  width: 30,
  height: 8,
  rotation: 0,
  visible: true,
  prefix,
  suffix: "",
  padTo: 4,
  typography: typo(),
});

const HEADLINE = text("t1", "Headline", "Acmee Orgnic Honey", 5, 5);
const BODY = text("t2", "Body", "Raw honey from teh hills. Recieve 10% off 500g jars at www.acme.co", 5, 20);

const design = (elements: LabelElement[], extra: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d1",
  name: "Honey",
  width: 100,
  height: 60,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  fonts: [],
  elements,
  spelling: { language: "en-US" },
  ...extra,
});

const seed = (designs: LabelDesign[]) => {
  const state: AppState = { version: 1, designs, activeId: designs[0].id, print: { startNumber: 1, count: 1, gap: 2 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;
const savedDesign = (i = 0) => saved().designs[i];
const savedText = (id: string) => (savedDesign().elements.find((e) => e.id === id) as TextElement).text;

const panel = () => screen.getByRole("region", { name: "Spelling panel" });
const status = () => within(panel()).getByRole("status", { name: "Spelling status" });
const card = () => within(panel()).getByRole("region", { name: "Misspelled word" });
const button = (name: string | RegExp) => within(card()).getByRole("button", { name });
const content = () => screen.queryByRole("textbox", { name: "Content" }) as HTMLTextAreaElement | null;

/** The editor, its Spelling panel open, once the dictionary has answered. */
const setup = async (designs: LabelDesign[] = [design([HEADLINE, BODY])]) => {
  seed(designs);
  render(<App />);
  await userEvent.click(screen.getByRole("button", { name: "Expand Spelling panel" }));
  await waitFor(() => expect(status()).toHaveTextContent(/to review|No spelling/), { timeout: 15000 });
};

/** The panel's word, once it is on `word`. */
const on = async (word: string) => waitFor(() => expect(within(card()).getByTestId("spelling-context").querySelector("mark")?.textContent).toBe(word));

describe("underlines on the canvas", () => {
  it("underline every word the dictionary doesn't know — and nothing in a code, size or address", async () => {
    await setup();
    expect(status()).toHaveTextContent("4 words to review in 2 layers.");
    expect(underlined()).toEqual(["Acmee", "Orgnic", "teh", "Recieve"]);
    // Only on the canvas: thumbnails and the navigator draw the same words, untouched.
    const ranges = highlights.get("label-spelling")!.ranges;
    expect(ranges.every((r) => r.startContainer.parentElement?.closest(".canvas-viewport [data-label-surface]"))).toBe(true);
  }, 20000);

  it("find the words however the layer draws them: a serial number's prefix, type on a path in capitals", async () => {
    const onPath = text("t3", "Arc", "pure wildflowr honey", 5, 30, {
      typography: typo({ textTransform: "uppercase" }),
      textPath: { path: { subpaths: [{ closed: false, op: "combine", points: [{ x: 0, y: 1 }, { x: 0.5, y: 0 }, { x: 1, y: 1 }] }] } },
    });
    await setup([design([serial("Bacth "), onPath])]);
    expect(status()).toHaveTextContent("2 words to review in 2 layers.");
    await waitFor(() => expect(underlined()).toEqual(["Bacth"]));
    // Type on a path is SVG text, underlined along the path by the editor itself (jsdom lays out no SVG text to draw it on);
    // its word is found all the same, through the capitals the type style draws it in.
    await userEvent.click(within(panel()).getByRole("button", { name: "Check whole document" }));
    // The arc is higher on the label than the serial number: it comes first.
    await on("wildflowr");
    expect(within(card()).getByTestId("spelling-layer")).toHaveTextContent("Arc");
    await userEvent.click(within(card()).getByRole("button", { name: "Skip" }));
    await on("Bacth");
    expect(within(card()).getByTestId("spelling-layer")).toHaveTextContent("Batch (prefix)");
  }, 20000);

  it("go when spell check is turned off for the design, and the setting is kept with it", async () => {
    await setup();
    await userEvent.click(within(panel()).getByRole("checkbox", { name: "Check spelling in this design" }));
    await waitFor(() => expect(highlights.has("label-spelling")).toBe(false));
    expect(status()).toHaveTextContent("Spell check is off for this design.");
    await waitFor(() => expect(savedDesign().spelling?.enabled).toBe(false));
    expect(within(panel()).queryByRole("button", { name: "Check whole document" })).toBeNull();
    // Back on, and back again after a reload.
    await userEvent.click(within(panel()).getByRole("checkbox", { name: "Check spelling in this design" }));
    await waitFor(() => expect(underlined()).toHaveLength(4));
    await waitFor(() => expect(savedDesign().spelling?.enabled).toBe(true));
    cleanup();
    highlights.clear();
    render(<App />);
    await waitFor(() => expect(underlined()).toHaveLength(4), { timeout: 15000 });
  }, 30000);

  it("are each design's own: one off, another on", async () => {
    const other = { ...design([text("x", "Other", "Speling here", 5, 5)]), id: "d2", name: "Other", spelling: { enabled: false } };
    await setup([design([HEADLINE]), other]);
    expect(underlined()).toEqual(["Acmee", "Orgnic"]);
    await userEvent.click(screen.getByRole("tab", { name: /Other/ }));
    await waitFor(() => expect(status()).toHaveTextContent("off"));
    expect(highlights.has("label-spelling")).toBe(false);
  }, 20000);
});

describe("Check whole document", () => {
  it("walks from layer to layer, selecting each, with the word marked on the canvas", async () => {
    await setup();
    await userEvent.click(within(panel()).getByRole("button", { name: "Check whole document" }));
    await on("Acmee");
    expect(within(card()).getByTestId("spelling-layer")).toHaveTextContent("Headline");
    expect(within(card()).getByTestId("spelling-position")).toHaveTextContent("1 of 4");
    await waitFor(() => expect(marked()).toEqual(["Acmee"]));
    // The layer is selected: Properties shows its words.
    await waitFor(() => expect(content()?.value).toBe(HEADLINE.text));
    await userEvent.click(button("Skip"));
    await on("Orgnic");
    await userEvent.click(button("Skip"));
    await on("teh");
    // On to the next layer, which is selected in turn.
    expect(within(card()).getByTestId("spelling-layer")).toHaveTextContent("Body");
    await waitFor(() => expect(content()?.value).toBe(BODY.text));
    await userEvent.click(button("Previous word"));
    await on("Orgnic");
    await waitFor(() => expect(content()?.value).toBe(HEADLINE.text));
  }, 20000);

  it("clicking a suggestion changes the word in the layer, as one undo step, and moves on", async () => {
    await setup();
    await userEvent.click(within(panel()).getByRole("button", { name: "Check whole document" }));
    await userEvent.click(button("Skip"));
    await on("Orgnic");
    await userEvent.click(within(within(card()).getByRole("group", { name: "Suggestions" })).getByRole("button", { name: "Organic" }));
    await waitFor(() => expect(savedText("t1")).toBe("Acmee Organic Honey"));
    await on("teh");
    expect(underlined()).not.toContain("Orgnic");
    fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => expect(savedText("t1")).toBe("Acmee Orgnic Honey"));
  }, 20000);

  it("changes to what is typed, and Change all changes every one in its own capitals", async () => {
    const layers = [text("a", "A", "Teh start, teh middle", 5, 5), text("b", "B", "TEH END and teh rest", 5, 20)];
    await setup([design(layers)]);
    await userEvent.click(within(panel()).getByRole("button", { name: "Check whole document" }));
    await on("Teh");
    const field = within(card()).getByLabelText("Change to");
    // The best suggestion is ready to go — written the way the word was.
    await waitFor(() => expect(String((field as HTMLInputElement).value)).toMatch(/^[A-Z]/));
    await userEvent.clear(field);
    await userEvent.type(field, "the");
    await userEvent.click(button("All"));
    await waitFor(() => expect(savedText("a")).toBe("The start, the middle"));
    expect(savedText("b")).toBe("THE END and the rest");
    expect(await screen.findByText(/Changed 4 words to “the”/)).toBeInTheDocument();
    expect(underlined()).toEqual([]);
  }, 20000);

  it("Ignore stops flagging the word in this design only; Add to dictionary in every design", async () => {
    await setup();
    await userEvent.click(within(panel()).getByRole("button", { name: "Check whole document" }));
    await on("Acmee");
    await userEvent.click(button("Add to dictionary"));
    await on("Orgnic");
    expect(JSON.parse(localStorage.getItem(USER_DICTIONARY_KEY) ?? "{}").words).toEqual(["Acmee"]);
    await userEvent.click(button("Skip"));
    await on("teh");
    await userEvent.click(button("Ignore"));
    await on("Recieve");
    await waitFor(() => expect(savedDesign().spelling?.ignored).toEqual(["teh"]));
    // The word the panel is on is marked, the rest underlined.
    expect(underlined()).toEqual(["Orgnic"]);
    expect(marked()).toEqual(["Recieve"]);
    // The lists say so, and taking a word off brings its underline back.
    await userEvent.click(screen.getByText(/^Ignored in this design \(1\)/));
    await userEvent.click(within(screen.getByRole("list", { name: "Ignored in this design" })).getByRole("button", { name: "Remove teh" }));
    // The walk was on its place, so it is the marked word again.
    await waitFor(() => expect([...underlined(), ...marked()]).toContain("teh"));
  }, 20000);

  it("says so at the end, with the skipped words still underlined", async () => {
    await setup([design([text("a", "A", "honey teh", 5, 5)])]);
    await userEvent.click(within(panel()).getByRole("button", { name: "Check whole document" }));
    await on("teh");
    await userEvent.click(button("Skip"));
    expect(await within(panel()).findByRole("status", { name: "Spell check finished" })).toHaveTextContent("End of the document. 1 skipped word is still underlined.");
    expect(underlined()).toEqual(["teh"]);
  }, 20000);

  it("picking a layer shows its first wrong word", async () => {
    await setup();
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Body" }));
    await on("teh");
  }, 20000);

  it("is Edit ▸ Check spelling…, and with nothing wrong, says so", async () => {
    seed([design([text("a", "A", "Raw honey from the hills", 5, 5)])]);
    render(<App />);
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Check spelling…/ }));
    await waitFor(() => expect(status()).toHaveTextContent("No spelling problems."), { timeout: 15000 });
    await userEvent.click(within(panel()).getByRole("button", { name: "Check whole document" }));
    expect(await screen.findByText("No spelling problems in this design.")).toBeInTheDocument();
  }, 20000);
});

describe("languages", () => {
  it("checks against the language picked for the design", async () => {
    await setup([design([text("a", "A", "The colour of honey", 5, 5)])]);
    expect(underlined()).toEqual(["colour"]);
    await userEvent.selectOptions(within(panel()).getByLabelText("Spelling language"), "en-GB");
    await waitFor(() => expect(status()).toHaveTextContent("No spelling problems."), { timeout: 15000 });
    await waitFor(() => expect(savedDesign().spelling?.language).toBe("en-GB"));
  }, 30000);
});

describe("the custom dictionary", () => {
  it("takes words typed or pasted, removes them, and leaves CAPITALS alone when asked", async () => {
    await setup([design([text("a", "A", "Zephyrine honey by Acmee, SKUX blend", 5, 5)])]);
    expect(underlined()).toEqual(["Zephyrine", "Acmee", "SKUX"]);
    await userEvent.click(screen.getByText(/^Custom dictionary \(0\)/));
    await userEvent.type(within(panel()).getByLabelText("Add words to the custom dictionary"), "Zephyrine, acmee{Enter}");
    await waitFor(() => expect(underlined()).toEqual(["SKUX"]));
    expect(within(screen.getByRole("list", { name: "Custom dictionary" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["acmee", "Zephyrine"]);
    await userEvent.click(within(panel()).getByRole("checkbox", { name: "Ignore words in CAPITALS (all designs)" }));
    await waitFor(() => expect(underlined()).toEqual([]));
    await userEvent.click(within(screen.getByRole("list", { name: "Custom dictionary" })).getByRole("button", { name: "Remove Zephyrine" }));
    await waitFor(() => expect(underlined()).toEqual(["Zephyrine"]));
  }, 20000);

  it("imports a word list, Hunspell .dic files included", async () => {
    await setup([design([text("a", "A", "Zephyrine and Quorbit", 5, 5)])]);
    await userEvent.click(screen.getByText(/^Custom dictionary/));
    await userEvent.upload(within(panel()).getByLabelText("Custom dictionary file"), new File(["2\nZephyrine/S\nQuorbit\n"], "brands.dic", { type: "text/plain" }));
    await waitFor(() => expect(underlined()).toEqual([]));
    expect(await screen.findByText("Added 2 words to the custom dictionary.")).toBeInTheDocument();
  }, 20000);
});

describe("the text field", () => {
  it("leaves the browser's own spell check off while the design's is on, and points at the layer's words", async () => {
    await setup();
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Body" }));
    await waitFor(() => expect(content()).not.toBeNull());
    expect(content()).toHaveAttribute("spellcheck", "false");
    expect(content()).toHaveAttribute("lang", "en-US");
    await userEvent.click(screen.getByRole("button", { name: "2 words to check →" }));
    await on("teh");
    // Typing a new mistake: it is found as it is typed.
    fireEvent.change(content()!, { target: { value: `${BODY.text} Wonderfull` } });
    await waitFor(() => expect(underlined()).toContain("Wonderfull"));
  }, 20000);
});
