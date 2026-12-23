/**
 * The Info panel's numbers: what its colour readouts say about a pixel, the
 * units its coordinates are shown in, and the panel's own options.
 */
import type { ColorMode, LabelDesign, MeasureLine, Unit } from "../../types";
import type { Proofed } from "../color/proof";
import { srgbToLab } from "../color/spaces";
import { colorModeOf } from "../colorMode";
import { angleBetween, distance, lineAngle } from "../annotations/model";
import { MM_PER_INCH, MM_PER_POINT, pixelsFor } from "../imageSize/model";
import { asBoolean, asEnum, isRecord } from "../sanitize";
import { formatNumber } from "../../i18n/format";

/* ---------------------------------------------------------------------
 * Options
 * ------------------------------------------------------------------ */

/** What a colour readout shows, as Photoshop's Info Panel Options list them. */
export type InfoColorMode = "actual" | "proof" | "rgb" | "web" | "hsb" | "cmyk" | "lab" | "grayscale" | "totalInk";
export const INFO_COLOR_MODES: InfoColorMode[] = ["actual", "proof", "grayscale", "rgb", "web", "hsb", "cmyk", "lab", "totalInk"];

/** The unit coordinates and sizes are shown in: the document's ruler unit, or one of the panel's own. */
export type InfoUnit = "document" | "mm" | "cm" | "in" | "pt" | "px";
export const INFO_UNITS: InfoUnit[] = ["document", "mm", "cm", "in", "pt", "px"];
export type ShownUnit = Exclude<InfoUnit, "document">;

/** The lines of document status the panel can show. */
export type InfoStatusItem = "dimensions" | "profile" | "sizes" | "zoom" | "tool";
export const INFO_STATUS_ITEMS: InfoStatusItem[] = ["dimensions", "profile", "sizes", "zoom", "tool"];

export interface InfoPanelPrefs {
  /** The first (left) colour readout. */
  first: InfoColorMode;
  /** The second (right) colour readout. */
  second: InfoColorMode;
  unit: InfoUnit;
  /** The selected layer's details. */
  showLayer: boolean;
  /** The Measure tool's readings. */
  showMeasure: boolean;
  /** Document status, line by line. */
  status: Record<InfoStatusItem, boolean>;
  /** What the tool in hand does, in a line. */
  showHints: boolean;
}

export const DEFAULT_INFO_PANEL: InfoPanelPrefs = {
  first: "actual",
  second: "cmyk",
  unit: "document",
  showLayer: true,
  showMeasure: true,
  status: { dimensions: true, profile: true, sizes: false, zoom: false, tool: false },
  showHints: true,
};

export const normalizeInfoPanel = (value: unknown): InfoPanelPrefs => {
  const v = isRecord(value) ? value : {};
  const s = isRecord(v.status) ? v.status : {};
  const d = DEFAULT_INFO_PANEL;
  return {
    first: asEnum(v.first, INFO_COLOR_MODES, d.first),
    second: asEnum(v.second, INFO_COLOR_MODES, d.second),
    unit: asEnum(v.unit, INFO_UNITS, d.unit),
    showLayer: asBoolean(v.showLayer, d.showLayer),
    showMeasure: asBoolean(v.showMeasure, d.showMeasure),
    status: Object.fromEntries(INFO_STATUS_ITEMS.map((k) => [k, asBoolean(s[k], d.status[k])])) as Record<InfoStatusItem, boolean>,
    showHints: asBoolean(v.showHints, d.showHints),
  };
};

/* ---------------------------------------------------------------------
 * Units
 * ------------------------------------------------------------------ */

export const shownUnit = (unit: InfoUnit, documentUnit: Unit): ShownUnit => (unit === "document" ? documentUnit : unit);

/** Label mm in `unit`. Pixels are the document's own, at its resolution. */
export const mmTo = (mm: number, unit: ShownUnit, ppi: number): number => {
  switch (unit) {
    case "cm":
      return mm / 10;
    case "in":
      return mm / MM_PER_INCH;
    case "pt":
      return mm / MM_PER_POINT;
    case "px":
      return (mm / MM_PER_INCH) * ppi;
    default:
      return mm;
  }
};

