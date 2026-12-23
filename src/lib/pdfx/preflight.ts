/**
 * Preflight for a PDF/X-4 export: what about the design and the settings
 * would stop the file being right for a press, found before anything is
 * written. Errors stop the export; warnings say what will come out other
 * than as hoped (type as a picture, a spot ink in process colour, artwork
 * that stops at the cut); notes say what was done on purpose.
 *
 * (Whether the file itself keeps the standard's rules is a different
 * check, made on the file: `conformance.ts`.)
 */
import type { LabelDesign, LabelElement } from "../../types";
import type { PrintCondition } from "../color/condition";
import type { Box } from "../dieline/model";
import { dielineKey, dielineProblems, dielinesOf } from "../dieline/model";
import { isEffectivelyVisible } from "../layers";
import { isAdjustmentLayer } from "../adjustments";
import { clashingNames, inksOf, usedInks } from "../spots/inks";
import { activeDuotone, duotoneTypeLabel } from "../duotone/model";
import { outlineOf } from "../transform";
import type { SceneReport } from "../vector/scene";
import type { FaceStatus, FontBook, FontMiss } from "./fonts";
import type { PressGeometry } from "./settings";
import { bleedAmount } from "./settings";
import { tr } from "../../i18n";

export type Severity = "error" | "warning" | "info";

export interface Finding {
  severity: Severity;
  /** A short, fixed name for what was found. */
  code: string;
  message: string;
}

/** A picture layer's resolution where it is printed, pixels per inch. */
export interface PictureResolution {
  name: string;
  ppi: number;
}

/** Below this a picture shows its pixels in print. */
export const MIN_PICTURE_PPI = 150;

export interface PreflightInput {
  /** Each label written (the artboards of a document; otherwise the one). */
  designs: readonly LabelDesign[];
  /** The print condition the file is made for; undefined when none is chosen. */
  condition: PrintCondition | undefined;
  /** The fonts found for the designs' type; undefined before they have been looked for. */
  book?: FontBook;
  /** What the scenes were built as; undefined before they are built. */
  report?: SceneReport;
  /** Each design's page, in its own order; empty for a print sheet, which has no bleed of its own. */
  geometry: readonly PressGeometry[];
  /** The export carries the dielines. */
  withDieline: boolean;
  pictures?: readonly PictureResolution[];
}

