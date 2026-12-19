import { describe, expect, it } from "vitest";
import type { LabelDesign, PrintSettings, TextElement } from "../types";
import { DEFAULT_TYPOGRAPHY, NO_BORDER } from "./defaults";
import {
  addArtboard,
  artboardCopies,
  artboardIncluded,
  artboardName,
  artboardTitle,
  artboardsOf,
  documentHeads,
  documentRunLength,
  documentRuns,
  duplicateDocument,
  makeArtboard,
  moveArtboard,
  removeArtboard,
  removeDocument,
  renameArtboard,
  renameDocument,
  separateDocuments,
  setArtboardOutput,
  withDocumentFonts,
} from "./artboards";
import type { ExportJob } from "./export/plan";
import { artboardChoices, artboardExportNames, artboardParts, takesArtboards } from "./export/plan";
import { normalizeState } from "./storage";

const text = (id: string, over: Partial<TextElement> = {}): TextElement => ({
  id,
  type: "text",
  name: "Product",
  text: "Lemon",
  x: 10,
  y: 5,
  width: 40,
  height: 8,
  rotation: 0,
  visible: true,
  typography: { ...DEFAULT_TYPOGRAPHY, fontSize: 12 },
  ...over,
});
const jar: LabelDesign = { id: "jar", name: "Jar label", width: 60, height: 30, unit: "mm", background: "#fffbe6", border: { ...NO_BORDER }, elements: [text("t1")], fonts: [] };
const bottle: LabelDesign = { id: "bottle", name: "Bottle", width: 90, height: 40, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, elements: [] };
const ids = (prefix = "n") => {
  let n = 0;
  return () => `${prefix}${(n += 1)}`;
};

/** "Jar label" with a second artboard, "Back", and the stand-alone "Bottle" after it. */
const withBack = () => {
  const back = makeArtboard(jar, { name: "Back", width: 60, height: 30, from: "blank" }, ids("back"));
  return addArtboard([jar, bottle], "jar", back)!;
};

