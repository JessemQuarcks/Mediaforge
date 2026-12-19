/**
 * Dielines as a PDF holds them: each a path stroked in a Separation colour
 * space named for it ("CutContour"), so a RIP finds the cut by its name and
 * makes a plate — or a cutter's job — of it. The stroke overprints: it lies
 * over the artwork without knocking a line out of it.
 *
 * Both of the editor's PDF writers end their pages with this: the one that
 * draws pages as vectors (`vector/pdf.ts`) and the one whose pages are a
 * picture each (`export/files.ts`), which is how a cut line stays a path
 * even over a picture.
 */
import { pdfName } from "../export/pdfName";
import { pdfNumber, pdfPathOps } from "../vector/pdfPath";
import type { Box, DielineStroke } from "./model";
import { dielineAlternate } from "./model";

/** Overprint for stroke and fill, in the mode that leaves the other plates alone where this one has no ink. */
const OVERPRINT = "<< /Type /ExtGState /OP true /op true /OPM 1 >>";

const key = (d: Pick<DielineStroke, "name">) => d.name.trim().toLowerCase();

/** What a page's resources have to hold for its dielines, and the names they go by in its content. */
export interface DielineResources {
  /** Entries of the page's /ColorSpace dictionary: a Separation space per name. */
  colorSpaces: string[];
  /** Entries of its /ExtGState dictionary: the overprint state, when a dieline overprints. */
  states: string[];
  /** The colour space's resource name for a dieline. */
  spaceOf: (d: Pick<DielineStroke, "name">) => string;
}

// i18n-ignore: a resource name inside the PDF.
export const DIELINE_OVERPRINT_STATE = "GSdie";

/** A one-ink colour space of the dieline's name: nothing at 0, its stand-in process colour at 1. */
export const dielineSpace = (d: Pick<DielineStroke, "name" | "color">): string =>
  `[/Separation ${pdfName(d.name)} /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [${dielineAlternate(d.color).map(pdfNumber).join(" ")}] /N 1 >>]`;

/** The resources these dielines need: dielines of one name share a separation (the first one's colour stands in for it). */
export const dielineResources = (dielines: readonly DielineStroke[]): DielineResources => {
  const names = new Map<string, string>();
  const colorSpaces: string[] = [];
  for (const d of dielines) {
    if (names.has(key(d))) continue;
    // i18n-ignore: a resource name inside the PDF.
    const name = `CSdie${names.size + 1}`;
    names.set(key(d), name);
    colorSpaces.push(`/${name} ${dielineSpace(d)}`);
  }
  return {
    colorSpaces,
    states: dielines.some((d) => d.overprint) ? [`/${DIELINE_OVERPRINT_STATE} ${OVERPRINT}`] : [],
    // i18n-ignore
    spaceOf: (d) => names.get(key(d)) ?? "CSdie1",
  };
};

/**
 * The operators that draw the dielines, in the units of their paths
 * (millimetres from the top-left: the caller's matrix has set that up).
 * Solid, round-joined, at full tint of the separation.
 */
export const dielineOps = (dielines: readonly DielineStroke[], resources: DielineResources): string =>
  dielines
    .map((d) =>
      [
        "q",
        ...(d.overprint ? [`/${DIELINE_OVERPRINT_STATE} gs`] : []),
        `/${resources.spaceOf(d)} CS 1 SCN ${pdfNumber(d.width)} w 0 J 1 j [] 0 d`,
        pdfPathOps(d.path),
        "S",
        "Q",
      ].join("\n")
    )
    .join("\n");

const PT_PER_MM = 72 / 25.4;

/** A box in millimetres from the page's top-left corner as a PDF rectangle: points from its bottom-left. */
export const pdfBox = (box: Box, pageHeightMm: number): string => {
  const pt = (mm: number) => String(Math.round(mm * PT_PER_MM * 1000) / 1000);
  return `[${pt(box.x)} ${pt(pageHeightMm - box.y - box.height)} ${pt(box.x + box.width)} ${pt(pageHeightMm - box.y)}]`;
};