const firstFamily = (stack: string) => stack.split(",")[0].trim().replace(/^["']|["']$/g, "");

const faceName = (face: FaceStatus) => {
  const style = [face.weight >= 600 ? tr("pdfx.preflight.bold") : "", face.italic ? tr("pdfx.preflight.italic") : ""].filter(Boolean).join(" ");
  return style ? `${firstFamily(face.family)} ${style}` : firstFamily(face.family);
};

/** What is said about the faces that have no font file for one reason: all of them in one line. */
const fontFinding = (names: string, miss: FontMiss, book: FontBook): Finding => {
  switch (miss) {
    case "missing":
      if (book.local === "prompt") return { severity: "info", code: "font-ask", message: tr("pdfx.preflight.nameIsReadFromThisComputers", { names }) };
      if (book.local === "unsupported") return { severity: "warning", code: "font-missing", message: tr("pdfx.preflight.nameHasNoFontFileHere", { names }) };
      if (book.local === "denied") return { severity: "warning", code: "font-missing", message: tr("pdfx.preflight.nameCouldNotBeReadFrom", { names }) };
      return { severity: "warning", code: "font-missing", message: tr("pdfx.preflight.nameIsNeitherUploadedNorInstalled", { names }) };
    case "style":
      return { severity: "warning", code: "font-style", message: tr("pdfx.preflight.thereIsNoNameFaceThe", { names }) };
    case "variable":
      return { severity: "warning", code: "font-variable", message: tr("pdfx.preflight.namesAreVariableFonts", { names }) };
    case "license":
      return { severity: "warning", code: "font-license", message: tr("pdfx.preflight.namesLicenceForbidsEmbedding", { names }) };
    case "format":
      return { severity: "warning", code: "font-format", message: tr("pdfx.preflight.namesFileCantBeEmbedded", { names }) };
    default:
      return { severity: "warning", code: "font-damaged", message: tr("pdfx.preflight.namesFileIsDamaged", { names }) };
  }
};

/** A layer's box on the label, from its outline as drawn. */
const boundsOf = (el: LabelElement): Box => {
  const pts = outlineOf(el);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
};

const paints = (colour: string) => !!colour && colour !== "none" && colour !== "transparent";

/**
 * Layers that end at the cut instead of running into the bleed: cut a hair
 * off, they leave a sliver of paper. A layer counts when an edge of it lies
 * on the trim (or a little past it) and short of the bleed's edge, unless
 * the paper colour — which fills the bleed — is behind it anyway.
 */
export const shortOfBleed = (design: Pick<LabelDesign, "elements" | "groups" | "background">, geometry: PressGeometry): string[] => {
  const bleed = bleedAmount(geometry);
  if (bleed <= 0) return [];
  const { trim } = geometry;
  const short = (edge: number, cut: number, outward: 1 | -1) => {
    // How far past the cut the layer reaches (negative: it stops inside).
    const past = (edge - cut) * outward;
    return past > -0.05 && past < bleed - 0.05;
  };
  const names: string[] = [];
  for (const el of design.elements) {
    if (!isEffectivelyVisible(el, design.groups) || (isAdjustmentLayer(el) && el.adjustment.kind !== "solidColor" && el.adjustment.kind !== "gradientFill" && el.adjustment.kind !== "patternFill" && el.adjustment.kind !== "freeformGradient")) continue;
    // Type is never meant to bleed: a line that touches the edge is a different mistake.
    if (el.type === "text" || el.type === "number" || el.type === "barcode") continue;
    const b = boundsOf(el);
    // Only what crosses the label at all.
    if (b.x > trim.x + trim.width || b.x + b.width < trim.x || b.y > trim.y + trim.height || b.y + b.height < trim.y) continue;
    if (short(b.x, trim.x, -1) || short(b.x + b.width, trim.x + trim.width, 1) || short(b.y, trim.y, -1) || short(b.y + b.height, trim.y + trim.height, 1)) names.push(el.name);
  }
  return names;
};

const SEVERITY: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Everything found, the worst first. */
export const preflight = (input: PreflightInput): Finding[] => {
  const out: Finding[] = [];
  const add = (severity: Severity, code: string, message: string) => out.push({ severity, code, message });
  const { condition, designs, book, report } = input;

  /* ---------- the output condition ---------- */
  if (!condition || condition.space !== "cmyk") add("error", "condition", tr("pdfx.preflight.pdfx4IsWrittenForACmyk"));
  else if (!condition.profile) add("warning", "model-profile", tr("pdfx.preflight.nameIsAModelNotAMeasured", { name: condition.name }));

  /* ---------- inks and dielines ---------- */
  const clash = new Set<string>();
  for (const design of designs) {
    const used = new Set(usedInks(design).map((i) => i.name.trim().toLowerCase()));
    for (const name of clashingNames(design)) if (used.has(name)) clash.add(inksOf(design).find((i) => i.name.trim().toLowerCase() === name)?.name.trim() ?? name);
  }
  if (clash.size) add("error", "ink-names", tr("pdfx.preflight.inkNamesClash", { names: [...clash].join(", ") }));
  // A duotone prints in its own inks and no others: said, so the plate count is no surprise at the press.
  const tones = new Set<string>();
  for (const design of designs) {
    const duo = activeDuotone(design);
    if (duo) tones.add(tr("pdfx.preflight.duotoneInks", { type: duotoneTypeLabel(duo.length), inks: duo.map((i) => i.name).join(" + ") }));
  }
  for (const line of tones) add("info", "duotone", line);
  if (input.withDieline) {
    const cutClash = new Set<string>();
    const others = new Set<string>();
    for (const design of designs) {
      const inks = new Set(inksOf(design).map((i) => i.name.trim().toLowerCase()));
      for (const path of dielinesOf(design)) {
        const key = dielineKey(path.dieline);
        // One name, two colorants: a RIP would put the cut and the ink on one plate.
        if (inks.has(key) || ["cyan", "magenta", "yellow", "black", "all", "none"].includes(key)) cutClash.add(path.dieline.name);
        else for (const problem of dielineProblems(design, path)) others.add(problem);
      }
    }
    if (cutClash.size) add("error", "dieline-name", tr("pdfx.preflight.theDielineNameIsAlsoAnInk", { names: [...cutClash].join(", ") }));
    for (const problem of others) add("warning", "dieline", problem);
  }

  /* ---------- type ---------- */
  if (book) {
    const embedded = book.faces.filter((f) => f.font);
    const missing = new Map<FontMiss, Set<string>>();
    for (const face of book.faces) if (face.miss) missing.set(face.miss, (missing.get(face.miss) ?? new Set()).add(faceName(face)));
    for (const [miss, names] of missing) out.push(fontFinding([...names].join(", "), miss, book));
    if (embedded.length) add("info", "fonts", tr("pdfx.preflight.fontsEmbedded", { count: embedded.length, names: [...new Set(embedded.map((f) => f.font?.name ?? ""))].join(", ") }));
  }

  /* ---------- what the scenes came out as ---------- */
  if (report) {
    const lost = new Map<string, Set<string>>();
    for (const { name, ink } of report.spotLost ?? []) lost.set(ink, (lost.get(ink) ?? new Set()).add(name));
    for (const [ink, layers] of lost) add("warning", "spot-process", tr("pdfx.preflight.layersInInkPrintInProcess", { ink, layers: [...layers].join(", "), count: layers.size }));
    if (report.dropped.length) add("error", "dropped", tr("pdfx.preflight.theseLayersCouldNotBeDrawn", { layers: [...new Set(report.dropped)].join(", ") }));
  }

  /* ---------- bleed ---------- */
  designs.forEach((design, i) => {
    const geometry = input.geometry[i];
    if (!geometry) return;
    const amount = bleedAmount(geometry);
    if (amount <= 0) {
      if (i === 0) add("info", "no-bleed", tr("pdfx.preflight.thePageHasNoBleed"));
      return;
    }
    // The paper colour fills the bleed: with one, nothing is left bare.
    if (paints(design.background) && !/^#f{3,8}$/i.test(design.background.trim())) return;
    const short = shortOfBleed(design, geometry);
    if (short.length) add("warning", "bleed", tr("pdfx.preflight.layersStopAtTheCut", { layers: [...new Set(short)].slice(0, 6).join(", "), count: short.length, amount }));
  });

  /* ---------- pictures ---------- */
  for (const p of input.pictures ?? []) {
    if (p.ppi < MIN_PICTURE_PPI) add("warning", "resolution", tr("pdfx.preflight.nameIsOnlyPpiWhereIt", { name: p.name, ppi: Math.round(p.ppi), least: MIN_PICTURE_PPI }));
  }

  return out.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]);
};

export const hasErrors = (findings: readonly Finding[]) => findings.some((f) => f.severity === "error");
