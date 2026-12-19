/**
 * Variable data beyond text: a layer's visibility, colour or picture decided
 * per record by the run's data — straight from a column, or by rules ("when
 * Organic is yes", "when Price is more than 10") — and single records put
 * right by hand without touching the rules the rest still follow.
 */
import type { DataBinding, DataBindingProperty, DataRule, DataRuleOp, LabelDesign, LabelElement, TextElement } from "../types";
import { asCssValue, asImageSrc } from "./sanitize";

export const MAX_BINDINGS = 60;
export const MAX_RULES = 30;
export const MAX_BINDING_IMAGES = 40;

export const BINDING_PROPERTIES: readonly DataBindingProperty[] = ["visible", "color", "image"];
export const RULE_OPS: readonly DataRuleOp[] = ["yes", "no", "is", "isNot", "contains", "gt", "gte", "lt", "lte", "empty", "filled"];
/** The rules that read the cell alone, with nothing to compare it with. */
export const opTakesValue = (op: DataRuleOp): boolean => !(op === "yes" || op === "no" || op === "empty" || op === "filled");

export const SHOW = "show";
export const HIDE = "hide";

/** What an override is filed under: a binding's property of a layer, or a layer's text. */
export const overrideKey = (layerId: string, property: DataBindingProperty | "text"): string => `${layerId}:${property}`;

/* ------------------------------------------------------------------ reading cells */

const NO_WORDS = new Set(["", "no", "n", "false", "f", "0", "off", "none", "nein", "non", "falsch", "-", "–", "—", "✗", "✘"]);

/** A cell read as yes or no: empty and the words for "no" are no, anything else is yes. */
export const cellSaysYes = (cell: string): boolean => !NO_WORDS.has(cell.trim().toLowerCase());

const NUMBER = /^\s*(?:\p{L}{2,3}\s+)?[\p{Sc}\s]*([-−+]?)[\p{Sc}\s]*(\d[\d.,\s'’]*|[.,]\d+)\s*\D*$/u;

/**
 * A cell read as a number, as spreadsheets write them: "12", "€ 4,50",
 * "$1,299.00", "1.299,00 EUR", "15 %", "250 g". Null when it is not one.
 */
export const cellNumber = (cell: string): number | null => {
  const match = NUMBER.exec(cell);
  if (!match) return null;
  let digits = match[2].replace(/[\s'’]/g, "").replace(/[.,]+$/, "");
  const dot = digits.lastIndexOf(".");
  const comma = digits.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) {
    // Both: the later one is the decimal mark, the other groups thousands.
    const [decimal, group] = dot > comma ? [".", ","] : [",", "."];
    digits = digits.split(group).join("");
    if (digits.split(decimal).length > 2) return null;
    digits = digits.replace(decimal, ".");
  } else if (dot >= 0 || comma >= 0) {
    const mark = dot >= 0 ? "." : ",";
    const parts = digits.split(mark);
    if (parts.length > 2 || (mark === "," && parts.length === 2 && parts[1].length === 3 && /^\d{1,3}$/.test(parts[0]) && parts[0] !== "0")) {
      // "1,299" and "1.299.000": thousands, when they are grouped as such.
      if (!/^\d{1,3}$/.test(parts[0]) || parts.slice(1).some((p) => p.length !== 3)) return null;
      digits = parts.join("");
    } else digits = parts.join(".");
  }
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  return match[1] && match[1] !== "+" ? -n : n;
};

const NAMED_COLORS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral " +
    "cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange " +
    "darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey " +
    "dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo " +
    "ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink " +
    "lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine " +
    "mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose " +
    "moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru " +
    "pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue " +
    "slategray slategrey snow springgreen steelblue tan teal thistle tomato transparent turquoise violet wheat white whitesmoke yellow yellowgreen"
  ).split(" ")
);

/**
 * A cell (or a rule's result) read as a colour: a CSS colour name, a hex
 * colour with or without its "#", or rgb()/hsl(). Null when it is none.
 */
export const cellColor = (cell: string): string | null => {
  const t = cell.trim().toLowerCase();
  if (NAMED_COLORS.has(t.replace(/\s+/g, ""))) return t.replace(/\s+/g, "");
  if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(t)) return t;
  if (/^[0-9a-f]{6}$/.test(t)) return `#${t}`;
  if (/^(rgb|hsl)a?\([\d\s.,%/-]+\)$/.test(t)) return asCssValue(t, "") || null;
  return null;
};