const DECIMALS: Record<ShownUnit, number> = { mm: 2, cm: 3, in: 3, pt: 1, px: 1 };

/** A position or a size, in `unit`, without the unit's name: "12.5". */
export const formatLength = (mm: number, unit: ShownUnit, ppi: number): string => formatNumber(mmTo(mm, unit, ppi) || 0, DECIMALS[unit]);

/** An angle in degrees, to a tenth: "45°", "-12.5°". */
export const formatDegrees = (deg: number): string => `${formatNumber(deg || 0, 1)}°`;

export const DEFAULT_PPI = 300;
export const ppiOf = (design: Pick<LabelDesign, "resolution">): number => design.resolution ?? DEFAULT_PPI;

/* ---------------------------------------------------------------------
 * Colour
 * ------------------------------------------------------------------ */

/** A pixel: 0–255 each. */
export type Rgb8 = [number, number, number];

export interface ReadoutRow {
  label: string;
  /** Empty when there is no pixel to read. */
  value: string;
}

export interface ColorReadout {
  rows: ReadoutRow[];
  /** The colour won't print as it is (shown as "!" beside ink values, as in Photoshop). */
  outOfGamut: boolean;
}

/** What turns a colour into ink, when there is a print condition to ask. */
export interface InkContext {
  /** The working-space colour (0–1 each) as the print condition renders it. */
  proof: (r: number, g: number, b: number) => Proofed;
  /** What the condition's device takes. */
  space: "cmyk" | "rgb";
  /** ΔE past which a colour counts as unprintable. */
  tolerance: number;
}

export const rgbToHsb = ([r, g, b]: Rgb8): [number, number, number] => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [Math.round(h) % 360, Math.round(max === 0 ? 0 : (d / max) * 100), Math.round((max / 255) * 100)];
};

/** Process inks without a print condition to ask: all the grey there is goes to black. */
export const plainCmyk = ([r, g, b]: Rgb8): [number, number, number, number] => {
  const k = 1 - Math.max(r, g, b) / 255;
  if (k >= 1) return [0, 0, 0, 1];
  return [(1 - r / 255 - k) / (1 - k), (1 - g / 255 - k) / (1 - k), (1 - b / 255 - k) / (1 - k), k];
};

/** How dark a colour is as a single ink, 0–100 %. */
export const grayInk = ([r, g, b]: Rgb8): number => Math.round(100 - ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * 100);