describe("a document's artboards", () => {
  it("is the design itself until a second artboard is added", () => {
    expect(artboardsOf([jar, bottle], jar)).toEqual([jar]);
    expect(artboardName(jar)).toBe("Artboard 1");
    expect(artboardTitle(jar)).toBe("Jar label");
  });

  it("adds a blank artboard after the document's last, sharing its name, unit and fonts", () => {
    const designs = withBack();
    expect(designs.map((d) => d.id)).toEqual(["jar", "back1", "bottle"]);
    const [front, back] = artboardsOf(designs, designs[0]);
    // The design that stood alone becomes the first artboard, under the document's id.
    expect(front.artboard).toEqual({ documentId: "jar", name: "Artboard 1" });
    expect(back).toMatchObject({ name: "Jar label", width: 60, height: 30, unit: "mm", background: "#fffbe6", elements: [], artboard: { documentId: "jar", name: "Back" } });
    expect(artboardTitle(back)).toBe("Jar label – Back");
    expect(artboardsOf(designs, designs[2])).toEqual([bottle]);
    expect(documentHeads(designs).map((d) => d.id)).toEqual(["jar", "bottle"]);
  });

  it("copies the open artboard's layers under new ids, and scales them to another size when asked", () => {
    const same = makeArtboard(jar, { name: "Copy", width: 60, height: 30, from: "copy" }, ids("c"));
    expect(same.elements).toEqual([{ ...jar.elements[0], id: "c2" }]);
    expect(jar.elements[0].id).toBe("t1");

    const half = makeArtboard(jar, { name: "Small", width: 30, height: 15, from: "copy", scale: true }, ids("s"));
    expect(half).toMatchObject({ width: 30, height: 15 });
    expect(half.elements[0]).toMatchObject({ x: 5, y: 2.5, width: 20, height: 4 });
    expect((half.elements[0] as TextElement).typography.fontSize).toBe(6);

    // Another shape: scaled to fit (by the smaller factor), from the top-left corner.
    const wide = makeArtboard(jar, { name: "Wide", width: 120, height: 30, from: "copy", scale: true }, ids("w"));
    expect(wide).toMatchObject({ width: 120, height: 30 });
    expect(wide.elements[0]).toMatchObject({ x: 10, width: 40 });

    // Not scaled: the layers are where they were, on a canvas of the new size.
    const loose = makeArtboard(jar, { name: "Big", width: 100, height: 80, from: "copy" }, ids("l"));
    expect(loose.elements[0]).toMatchObject({ x: 10, y: 5, width: 40, height: 8 });
  });

  it("never gives two artboards one name", () => {
    const designs = withBack();
    const again = addArtboard(designs, "jar", makeArtboard(designs[0], { name: "back", width: 20, height: 20, from: "blank" }, ids("x")))!;
    expect(artboardsOf(again, again[0]).map(artboardName)).toEqual(["Artboard 1", "Back", "back 2"]);
    expect(artboardName(renameArtboard(again, "x1", "Back")[2])).toBe("Back 2");
  });

  it("renames an artboard, and the document on every artboard", () => {
    const designs = renameDocument(renameArtboard(withBack(), "jar", "Front"), "back1", "Honey jar");
    expect(designs.map((d) => [d.name, d.artboard?.name])).toEqual([
      ["Honey jar", "Front"],
      ["Honey jar", "Back"],
      ["Bottle", undefined],
    ]);
    // A design that stands alone is renamed as a document of one.
    expect(renameDocument(designs, "bottle", "Bottle label")[2].name).toBe("Bottle label");
  });

  it("reorders artboards within their document only", () => {
    const designs = withBack();
    expect(moveArtboard(designs, "back1", -1).map((d) => d.id)).toEqual(["back1", "jar", "bottle"]);
    expect(moveArtboard(designs, "back1", 1).map((d) => d.id)).toEqual(["jar", "back1", "bottle"]);
    expect(moveArtboard(designs, "bottle", -1).map((d) => d.id)).toEqual(["jar", "back1", "bottle"]);
  });

  it("deletes an artboard but never a document's last, and deletes a document whole", () => {
    const designs = withBack();
    const out = removeArtboard(designs, "jar")!;
    expect(out.designs.map((d) => d.id)).toEqual(["back1", "bottle"]);
    expect(out.nextId).toBe("back1");
    expect(removeArtboard(out.designs, "back1")).toBeNull();
    expect(removeArtboard(designs, "bottle")).toBeNull();
    expect(removeDocument(designs, "back1").map((d) => d.id)).toEqual(["bottle"]);
  });

  it("copies a whole document under new ids", () => {
    const out = duplicateDocument(withBack(), "back1", "Jar label copy", ids("d"))!;
    const copies = out.designs.slice(3);
    expect(copies.map((d) => [d.name, d.artboard?.name, d.artboard?.documentId])).toEqual([
      ["Jar label copy", "Artboard 1", "d1"],
      ["Jar label copy", "Back", "d1"],
    ]);
    expect(out.activeId).toBe(copies[1].id);
    expect(copies[0].elements[0].id).not.toBe("t1");
    expect(new Set(out.designs.map((d) => d.id)).size).toBe(5);
  });

  it("keeps the document's fonts on every artboard", () => {
    const font = { id: "f1", family: "Brand", src: "data:font/woff2;base64,AA", weight: "normal", style: "normal" as const };
    const designs = withDocumentFonts(withBack(), "back1", (fonts) => [...fonts, font]);
    expect(designs.map((d) => (d.fonts ?? []).length)).toEqual([1, 1, 0]);
  });

  it("keeps which artboards go out, and how many of each", () => {
    let designs = withBack();
    expect([artboardIncluded(designs[1]), artboardCopies(designs[1])]).toEqual([true, 1]);
    designs = setArtboardOutput(designs, "back1", { copies: 25 });
    designs = setArtboardOutput(designs, "jar", { include: false });
    expect(designs[0].artboard).toEqual({ documentId: "jar", name: "Artboard 1", skip: true });
    expect(designs[1].artboard).toEqual({ documentId: "jar", name: "Back", copies: 25 });
    // Back to the defaults: nothing is stored.
    designs = setArtboardOutput(setArtboardOutput(designs, "back1", { copies: 1 }), "jar", { include: true });
    expect(designs[0].artboard).toEqual({ documentId: "jar", name: "Artboard 1" });
    expect(designs[1].artboard).toEqual({ documentId: "jar", name: "Back" });
    expect(artboardCopies(setArtboardOutput(designs, "back1", { copies: 10 ** 9 })[1])).toBe(5000);
  });
});

