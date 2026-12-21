/**
 * Print runs driven by a spreadsheet: every row is one label, and the columns
 * pointed at text layers replace what those layers say; other layers can be
 * shown, coloured or pictured by the row (see `dataRules`). Without data a
 * run is the plain numbered series (see `numbering`).
 */
import type { DataBinding, LabelDesign, LabelElement, PrintData, PrintSettings, TextElement } from "../types";
import { tr } from "../i18n";
import { MAX_BINDINGS, MAX_BINDING_IMAGES, MAX_RULES, applyRecord, bindableProperties } from "./dataRules";
import { reflowFrames } from "./autoLayout/engine";
import { domMeasurer } from "./autoLayout/measure";

/** Columns a run can keep — each needs a layer to show it, so more is never useful. */
export const MAX_DATA_COLUMNS = 40;
export const MAX_CELL_LENGTH = 2000;

/** A layer a column can be pointed at. */
export type DataLayer = Extract<LabelElement, { type: "text" | "number" }>;

export const dataLayers = (design: LabelDesign): DataLayer[] =>
  design.elements.filter((e): e is DataLayer => e.type === "text" || e.type === "number");

/** The data driving this design's run, or null when it prints the numbered series. */
export const activeData = (print: PrintSettings, design: LabelDesign): PrintData | null =>
  print.data && print.data.designId === design.id && print.data.rows.length > 0 ? print.data : null;

/** How many labels the run prints: one per row with data, else `count`. */
export const runLength = (print: PrintSettings, design: LabelDesign): number =>
  activeData(print, design)?.rows.length ?? print.count;

/**
 * The design as one row prints it. A mapped text layer says what its cell
 * says; a mapped serial-number layer shows its cell as written, in place of
 * the counted number. Every other layer is the same object as before, so a
 * label redraws only what the row changed.
 */
export const applyRow = (
  design: LabelDesign,
  mapping: Record<string, number>,
  row: readonly string[]
): LabelDesign => {
  let changed = false;
  const elements = design.elements.map((el): LabelElement => {
    if (el.type !== "text" && el.type !== "number") return el;
    const column = mapping[el.id];
    if (column === undefined || column < 0) return el;
    const text = row[column] ?? "";
    if (el.type === "text" && el.text === text) return el;
    changed = true;
    if (el.type === "text") return { ...el, text };
    // Drawn as text: same box and typography, the cell instead of the count.
    const asText: TextElement = { ...el, type: "text", text };
    return asText;
  });
  return changed ? { ...design, elements } : design;
};

/**
 * The design as record `index` of the run prints it: its text filled in from
 * the row, the layers bound to the data shown, coloured and pictured as the
 * row decides, and whatever was overridden for this record alone on top.
 */
export const rowDesign = (
  design: LabelDesign,
  data: Pick<PrintData, "rows" | "mapping" | "bindings" | "overrides">,
  index: number
): LabelDesign => {
  const row = data.rows[index] ?? [];
  const filled = applyRecord(applyRow(design, data.mapping, row), row, data.bindings, data.overrides?.[index]);
  // Auto layout frames make room for this record's words (and close up round what it hides).
  return filled === design ? design : reflowFrames(design, filled, domMeasurer);
};

export interface DataTable {
  columns: string[];
  rows: string[][];
}

/** Splits parsed CSV rows into column names and data rows. */
export const toTable = (raw: string[][], hasHeader: boolean): DataTable => {
  const width = raw[0]?.length ?? 0;
  const numbered = Array.from({ length: width }, (_, i) => tr("printData.columnI", { i: i + 1 }));
  if (!hasHeader) return { columns: numbered, rows: raw };
  return {
    columns: numbered.map((fallback, i) => raw[0][i] || fallback),
    rows: raw.slice(1),
  };
};

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * A first guess at which column feeds which layer: a column named like the
 * layer ("Batch" → the layer "Batch"), or like what the layer says.
 */
export const guessMapping = (layers: DataLayer[], columns: string[]): Record<string, number> => {
  const mapping: Record<string, number> = {};
  const names = columns.map(norm);
  const taken = new Set<number>();
  for (const layer of layers) {
    const wanted = [norm(layer.name), layer.type === "text" ? norm(layer.text) : ""].filter(Boolean);
    const index = names.findIndex((name, i) => name !== "" && !taken.has(i) && wanted.includes(name));
    if (index >= 0) {
      mapping[layer.id] = index;
      taken.add(index);
    }
  }
  return mapping;
};

/** What a run keeps besides the columns pointed at text. Columns are indexes into the table, as in the mapping. */
export interface DataExtras {
  bindings?: readonly DataBinding[];
  /** Row index → what is overridden for that record. */
  overrides?: Record<string, Record<string, string>>;
}

