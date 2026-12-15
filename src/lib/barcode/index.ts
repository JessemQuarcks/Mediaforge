/**
 * Barcode layers: which symbologies there are, what a layer's value is
 * (typed, or tied to another layer or the serial number), and how a value
 * becomes bars laid out in the layer's box. Pure.
 *
 * Everything is laid out in whole modules, so a renderer scales one grid
 * and no bar edge ever lands on a fraction: the vectors stay exact at any
 * print resolution.
 */
import type { BarcodeElement, BarcodeSource, BarcodeSymbology, LabelElement } from "../../types";
import { formatNumber } from "../numbering";
import { asBoolean, asEnum, asInteger, asString, isRecord } from "../sanitize";
import { pathTextContent } from "../textLayout";
import type { Encoded, LinearCode } from "./linear";
import { encodeCode128, encodeEan13 } from "./linear";
import type { QrCode, QrErrorLevel } from "./qr";
import { encodeQr } from "./qr";
import { tr } from "../../i18n";

export interface SymbologyDef {
  id: BarcodeSymbology;
  label: string;
  kind: "matrix" | "linear";
  /** The quiet zone its standard asks for, modules. */
  minQuiet: number;
  /** The smallest module that prints and scans dependably, mm. */
  minModule: number;
  /** The size a new one is dropped at, mm. */
  size: { width: number; height: number };
  /** What a new one says until it is given a value. */
  sample: string;
  /** One line on what it holds, for the Properties panel. */
  holds: string;
}

export const SYMBOLOGIES: SymbologyDef[] = [
  { id: "qr", get label() { return tr("barcode.index.qrCode"); }, kind: "matrix", minQuiet: 4, minModule: 0.25, size: { width: 20, height: 20 }, sample: "https://example.com", get holds() { return tr("barcode.index.anyTextALinkOrNumber"); } },
  { id: "code128", get label() { return tr("barcode.index.code128"); }, kind: "linear", minQuiet: 10, minModule: 0.19, size: { width: 45, height: 14 }, sample: "ABC-12345", get holds() { return tr("barcode.index.lettersDigitsAndPunctuationPlainAscii"); } },
  // 37.29 mm is EAN-13 at 100%: a 0.33 mm module with the standard quiet zones.
  { id: "ean13", get label() { return tr("barcode.index.ean13"); }, kind: "linear", minQuiet: 11, minModule: 0.264, size: { width: 38.6, height: 22 }, sample: "590123412345", get holds() { return tr("barcode.index.n12DigitsTheCheckDigitIs"); } },
];

export const symbologyDef = (id: BarcodeSymbology): SymbologyDef => SYMBOLOGIES.find((s) => s.id === id) ?? SYMBOLOGIES[0];

export const MAX_BARCODE_VALUE = 2000;
export const MAX_QUIET_ZONE = 40;

export const DEFAULT_SERIAL_SOURCE: Extract<BarcodeSource, { kind: "serial" }> = { kind: "serial", prefix: "", suffix: "", padTo: 0 };

/* -------------------------------------------------------------------------
 * The value
 * ---------------------------------------------------------------------- */

/** A layer a barcode can be tied to. */
export type BarcodeSourceLayer = Extract<LabelElement, { type: "text" | "number" }>;

export const isSourceLayer = (e: LabelElement | undefined): e is BarcodeSourceLayer => e?.type === "text" || e?.type === "number";

/** What a text or serial-number layer prints, as one string (its capitalisation applied). */
export const printedValue = (layer: BarcodeSourceLayer, number: number): string => {
  if (layer.type === "number") return formatNumber(number, layer);
  // Line breaks are kept: a QR Code can hold them.
  return layer.text
    .split("\n")
    .map((line) => pathTextContent(line, layer.typography))
    .join("\n");
};

export type ResolvedValue = { ok: true; value: string } | { ok: false; error: string };

/**
 * What a barcode says on the label numbered `number`. `elements` are the
 * layers of the design as that label prints it — with a CSV row's text
 * already in place — so a tied code follows whatever its layer shows.
 */
export const barcodeValue = (el: BarcodeElement, elements: readonly LabelElement[], number: number): ResolvedValue => {
  const from = el.valueFrom;
  if (!from) return { ok: true, value: el.value };
  if (from.kind === "serial") return { ok: true, value: formatNumber(number, from) };
  const layer = elements.find((e) => e.id === from.id);
  if (!isSourceLayer(layer)) return { ok: false, error: tr("barcode.index.theLayerThisCodeWasTied") };
  return { ok: true, value: printedValue(layer, number) };
};