describe("artboards in a saved file", () => {
  const print: PrintSettings = { startNumber: 1, count: 10, gap: 4 };

  it("come back as they were", () => {
    const designs = setArtboardOutput(setArtboardOutput(withBack(), "back1", { copies: 3 }), "jar", { include: false });
    const state = normalizeState(JSON.parse(JSON.stringify({ version: 1, designs, activeId: "back1", print })))!;
    expect(state.activeId).toBe("back1");
    expect(state.designs.map((d) => d.artboard)).toEqual([
      { documentId: "jar", name: "Artboard 1", skip: true },
      { documentId: "jar", name: "Back", copies: 3 },
      undefined,
    ]);
  });

  it("are repaired where the file is damaged: one document name, no two artboards alike, nothing unreadable", () => {
    const designs = [
      { ...jar, artboard: { documentId: "doc", name: "Front", copies: -4, skip: "yes" } },
      { ...bottle, artboard: { documentId: "doc", name: "front" } },
      { ...bottle, id: "x", artboard: { documentId: "", name: "Lost" } },
      { ...bottle, id: "y", artboard: "Front" },
    ];
    const state = normalizeState({ version: 1, designs, activeId: "jar", print })!;
    expect(state.designs.map((d) => [d.name, d.artboard])).toEqual([
      ["Jar label", { documentId: "doc", name: "Front" }],
      ["Jar label", { documentId: "doc", name: "front 2" }],
      ["Bottle", undefined],
      ["Bottle", undefined],
    ]);
  });

  it("arrive as a document of their own when the same file is imported twice", () => {
    const designs = withBack();
    const incoming = designs.slice(0, 2).map((d, i) => ({ ...d, id: `new${i}` }));
    const out = separateDocuments(incoming, designs, ids("doc"));
    expect(out.map((d) => d.artboard?.documentId)).toEqual(["doc1", "doc1"]);
    expect(separateDocuments(incoming, [bottle], ids("doc")).map((d) => d.artboard?.documentId)).toEqual(["jar", "jar"]);
  });
});

describe("printing a document", () => {
  const print: PrintSettings = { startNumber: 7, count: 10, gap: 4 };

  it("prints a design that stands alone as the run says", () => {
    expect(documentRuns([jar, bottle], jar, print)).toEqual([{ design: jar, print }]);
  });

  it("prints each included artboard as many times as it asks, whichever is open", () => {
    let designs = setArtboardOutput(withBack(), "jar", { copies: 50 });
    designs = addArtboard(designs, "jar", makeArtboard(designs[0], { name: "Small", width: 30, height: 15, from: "blank" }, ids("small")))!;
    designs = setArtboardOutput(designs, "small1", { include: false });
    const runs = documentRuns(designs, designs[1], print);
    expect(runs.map((r) => [artboardName(r.design), r.print.count, r.print.startNumber])).toEqual([
      ["Artboard 1", 50, 7],
      ["Back", 1, 7],
    ]);
    expect(documentRunLength(runs)).toBe(51);
  });

  it("prints an artboard filled from a CSV once per row, whatever its count", () => {
    const designs = setArtboardOutput(withBack(), "jar", { copies: 50 });
    const data = { fileName: "x.csv", designId: "jar", columns: ["Product"], rows: [["a"], ["b"], ["c"]], mapping: { t1: 0 } };
    const runs = documentRuns(designs, designs[0], { ...print, data });
    expect(runs[0].print.data).toBe(data);
    expect(documentRunLength(runs)).toBe(3 + 1);
  });
});