/**
 * The run's data, ready to keep: only the columns some layer of the design
 * shows or some binding reads, re-indexed, and whatever points at layers
 * that no longer exist dropped.
 */
export const buildPrintData = (
  design: LabelDesign,
  fileName: string,
  table: DataTable,
  mapping: Record<string, number>,
  extras: DataExtras = {}
): PrintData => {
  const ids = new Set(dataLayers(design).map((l) => l.id));
  const used: number[] = [];
  /** Where a table column lands in the kept columns, or -1 when there is no room (or no such column). */
  const keep = (column: number): number => {
    if (!Number.isInteger(column) || column < 0 || column >= table.columns.length) return -1;
    const at = used.indexOf(column);
    if (at >= 0) return at;
    return used.length >= MAX_DATA_COLUMNS ? -1 : used.push(column) - 1;
  };
  const kept: Record<string, number> = {};
  for (const [id, column] of Object.entries(mapping)) {
    if (!ids.has(id)) continue;
    const at = keep(column);
    if (at >= 0) kept[id] = at;
  }

  const bindings: DataBinding[] = [];
  const bound = new Set<string>();
  for (const binding of extras.bindings ?? []) {
    const layer = design.elements.find((e) => e.id === binding.layerId);
    const key = `${binding.layerId}:${binding.property}`;
    if (!layer || !bindableProperties(layer).includes(binding.property) || bound.has(key) || bindings.length >= MAX_BINDINGS) continue;
    const column = binding.column === undefined ? -1 : keep(binding.column);
    const rules = binding.rules
      .slice(0, MAX_RULES)
      .map((rule) => ({ ...rule, column: keep(rule.column) }))
      .filter((rule) => rule.column >= 0);
    // Nothing reads the data: there is nothing for the run to decide.
    if (column < 0 && rules.length === 0) continue;
    bound.add(key);
    bindings.push({
      id: binding.id,
      layerId: binding.layerId,
      property: binding.property,
      ...(column >= 0 ? { column } : {}),
      rules,
      ...(binding.otherwise ? { otherwise: binding.otherwise } : {}),
      ...(binding.property === "image" && binding.images?.length ? { images: binding.images.slice(0, MAX_BINDING_IMAGES) } : {}),
    });
  }

  const overrides: Record<string, Record<string, string>> = {};
  for (const [index, entries] of Object.entries(extras.overrides ?? {})) {
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= table.rows.length) continue;
    const row: Record<string, string> = {};
    for (const [key, value] of Object.entries(entries)) {
      const text = key.endsWith(":text");
      if (text ? ids.has(key.slice(0, -5)) : bound.has(key)) row[key] = value.slice(0, MAX_CELL_LENGTH);
    }
    if (Object.keys(row).length) overrides[at] = row;
  }

  return {
    fileName,
    designId: design.id,
    columns: used.map((c) => table.columns[c]),
    rows: table.rows.map((row) => used.map((c) => (row[c] ?? "").slice(0, MAX_CELL_LENGTH))),
    mapping: kept,
    ...(bindings.length ? { bindings } : {}),
    ...(Object.keys(overrides).length ? { overrides } : {}),
  };
};

export interface Paper {
  id: string;
  label: string;
  /** mm */
  width: number;
  height: number;
}

export const PAPERS: Paper[] = [
  { id: "a4", label: "A4", width: 210, height: 297 },
  { id: "letter", get label() { return tr("printData.usLetter"); }, width: 215.9, height: 279.4 },
  { id: "a4-landscape", get label() { return tr("printData.a4Landscape"); }, width: 297, height: 210 },
  { id: "letter-landscape", get label() { return tr("printData.usLetterLandscape"); }, width: 279.4, height: 215.9 },
];

/** The page margin the print stylesheet sets (`@page` in index.css), in mm. */
export const PAGE_MARGIN = 8;

/**
 * How the print sheet fills a page: labels flow left to right and wrap, `gap`
 * apart, inside the page margin. A label larger than the page still gets a
 * page to itself.
 */
export const sheetLayout = (
  label: { width: number; height: number },
  gap: number,
  paper: Paper
): { columns: number; rows: number; perPage: number } => {
  // A hair of slack: 3 × 70 mm must fit a 210 mm page however the sums round.
  const fit = (space: number, size: number) => Math.max(1, Math.floor((space + gap + 1e-6) / (size + gap)));
  const columns = fit(paper.width - 2 * PAGE_MARGIN, label.width);
  const rows = fit(paper.height - 2 * PAGE_MARGIN, label.height);
  return { columns, rows, perPage: columns * rows };
};