/** "Pictures/Lemon.JPG" → "lemon": how a cell and a picture's file name are matched. */
export const imageKey = (name: string): string =>
  (name.trim().split(/[\\/]/).pop() ?? "")
    .replace(/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i, "")
    .trim()
    .toLowerCase();

/** The picture a cell (or a rule's result) names: one of the binding's by file name, or a web address. Null when neither. */
export const cellImage = (cell: string, binding: Pick<DataBinding, "images">): string | null => {
  const key = imageKey(cell);
  const named = key ? binding.images?.find((image) => imageKey(image.name) === key) : undefined;
  if (named) return named.src;
  return /^(https?:\/\/|data:image\/)/i.test(cell.trim()) ? asImageSrc(cell) || null : null;
};

/* ------------------------------------------------------------------ rules */

const same = (a: string, b: string) => {
  const x = cellNumber(a);
  const y = cellNumber(b);
  return x !== null && y !== null ? x === y : a.trim().toLowerCase() === b.trim().toLowerCase();
};

/** Whether a rule holds for a record. A comparison with something that is not a number never does. */
export const ruleHolds = (rule: Pick<DataRule, "column" | "op" | "value">, row: readonly string[]): boolean => {
  const cell = row[rule.column] ?? "";
  switch (rule.op) {
    case "yes":
      return cellSaysYes(cell);
    case "no":
      return !cellSaysYes(cell);
    case "empty":
      return cell.trim() === "";
    case "filled":
      return cell.trim() !== "";
    case "is":
      return same(cell, rule.value);
    case "isNot":
      return !same(cell, rule.value);
    case "contains":
      return rule.value.trim() !== "" && cell.toLowerCase().includes(rule.value.trim().toLowerCase());
    default: {
      const a = cellNumber(cell);
      const b = cellNumber(rule.value);
      if (a === null || b === null) return false;
      return rule.op === "gt" ? a > b : rule.op === "gte" ? a >= b : rule.op === "lt" ? a < b : a <= b;
    }
  }
};

/** Whether a result (a rule's, a cell's, an override's) is one this binding can give a layer. */
export const resultIsUsable = (binding: Pick<DataBinding, "property" | "images">, result: string): boolean =>
  binding.property === "visible"
    ? result === SHOW || result === HIDE
    : binding.property === "color"
      ? cellColor(result) !== null
      : cellImage(result, binding) !== null;

export interface Outcome {
  /** Written as a rule's result is; null leaves the layer as designed. */
  result: string | null;
  /** What decided: the index of a rule, the column's own cell, the fallback, or nothing. */
  from: number | "column" | "otherwise" | "design";
}

/**
 * What a binding gives its layer for one record, before any override: the
 * first rule that holds, else the column's own cell where it can be read,
 * else `otherwise`, else nothing (the layer as designed).
 */
export const bindingOutcome = (binding: DataBinding, row: readonly string[]): Outcome => {
  for (let i = 0; i < binding.rules.length; i += 1) {
    if (ruleHolds(binding.rules[i], row)) return { result: binding.rules[i].result, from: i };
  }
  if (binding.column !== undefined && binding.column >= 0) {
    const cell = row[binding.column] ?? "";
    if (binding.property === "visible") return { result: cellSaysYes(cell) ? SHOW : HIDE, from: "column" };
    if (resultIsUsable(binding, cell)) return { result: cell.trim(), from: "column" };
  }
  if (binding.otherwise) return { result: binding.otherwise, from: "otherwise" };
  return { result: null, from: "design" };
};

/* ------------------------------------------------------------------ layers */

/** What of this layer the data can decide: any layer's visibility, type and shape colours, an image layer's picture. */
export const bindableProperties = (el: LabelElement): DataBindingProperty[] => {
  const out: DataBindingProperty[] = ["visible"];
  if (el.type === "text" || el.type === "number" || el.type === "shape" || (el.type === "adjustment" && el.adjustment.kind === "solidColor")) out.push("color");
  if (el.type === "image") out.push("image");
  return out;
};

/** The layer's own colour, where it has one the data can change. */
export const layerColor = (el: LabelElement): string | null =>
  el.type === "text" || el.type === "number"
    ? el.typography.color
    : el.type === "shape"
      ? el.fill
      : el.type === "adjustment" && el.adjustment.kind === "solidColor"
        ? el.adjustment.color
        : null;