const hex2 = (v: number) => Math.round(v).toString(16).padStart(2, "0").toUpperCase();
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** The inks for a colour: the print condition's, where it prints in process inks. */
const inks = (rgb: Rgb8, ink: InkContext | null): { cmyk: number[]; out: boolean } => {
  if (ink && ink.space === "cmyk") {
    const p = ink.proof(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
    if (p.device.length === 4) return { cmyk: p.device, out: p.miss > ink.tolerance };
  }
  return { cmyk: plainCmyk(rgb), out: false };
};

const LABELS: Record<InfoColorMode, string[]> = {
  actual: ["R", "G", "B"],
  proof: ["R", "G", "B"],
  rgb: ["R", "G", "B"],
  web: ["R", "G", "B", "#"],
  hsb: ["H", "S", "B"],
  cmyk: ["C", "M", "Y", "K"],
  lab: ["L", "a", "b"],
  grayscale: ["K"],
  totalInk: ["Σ"],
};

/**
 * What a readout in `mode` says about a pixel. With no pixel (the pointer
 * is off the label) the rows are still there, empty, so the panel keeps its
 * shape — as Photoshop's does.
 */
export const colorReadout = (mode: InfoColorMode, rgb: Rgb8 | null, opts: { grayscale?: boolean; ink?: InkContext | null } = {}): ColorReadout => {
  // A greyscale document's own colour is one ink.
  const gray = !!opts.grayscale && (mode === "actual" || mode === "proof");
  const labels = gray ? LABELS.grayscale : LABELS[mode];
  if (!rgb) return { rows: labels.map((label) => ({ label, value: "" })), outOfGamut: false };
  const ink = opts.ink ?? null;
  let values: string[];
  let outOfGamut = false;
  switch (mode) {
    case "web":
      values = [hex2(rgb[0]), hex2(rgb[1]), hex2(rgb[2]), `${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}`];
      break;
    case "hsb": {
      const [h, s, b] = rgbToHsb(rgb);
      values = [`${h}°`, `${s}%`, `${b}%`];
      break;
    }
    case "lab": {
      const [L, a, b] = srgbToLab(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
      values = [L, a, b].map((v) => String(Math.round(v) || 0));
      break;
    }
    case "grayscale":
      values = [`${grayInk(rgb)}%`];
      break;
    case "cmyk": {
      const { cmyk, out } = inks(rgb, ink);
      values = cmyk.map(pct);
      outOfGamut = out;
      break;
    }
    case "totalInk": {
      const { cmyk, out } = inks(rgb, ink);
      values = [`${Math.round(cmyk.reduce((sum, v) => sum + v, 0) * 100)}%`];
      outOfGamut = out;
      break;
    }
    case "proof": {
      // The colour as it prints; with no condition to ask, as it is.
      const p = ink ? ink.proof(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255) : null;
      const shown: Rgb8 = p ? (p.rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)) as Rgb8) : rgb;
      values = gray ? [`${grayInk(shown)}%`] : shown.map(String);
      outOfGamut = !!p && !!ink && p.miss > ink.tolerance;
      break;
    }
    default:
      values = gray ? [`${grayInk(rgb)}%`] : rgb.map((v) => String(Math.round(v)));
  }
  return { rows: labels.map((label, i) => ({ label, value: values[i] ?? "" })), outOfGamut };
};

/** The pixel of an RGBA picture under a point given in label mm; null off the picture or where it is clear. */
export const pixelAt = (img: { width: number; height: number; data: Uint8ClampedArray; pxPerMm: number } | null, at: { x: number; y: number } | null): Rgb8 | null => {
  if (!img || !at) return null;
  const x = Math.floor(at.x * img.pxPerMm);
  const y = Math.floor(at.y * img.pxPerMm);
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return null;
  const i = (y * img.width + x) * 4;
  if (img.data[i + 3] === 0) return null;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
};

/* ---------------------------------------------------------------------
 * Measurements and the document
 * ------------------------------------------------------------------ */

export interface MeasureInfo {
  /** Where it starts, label mm. */
  x: number;
  y: number;
  /** Across and down from there, signed, mm. */
  width: number;
  height: number;
  /** Degrees from the horizontal, anticlockwise positive; for a protractor, the angle between its two segments. */
  angle: number;
  /** mm. */
  length: number;
  /** A protractor's second segment, mm. */
  length2?: number;
}

/** What the Info panel says about a measurement (or any dragged line). */
export const measureInfo = (m: Pick<MeasureLine, "a" | "b" | "c">): MeasureInfo => {
  const base = { x: m.a.x, y: m.a.y, width: m.b.x - m.a.x, height: m.b.y - m.a.y, length: distance(m.a, m.b) };
  if (!m.c) return { ...base, angle: lineAngle(m.a, m.b) };
  return { ...base, angle: angleBetween(m.a, m.b, m.c), length2: distance(m.a, m.c) };
};

const CHANNELS: Record<ColorMode["model"], number> = { rgb: 3, grayscale: 1, duotone: 1, cmyk: 4, lab: 3 };

/** The document in pixels, and what it weighs flattened (Photoshop's "Document Sizes"). */
export const documentPixels = (design: Pick<LabelDesign, "width" | "height" | "resolution" | "colorMode">) => {
  const ppi = ppiOf(design);
  const width = pixelsFor(design.width, ppi);
  const height = pixelsFor(design.height, ppi);
  const mode = colorModeOf(design);
  return { width, height, ppi, bytes: width * height * (CHANNELS[mode.model] ?? 3) * (mode.depth / 8) };
};