describe("exporting several artboards", () => {
  const designs = setArtboardOutput(renameArtboard(withBack(), "jar", "Front"), "back1", { copies: 3 });
  const artboards = artboardsOf(designs, designs[0]);
  const job: ExportJob = { design: artboards[0], number: 5, print: { startNumber: 5, count: 10, gap: 4 }, selection: null, layerIds: ["t1"], artboards };

  it("is offered for the flattened artboard and the print sheet of a document with more than one", () => {
    expect(takesArtboards(job, { source: "composite" })).toBe(true);
    expect(takesArtboards(job, { source: "sheet" })).toBe(true);
    expect(takesArtboards(job, { source: "selection" })).toBe(false);
    expect(takesArtboards(job, { source: "slices" })).toBe(false);
    expect(takesArtboards({ ...job, artboards: [artboards[0]] }, { source: "composite" })).toBe(false);
    expect(takesArtboards({ ...job, only: { name: "Product", kind: "layer" } }, { source: "composite" })).toBe(false);
  });

  it("starts from what each artboard was last set to", () => {
    expect(artboardChoices(job)).toEqual([
      { id: "jar", include: true, copies: 1 },
      { id: "back1", include: true, copies: 3 },
    ]);
  });

  it("makes a file per copy of each chosen artboard, numbered from the start of the run", () => {
    const parts = artboardParts(job, artboardChoices(job), { source: "composite" });
    expect(parts.map((p) => [p.stem, p.job.design.id, p.job.number])).toEqual([
      ["Jar label-Front", "jar", 5],
      ["Jar label-Back-01", "back1", 5],
      ["Jar label-Back-02", "back1", 6],
      ["Jar label-Back-03", "back1", 7],
    ]);
    // The selected layers are the open artboard's: no part of an export of several.
    expect(parts.every((p) => p.job.layerIds.length === 0 && p.job.selection === null)).toBe(true);
    expect(artboardExportNames("Jar label", parts, [1, 1, 1, 1], "png")).toEqual({
      file: "Jar label-artboards-png.zip",
      pages: ["Jar label-Front.png", "Jar label-Back-01.png", "Jar label-Back-02.png", "Jar label-Back-03.png"],
    });
    expect(artboardExportNames("Jar label", parts, [1, 1, 1, 1], "pdf")).toEqual({ file: "Jar label-artboards.pdf", pages: [] });
  });

  it("leaves out what is unticked, and a single picture is just that file", () => {
    const parts = artboardParts(job, [{ id: "jar", include: true, copies: 1 }, { id: "back1", include: false, copies: 3 }], { source: "composite" });
    expect(parts.map((p) => p.stem)).toEqual(["Jar label-Front"]);
    expect(artboardExportNames("Jar label", parts, [1], "jpeg")).toEqual({ file: "Jar label-Front.jpg", pages: [] });
    expect(artboardParts(job, [], { source: "composite" })).toEqual([]);
  });

  it("gives each artboard its own print sheets, with its own count of labels", () => {
    const parts = artboardParts(job, artboardChoices(job), { source: "sheet" });
    expect(parts.map((p) => [p.stem, p.job.print.count])).toEqual([
      ["Jar label-Front-sheet", 1],
      ["Jar label-Back-sheet", 3],
    ]);
    // A sheet that runs to two pages is two pictures.
    expect(artboardExportNames("Jar label", parts, [1, 2], "png").pages).toEqual(["Jar label-Front-sheet.png", "Jar label-Back-sheet-01.png", "Jar label-Back-sheet-02.png"]);
  });
});