const withResult = (el: LabelElement, binding: DataBinding, result: string): LabelElement => {
  if (binding.property === "visible") {
    if (result !== SHOW && result !== HIDE) return el;
    const visible = result === SHOW;
    return el.visible === visible ? el : { ...el, visible };
  }
  if (binding.property === "color") {
    const color = cellColor(result);
    if (!color || layerColor(el) === color) return el;
    if (el.type === "text" || el.type === "number") return { ...el, typography: { ...el.typography, color } };
    if (el.type === "shape") return { ...el, fill: color };
    if (el.type === "adjustment" && el.adjustment.kind === "solidColor") return { ...el, adjustment: { ...el.adjustment, color } };
    return el;
  }
  if (el.type !== "image") return el;
  const src = cellImage(result, binding);
  return !src || src === el.src ? el : { ...el, src };
};

/**
 * The design as one record prints it, after its text is filled in: every
 * binding's outcome applied to its layer, then what was overridden for this
 * record alone. Layers nothing changes are the same objects as before, and a
 * record nothing changes gets the design itself.
 */
export const applyRecord = (
  design: LabelDesign,
  row: readonly string[],
  bindings: readonly DataBinding[] | undefined,
  overrides?: Record<string, string>
): LabelDesign => {
  const hasOverrides = !!overrides && Object.keys(overrides).length > 0;
  if (!bindings?.length && !hasOverrides) return design;
  let changed = false;
  const elements = design.elements.map((original): LabelElement => {
    let el = original;
    if (hasOverrides && (el.type === "text" || el.type === "number")) {
      const text = overrides[overrideKey(el.id, "text")];
      if (text !== undefined && !(el.type === "text" && el.text === text)) {
        const asText: TextElement = { ...el, type: "text", text };
        el = asText;
      }
    }
    for (const binding of bindings ?? []) {
      if (binding.layerId !== el.id) continue;
      const override = overrides?.[overrideKey(el.id, binding.property)];
      const result = override !== undefined && resultIsUsable(binding, override) ? override : bindingOutcome(binding, row).result;
      if (result !== null) el = withResult(el, binding, result);
    }
    if (el !== original) changed = true;
    return el;
  });
  return changed ? { ...design, elements } : design;
};

/** How many records have something overridden. */
export const overriddenCount = (overrides: Record<string, Record<string, string>> | undefined): number =>
  overrides ? Object.values(overrides).filter((o) => Object.keys(o).length > 0).length : 0;

const columnKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Bindings carried over to another file: each column they read is found
 * again by its name, and a rule whose column the new file lacks is dropped.
 * Loading next month's sheet keeps the rules made for this month's.
 */
export const remapBindings = (bindings: readonly DataBinding[], from: readonly string[], to: readonly string[]): DataBinding[] => {
  const keys = to.map(columnKey);
  const at = (column: number) => {
    const key = columnKey(from[column] ?? "");
    return key ? keys.indexOf(key) : -1;
  };
  return bindings.map((binding) => {
    const { column, ...rest } = binding;
    const direct = column === undefined ? -1 : at(column);
    return {
      ...rest,
      ...(direct >= 0 ? { column: direct } : {}),
      rules: binding.rules.map((rule) => ({ ...rule, column: at(rule.column) })).filter((rule) => rule.column >= 0),
    };
  });
};

/** Overrides after every record moved `by` rows (the first row becoming data, or column names again). */
export const shiftOverrides = (overrides: Record<string, Record<string, string>>, by: number): Record<string, Record<string, string>> => {
  const out: Record<string, Record<string, string>> = {};
  for (const [index, entries] of Object.entries(overrides)) {
    const at = Number(index) + by;
    if (at >= 0) out[at] = entries;
  }
  return out;
};

/** Whether a binding reads the data at all: a column of its own, or a rule. */
export const bindingDecides = (binding: DataBinding): boolean => (binding.column !== undefined && binding.column >= 0) || binding.rules.length > 0;

/**
 * Records a binding cannot do what the data asks for: a cell that is no
 * colour, a picture that was never added. Those print the layer as designed.
 */
export const unusableRecords = (binding: DataBinding, rows: readonly (readonly string[])[]): number => {
  if (binding.property === "visible") return 0;
  let n = 0;
  for (const row of rows) {
    const outcome = bindingOutcome(binding, row);
    if (outcome.result !== null) {
      if (!resultIsUsable(binding, outcome.result)) n += 1;
    } else if (binding.column !== undefined && (row[binding.column] ?? "").trim() !== "") n += 1;
  }
  return n;
};

/** A copy of an object without one of its keys. */
export const without = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const copy = { ...value };
  delete copy[key];
  return copy;
};
