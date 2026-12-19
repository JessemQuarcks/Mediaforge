/**
 * A print run's barcodes, checked before paper: a code tied to a layer or
 * the serial number says something different on every label, so one that
 * fits on label 1 can be unencodable — or too fine to scan — on label 100.
 */
import type { BarcodeElement, LabelDesign, PrintSettings } from "../../types";
import { activeData, rowDesign, runLength } from "../printData";
import { barcodeValue, errorLevelOf, symbologyDef } from "./index";
import { code128Values, encodeEan13 } from "./linear";
import { qrVersionFor } from "./qr";
import { tr } from "../../i18n";

/** Labels looked at; a longer run is checked this far. */
export const RUN_CHECK_LIMIT = 20000;

/**
 * How many modules across a value's symbol is, or the reason it has none.
 * Worked out without drawing the symbol, so a whole run can be checked.
 */
export const symbolWidth = (el: BarcodeElement, value: string): { ok: true; modules: number } | { ok: false; error: string } => {
  if (value === "") return { ok: false, error: tr("barcode.run.nothingToEncodeTheValueIs") };
  if (el.symbology === "qr") {
    const version = qrVersionFor(value, errorLevelOf(el));
    return version === null ? { ok: false, error: tr("barcode.run.moreThanAQrCodeCan") } : { ok: true, modules: 17 + 4 * version };
  }
  if (el.symbology === "ean13") {
    const r = encodeEan13(value);
    return r.ok ? { ok: true, modules: 95 } : r;
  }
  const values = code128Values(value);
  if (!values || value.length > 80) return { ok: false, error: values ? tr("barcode.run.tooLongForCode128Here") : tr("barcode.run.code128CantEncodeOneOf") };
  // Each symbol is 11 modules; then the check symbol and the 13-module stop.
  return { ok: true, modules: (values.length + 1) * 11 + 13 };
};

export interface RunIssue {
  /** The label's serial number. */
  number: number;
  layer: string;
  message: string;
}

export interface RunReport {
  /** Labels checked. */
  checked: number;
  /** Labels with a code that can't be made: they print without it. */
  invalid: number;
  /** Labels with a code finer than its kind scans at. */
  fine: number;
  first: RunIssue | null;
}

const NONE: RunReport = { checked: 0, invalid: 0, fine: 0, first: null };

/** Check every label of the run this design prints. */
export const checkRun = (design: LabelDesign, print: PrintSettings): RunReport => {
  const codes = design.elements.filter((e): e is BarcodeElement => e.type === "barcode" && e.visible);
  if (codes.length === 0) return NONE;
  const data = activeData(print, design);
  // A code that says the same on every label needs checking once.
  const varies = !!data || codes.some((c) => !!c.valueFrom);
  const count = varies ? Math.min(runLength(print, design), RUN_CHECK_LIMIT) : 1;
  const report: RunReport = { checked: count, invalid: 0, fine: 0, first: null };
  for (let i = 0; i < count; i += 1) {
    const number = print.startNumber + i;
    const elements = data ? rowDesign(design, data, i).elements : design.elements;
    let invalid = false;
    let fine = false;
    for (const original of codes) {
      const el = (data ? elements.find((e) => e.id === original.id) : original) as BarcodeElement;
      // Hidden on this label by the data: there is no code to check.
      if (!el.visible) continue;
      const value = barcodeValue(el, elements, number);
      const width = value.ok ? symbolWidth(el, value.value) : value;
      let message: string | null = null;
      if (!width.ok) {
        invalid = true;
        message = width.error;
      } else {
        const def = symbologyDef(el.symbology);
        const moduleMm = (def.kind === "matrix" ? Math.min(el.width, el.height) : el.width) / (width.modules + 2 * el.quietZone);
        if (moduleMm < def.minModule - 1e-9) {
          fine = true;
          message = `its ${def.kind === "matrix" ? "modules are" : "narrowest bar is"} ${Math.round(moduleMm * 100) / 100} mm, finer than the ${def.minModule} mm ${def.label} scans at`;
        }
      }
      if (message && !report.first) report.first = { number, layer: el.name, message };
    }
    if (invalid) report.invalid += 1;
    else if (fine) report.fine += 1;
  }
  return report;
};