/** Whether the code differs from one printed label to the next by the serial number. */
export const barcodeUsesNumber = (el: BarcodeElement, elements: readonly LabelElement[]): boolean => {
  const from = el.valueFrom;
  if (!from) return false;
  if (from.kind === "serial") return true;
  return elements.find((e) => e.id === from.id)?.type === "number";
};

/** In words, where the value comes from. */
export const sourceLabel = (el: BarcodeElement, elements: readonly LabelElement[]): string => {
  const from = el.valueFrom;
  if (!from) return tr("barcode.index.typedValue");
  if (from.kind === "serial") return tr("common.serialNumber");
  const layer = elements.find((e) => e.id === from.id);
  return layer ? tr("barcode.index.layerName", { name: layer.name }) : tr("barcode.index.missingLayer");
};

/* -------------------------------------------------------------------------
 * Encoding
 * ---------------------------------------------------------------------- */

export type BarcodeSymbol = { kind: "matrix"; qr: QrCode } | { kind: "linear"; code: LinearCode };

const cache = new Map<string, Encoded<BarcodeSymbol>>();
const CACHE_SIZE = 400;

/**
 * Encode a value. Results are remembered: a print run draws the same few
 * hundred codes again every time the sheet updates.
 */
export const encodeBarcode = (symbology: BarcodeSymbology, value: string, errorLevel: QrErrorLevel = "M"): Encoded<BarcodeSymbol> => {
  const key = `${symbology}\u0000${symbology === "qr" ? errorLevel : ""}\u0000${value}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let out: Encoded<BarcodeSymbol>;
  if (symbology === "qr") {
    if (value === "") out = { ok: false, error: tr("barcode.index.nothingToEncodeTheValueIs") };
    else {
      const qr = encodeQr(value, errorLevel);
      out = qr ? { ok: true, code: { kind: "matrix", qr } } : { ok: false, error: tr("barcode.index.thisIsMoreThanAQr") };
    }
  } else {
    const r = symbology === "code128" ? encodeCode128(value) : encodeEan13(value);
    out = r.ok ? { ok: true, code: { kind: "linear", code: r.code } } : r;
  }
  if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  cache.set(key, out);
  return out;
};

/* -------------------------------------------------------------------------
 * Layout
 * ---------------------------------------------------------------------- */

export interface ModuleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BarcodeText {
  text: string;
  /** Module units; `y` is the baseline. */
  x: number;
  y: number;
  size: number;
  anchor: "start" | "middle" | "end";
}

export interface BarcodeLayout {
  /** How wide one module prints, mm (the "X-dimension"). */
  moduleMm: number;
  /** The layer's box in modules: the coordinate space of everything below. */
  width: number;
  height: number;
  /** The symbol with its quiet zone: painted white, so the code always has its light margin. */
  area: ModuleRect;
  /** The dark bars / modules. Whole numbers of modules across, so edges are exact. */
  bars: ModuleRect[];
  texts: BarcodeText[];
  /** The symbol's own size in modules, without the quiet zone. */
  modules: { across: number; down: number };
}

/** Text under linear codes: its height in modules, at most this share of the box. */
const TEXT_MODULES = 9;
const TEXT_SHARE = 0.3;
export const BARCODE_FONT = "Arial, Helvetica, sans-serif";

/** Lay a symbol out in a box of `width` × `height` mm with `quiet` modules of margin on every side. */
export const layoutBarcode = (symbol: BarcodeSymbol, width: number, height: number, quiet: number, showText: boolean): BarcodeLayout => {
  const q = Math.max(0, quiet);
  if (symbol.kind === "matrix") {
    const n = symbol.qr.size;
    const total = n + 2 * q;
    const side = Math.min(width, height);
    const moduleMm = side / total;
    // (Of a square box the short side is both, so it is exactly `total` modules either way.)
    const w = total * (width / side);
    const h = total * (height / side);
    // Centred in the box; the offset is in modules, so module edges stay whole numbers apart.
    const ox = (w - total) / 2;
    const oy = (h - total) / 2;
    const bars: ModuleRect[] = [];
    const m = symbol.qr.modules;
    for (let y = 0; y < n; y += 1) {
      for (let x = 0; x < n; x += 1) {
        if (!m[y * n + x]) continue;
        let run = 1;
        while (x + run < n && m[y * n + x + run]) run += 1;
        bars.push({ x: ox + q + x, y: oy + q + y, w: run, h: 1 });
        x += run;
      }
    }
    return { moduleMm, width: w, height: h, area: { x: ox, y: oy, w: total, h: total }, bars, texts: [], modules: { across: n, down: n } };
  }

  const { modules, guards, text } = symbol.code;
  const n = modules.length;
  const total = n + 2 * q;
  const moduleMm = width / total;
  const h = height / moduleMm;
  const size = showText ? Math.min(TEXT_MODULES, h * TEXT_SHARE) : 0;
  // The text sits in a band under the bars; guard bars (EAN) reach halfway into it.
  const band = size * 1.12;
  const barH = Math.max(h - band, h * 0.2);
  const guardH = showText && guards ? barH + band * 0.5 : barH;
  const bars: ModuleRect[] = [];
  for (let x = 0; x < n; x += 1) {
    if (!modules[x]) continue;
    const guard = guards ? guards[x] : 0;
    let run = 1;
    while (x + run < n && modules[x + run] && (guards ? guards[x + run] : 0) === guard) run += 1;
    bars.push({ x: q + x, y: 0, w: run, h: guard ? guardH : barH });
    x += run - 1;
  }
  const texts: BarcodeText[] = [];
  if (showText && size > 0) {
    const y = barH + size * 0.95;
    if (guards && text.length === 13) {
      // EAN-13: the first digit stands left of the bars, six under each half.
      texts.push({ text: text[0], x: q - 1.5, y, size, anchor: "end" });
      texts.push({ text: text.slice(1, 7), x: q + 3 + 21, y, size, anchor: "middle" });
      texts.push({ text: text.slice(7), x: q + 50 + 21, y, size, anchor: "middle" });
    } else {
      texts.push({ text, x: total / 2, y, size, anchor: "middle" });
    }
  }
  return { moduleMm, width: total, height: h, area: { x: 0, y: 0, w: total, h }, bars, texts, modules: { across: n, down: 1 } };
};

/** The bars as one SVG path, in module units. */
export const barsPath = (bars: ModuleRect[]): string => {
  const r = (v: number) => String(Math.round(v * 1000) / 1000);
  return bars.map((b) => tr("barcode.index.mXYHWV", { x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h), value: r(-b.w) })).join("");
};

/* -------------------------------------------------------------------------
 * A layer, ready to draw — and how well it will scan
 * ---------------------------------------------------------------------- */

export type BarcodeView =
  | { ok: true; value: string; symbol: BarcodeSymbol; layout: BarcodeLayout }
  | { ok: false; value: string | null; error: string };

export const errorLevelOf = (el: BarcodeElement): QrErrorLevel => el.errorLevel ?? "M";
export const showsText = (el: BarcodeElement): boolean => symbologyDef(el.symbology).kind === "linear" && el.showText !== false;

/** Everything needed to draw a barcode layer that says `value`. */
export const barcodeView = (el: BarcodeElement, value: ResolvedValue): BarcodeView => {
  if (!value.ok) return { ok: false, value: null, error: value.error };
  const encoded = encodeBarcode(el.symbology, value.value, errorLevelOf(el));
  if (!encoded.ok) return { ok: false, value: value.value, error: encoded.error };
  return { ok: true, value: value.value, symbol: encoded.code, layout: layoutBarcode(encoded.code, el.width, el.height, el.quietZone, showsText(el)) };
};

const mmText = (mm: number) => `${Math.round(mm * 100) / 100} mm`;

/**
 * Reasons a code that draws fine might still not scan off paper: bars too
 * fine for a printer to hold, or too little clear margin. Each says what
 * to change.
 */
export const scanWarnings = (el: BarcodeElement, layout: BarcodeLayout): string[] => {
  const def = symbologyDef(el.symbology);
  const out: string[] = [];
  if (layout.moduleMm < def.minModule - 1e-9) {
    const total = layout.modules.across + 2 * Math.max(0, el.quietZone);
    const need = def.minModule * total;
    out.push(
      def.kind === "matrix"
        ? tr("barcode.index.itsModulesAreModulemmFinerThan", { moduleMm: mmText(layout.moduleMm), minModule: mmText(def.minModule), need: mmText(need) })
        : tr("barcode.index.itsNarrowestBarIsModulemmFiner", { moduleMm: mmText(layout.moduleMm), minModule: mmText(def.minModule), label: def.label, need: mmText(need), isCode128: el.symbology === "code128" })
    );
  }
  if (el.quietZone < def.minQuiet) {
    out.push(tr("barcode.index.labelNeedsAQuietZoneOf", { label: def.label, minQuiet: def.minQuiet, quietZone: el.quietZone }));
  }
  if (def.kind === "linear") {
    const barMm = Math.min(...layout.bars.map((b) => b.h)) * layout.moduleMm;
    if (barMm < 5) out.push(tr("barcode.index.itsBarsAreOnlyBarmmTall", { barMm: mmText(barMm) }));
  }
  return out;
};

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** The patch that turns a barcode into another kind: its usual shape and quiet zone, where the old kind's were still in place. */
export const symbologyPatch = (el: BarcodeElement, next: BarcodeSymbology, label: { width: number; height: number }): Partial<BarcodeElement> => {
  const was = symbologyDef(el.symbology);
  const def = symbologyDef(next);
  const patch: Partial<BarcodeElement> = { symbology: next };
  if (el.quietZone === was.minQuiet) patch.quietZone = def.minQuiet;
  if (el.name === was.label) patch.name = def.label;
  if (el.value === was.sample) patch.value = def.sample;
  if (was.kind !== def.kind) {
    // A square suits a QR Code and a wide strip a linear code: swap one for the other about the same centre.
    const width = Math.min(def.size.width, label.width);
    const height = def.kind === "matrix" ? Math.min(width, def.size.height, label.height) : Math.min(def.size.height, label.height);
    const w = def.kind === "matrix" ? height : width;
    patch.width = round3(w);
    patch.height = round3(height);
    patch.x = round3(el.x + el.width / 2 - w / 2);
    patch.y = round3(el.y + el.height / 2 - height / 2);
    patch.lockAspect = def.kind === "matrix" ? true : undefined;
  }
  return patch;
};

/* -------------------------------------------------------------------------
 * Stored layers
 * ---------------------------------------------------------------------- */

const SYMBOLOGY_IDS = SYMBOLOGIES.map((s) => s.id);

export const normalizeBarcodeSource = (value: unknown): BarcodeSource | undefined => {
  if (!isRecord(value)) return undefined;
  if (value.kind === "layer" && typeof value.id === "string" && value.id) return { kind: "layer", id: value.id.slice(0, 100) };
  if (value.kind === "serial") {
    return { kind: "serial", prefix: asString(value.prefix, "", 40), suffix: asString(value.suffix, "", 40), padTo: Math.min(asInteger(value.padTo, 0, 0), 12) };
  }
  return undefined;
};

/** The barcode's own fields, read defensively from a stored layer. */
export const normalizeBarcodeFields = (value: Record<string, unknown>): Pick<BarcodeElement, "symbology" | "value" | "valueFrom" | "quietZone" | "errorLevel" | "showText"> => {
  const symbology = asEnum(value.symbology, SYMBOLOGY_IDS, "qr");
  const valueFrom = normalizeBarcodeSource(value.valueFrom);
  const errorLevel = asEnum(value.errorLevel, ["L", "M", "Q", "H"] as const, "M");
  return {
    symbology,
    value: asString(value.value, "", MAX_BARCODE_VALUE),
    ...(valueFrom ? { valueFrom } : {}),
    quietZone: Math.min(asInteger(value.quietZone, symbologyDef(symbology).minQuiet, 0), MAX_QUIET_ZONE),
    // Optional fields are only written when they differ from the default.
    ...(errorLevel !== "M" ? { errorLevel } : {}),
    ...(asBoolean(value.showText, true) ? {} : { showText: false }),
  };
};

/** The fields a new barcode of this kind starts with. */
export const newBarcodeFields = (symbology: BarcodeSymbology): Pick<BarcodeElement, "symbology" | "value" | "quietZone"> => {
  const def = symbologyDef(symbology);
  return { symbology, value: def.sample, quietZone: def.minQuiet };
};

/**
 * A copy of the layer that carries its value itself, for drawing it away
 * from its design (a thumbnail): the same object comes back while the value
 * is unchanged, so nothing redraws for nothing.
 */
const standalone = new WeakMap<BarcodeElement, { value: string; out: BarcodeElement }>();
export const standaloneBarcode = (el: BarcodeElement, elements: readonly LabelElement[], number: number): BarcodeElement => {
  if (!el.valueFrom) return el;
  const v = barcodeValue(el, elements, number);
  // A broken tie shows as one: an empty value can't be encoded.
  const value = v.ok ? v.value : "";
  const hit = standalone.get(el);
  if (hit && hit.value === value) return hit.out;
  const { valueFrom: _from, ...rest } = el;
  void _from;
  const out: BarcodeElement = { ...rest, value };
  standalone.set(el, { value, out });
  return out;
};
