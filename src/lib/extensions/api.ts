/**
 * The extension API, as the editor sees it: what an extension may declare
 * (filters, tools, the controls of their options), the values that travel
 * between the two, and the checks every one of them goes through on the way
 * in. An extension runs in a sandbox (see sandbox.ts) and nothing it sends
 * is trusted: a manifest, a list of controls, a picture — each is read
 * field by field here, and anything that isn't what the API says is
 * refused or put right, never passed on.
 *
 * The API is versioned. An extension says which version it was written for
 * (`api: 1`); a build provides the versions in `API_VERSIONS` and refuses an
 * extension that asks for another, by name, rather than running it wrong.
 * A new version is added beside the old ones — what version 1 promises
 * stays as it is. Version 2 adds *commands*: things an extension does to the
 * document, through the same `app` a script in the console is handed (see
 * lib/scripting).
 *
 * Pure, and shared with the tests: no sandbox, no storage.
 */
import { tr } from "../../i18n";

/** The API versions this build provides, oldest first. */
export const API_VERSIONS: readonly number[] = [1, 2];

/* ------------------------------------------------------------------ limits */

export const MAX_SOURCE_BYTES = 1024 * 1024;
export const MAX_EXTENSIONS = 32;
export const MAX_FILTERS = 64;
export const MAX_TOOLS = 32;
export const MAX_COMMANDS = 64;
export const MAX_CONTROLS = 40;
export const MAX_CHOICES = 100;
/** The most pixels a picture sent to or taken from an extension may have. */
export const MAX_PIXELS = 64_000_000;
const NAME = 80;
const TEXT = 400;
const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** A failure with a message fit to show as it is. */
export class ExtensionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExtensionError"; // i18n-ignore
  }
}

/* ------------------------------------------------------------------ options */

export type OptionValue = number | boolean | string;
export type OptionValues = Record<string, OptionValue>;

interface ControlBase {
  /** Not shown (its value is kept). */
  hidden?: boolean;
  /** Shown, but not to be changed. */
  disabled?: boolean;
}

/**
 * One control of a filter's or a tool's options. The extension describes
 * them; the editor draws them with its own controls, so they look and
 * behave like the rest of it — and cannot reach it.
 */
export type Control =
  | (ControlBase & { type: "slider" | "number"; id: string; label: string; min: number; max: number; step: number; unit?: string; default: number })
  | (ControlBase & { type: "toggle"; id: string; label: string; default: boolean })
  | (ControlBase & { type: "select"; id: string; label: string; choices: { value: string; label: string }[]; default: string })
  | (ControlBase & { type: "color"; id: string; label: string; default: string })
  | (ControlBase & { type: "text"; id: string; label: string; maxLength: number; default: string })
  | { type: "note"; text: string };

export type ValueControl = Exclude<Control, { type: "note" }>;
export const isValueControl = (c: Control): c is ValueControl => c.type !== "note";

/** How far a filter spreads what it draws past where it was, in document px: a fixed distance, or one that follows an option. */
export type Reach = number | { option: string; times: number; plus: number };

export interface FilterInfo {
  id: string;
  name: string;
  description: string;
  /** The controls as they stand with every option at its default. */
  options: Control[];
  /** The controls depend on the values: ask again when one changes. */
  dynamic: boolean;
  reach: Reach;
}

export type ToolCursor = "crosshair" | "default" | "cell" | "none";
export const TOOL_CURSORS: readonly ToolCursor[] = ["crosshair", "default", "cell", "none"];

export interface ToolInfo {
  id: string;
  name: string;
  description: string;
  options: Control[];
  dynamic: boolean;
  cursor: ToolCursor;
}

/** Something an extension does to the document: it appears in File ▸ Scripts and in the script console. */
export interface CommandInfo {
  id: string;
  name: string;
  description: string;
  options: Control[];
  dynamic: boolean;
}

/** What an extension said of itself when it loaded. */
export interface Manifest {
  api: number;
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  filters: FilterInfo[];
  tools: ToolInfo[];
  /** API version 2 and later. */
  commands: CommandInfo[];
}

/* ------------------------------------------------------------------ reading what an extension sent */

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
/** Short plain text: control characters (line breaks, bells) become spaces, and it is cut to length. */
const str = (v: unknown, max: number): string => {
  if (typeof v !== "string") return "";
  let out = "";
  for (const ch of v.slice(0, max * 4)) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? " " : ch;
  }
  return out.replace(/ +/g, " ").trim().slice(0, max);
};
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** A colour an extension may use: hex, as `#rgb`, `#rrggbb` or `#rrggbbaa`. */
export const readColor = (v: unknown, fallback: string): string => (typeof v === "string" && HEX.test(v.trim()) ? v.trim().toLowerCase() : fallback);

/** The controls an extension described, or an error naming what is wrong with them. */
export const readControls = (raw: unknown): Control[] => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ExtensionError(tr("extensions.api.optionsMustBeAList"));
  if (raw.length > MAX_CONTROLS) throw new ExtensionError(tr("extensions.api.tooManyOptions", { max: MAX_CONTROLS }));
  const seen = new Set<string>();
  return raw.map((entry: unknown, index): Control => {
    const bad = (what: string) => new ExtensionError(tr("extensions.api.optionIsNotValid", { n: index + 1, what }));
    if (!isRec(entry)) throw bad("—");
    const type = entry.type;
    if (type === "note") return { type, text: str(entry.text, TEXT) };
    const id = typeof entry.id === "string" ? entry.id : "";
    if (!ID.test(id) || seen.has(id)) throw bad(tr("extensions.api.itsId"));
    seen.add(id);
    const base = { id, label: str(entry.label, NAME) || id, ...(entry.hidden === true ? { hidden: true } : {}), ...(entry.disabled === true ? { disabled: true } : {}) };
    switch (type) {
      case "slider":
      case "number": {
        const min = num(entry.min);
        const max = num(entry.max);
        if (min === null || max === null || !(max > min)) throw bad(tr("extensions.api.itsRange"));
        const step = num(entry.step);
        const fallback = num(entry.default) ?? min;
        const unit = str(entry.unit, 8);
        return { ...base, type, min, max, step: step !== null && step > 0 ? step : (max - min) / 100, default: Math.min(max, Math.max(min, fallback)), ...(unit ? { unit } : {}) };
      }
      case "toggle":
        return { ...base, type, default: entry.default === true };
      case "select": {
        const list = Array.isArray(entry.choices) ? entry.choices.slice(0, MAX_CHOICES) : [];
        const choices = list
          .map((c: unknown) => (isRec(c) && typeof c.value === "string" ? { value: c.value.slice(0, NAME), label: str(c.label, NAME) || c.value.slice(0, NAME) } : typeof c === "string" ? { value: c.slice(0, NAME), label: str(c, NAME) || c.slice(0, NAME) } : null))
          .filter((c): c is { value: string; label: string } => c !== null && c.value !== "")
          .filter((c, i, all) => all.findIndex((o) => o.value === c.value) === i);
        if (choices.length === 0) throw bad(tr("extensions.api.itsChoices"));
        const wanted = typeof entry.default === "string" ? entry.default : "";
        return { ...base, type, choices, default: choices.some((c) => c.value === wanted) ? wanted : choices[0].value };
      }
      case "color":
        return { ...base, type, default: readColor(entry.default, "#000000") };
      case "text": {
        const maxLength = Math.min(Math.max(Math.round(num(entry.maxLength) ?? 200), 1), 2000);
        return { ...base, type, maxLength, default: typeof entry.default === "string" ? entry.default.slice(0, maxLength) : "" };
      }
      default:
        throw bad(tr("extensions.api.itsType"));
    }
  });
};

/** One value, made to fit its control: clamped, snapped to a choice, cut to length — or the default. */
const fit = (control: ValueControl, value: unknown): OptionValue => {
  switch (control.type) {
    case "slider":
    case "number": {
      const n = num(value);
      return n === null ? control.default : Math.min(control.max, Math.max(control.min, n));
    }
    case "toggle":
      return typeof value === "boolean" ? value : control.default;
    case "select":
      return typeof value === "string" && control.choices.some((c) => c.value === value) ? value : control.default;
    case "color":
      return readColor(value, control.default);
    case "text":
      return typeof value === "string" ? value.slice(0, control.maxLength) : control.default;
  }
};

/**
 * The values for these controls: each from `values` where it fits its
 * control, else the control's default. Nothing the controls don't name is
 * kept, so an extension is only ever handed what it asked for.
 */
export const fitValues = (controls: readonly Control[], values: unknown): OptionValues => {
  const given = isRec(values) ? values : {};
  const out: OptionValues = {};
  for (const control of controls) if (isValueControl(control)) out[control.id] = fit(control, given[control.id]);
  return out;
};

const readReach = (raw: unknown, options: Control[]): Reach => {
  const n = num(raw);
  if (n !== null) return Math.min(Math.max(n, 0), 2000);
  if (isRec(raw) && typeof raw.option === "string" && options.some((c) => (c.type === "slider" || c.type === "number") && c.id === raw.option)) {
    return { option: raw.option, times: Math.min(Math.max(num(raw.times) ?? 1, 0), 100), plus: Math.min(Math.max(num(raw.plus) ?? 0, 0), 2000) };
  }
  return 0;
};

/** How far a filter spreads at these values, in document px. */
export const reachOf = (reach: Reach, values: OptionValues): number => {
  if (typeof reach === "number") return reach;
  const v = values[reach.option];
  return Math.min(Math.max((typeof v === "number" ? v : 0) * reach.times + reach.plus, 0), 2000);
};

const readParts = <T extends { id: string }>(raw: unknown, max: number, what: string, read: (entry: Rec, base: { id: string; name: string; description: string; options: Control[]; dynamic: boolean }) => T): T[] => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > max) throw new ExtensionError(tr("extensions.api.listIsNotValid", { what, max }));
  const seen = new Set<string>();
  return raw.map((entry: unknown) => {
    const id = isRec(entry) && typeof entry.id === "string" ? entry.id : "";
    if (!isRec(entry) || !ID.test(id) || seen.has(id)) throw new ExtensionError(tr("extensions.api.idIsNotValid", { what, id: str(id, 40) || "?" }));
    seen.add(id);
    return read(entry, { id, name: str(entry.name, NAME) || id, description: str(entry.description, TEXT), options: readControls(entry.options), dynamic: entry.dynamic === true });
  });
};

/**
 * The manifest an extension sent when it loaded, checked: its API version
 * is one this build provides, its ids are ids, its names are short plain
 * text, its controls are controls. Throws an `ExtensionError` saying what
 * is wrong otherwise.
 */
export const readManifest = (raw: unknown): Manifest => {
  if (!isRec(raw)) throw new ExtensionError(tr("extensions.api.didNotRegister"));
  const api = num(raw.api);
  if (api === null || !API_VERSIONS.includes(api)) {
    throw new ExtensionError(tr("extensions.api.needsApiVersion", { wanted: api === null ? "?" : String(api), provided: API_VERSIONS.join(", ") }));
  }
  const id = typeof raw.id === "string" ? raw.id : "";
  if (!ID.test(id)) throw new ExtensionError(tr("extensions.api.extensionIdIsNotValid"));
  const filters = readParts(raw.filters, MAX_FILTERS, tr("extensions.api.filters"), (entry, base): FilterInfo => ({ ...base, reach: readReach(entry.reach, base.options) }));
  const tools = readParts(raw.tools, MAX_TOOLS, tr("extensions.api.tools"), (entry, base): ToolInfo => ({
    ...base,
    cursor: TOOL_CURSORS.includes(entry.cursor as ToolCursor) ? (entry.cursor as ToolCursor) : "crosshair",
  }));
  // Commands came with version 2: an extension written for version 1 has none, whatever it lists.
  const commands = api >= 2 ? readParts(raw.commands, MAX_COMMANDS, tr("extensions.api.commands"), (_entry, base): CommandInfo => base) : [];
  if (filters.length + tools.length + commands.length === 0) throw new ExtensionError(api >= 2 ? tr("extensions.api.registersNoFilterToolOrCommand") : tr("extensions.api.registersNothing"));
  return {
    api,
    id,
    name: str(raw.name, NAME) || id,
    version: str(raw.version, 24) || "0",
    author: str(raw.author, NAME),
    description: str(raw.description, TEXT),
    filters,
    tools,
    commands,
  };
};

/* ------------------------------------------------------------------ pictures */

/** RGBA, 8 bits a channel, straight (not premultiplied) alpha, row by row from the top-left. */
export interface Picture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * Bytes as they arrive in a message: an array of 8-bit values, whichever
 * realm made it (so not `instanceof`) — as a clamped array over the same
 * memory. Null for anything else.
 */
export const readBytes = (data: unknown): Uint8ClampedArray | null => {
  const tag = Object.prototype.toString.call(data);
  if (tag !== "[object Uint8ClampedArray]" && tag !== "[object Uint8Array]") return null;
  const view = data as Uint8Array;
  return new Uint8ClampedArray(view.buffer, view.byteOffset, view.byteLength);
};

/**
 * A picture an extension sent back, checked: it is `width` × `height`,
 * and its data is exactly that many RGBA bytes. Anything else is an error —
 * never a picture of another size laid over the layer.
 */
export const readPicture = (raw: unknown, width: number, height: number): Picture => {
  const fail = () => new ExtensionError(tr("extensions.api.pictureIsNotValid", { width, height }));
  if (!isRec(raw) || raw.width !== width || raw.height !== height) throw fail();
  const bytes = readBytes(raw.data);
  if (!bytes || bytes.length !== width * height * 4) throw fail();
  return { width, height, data: bytes };
};

/** A rectangle of whole pixels, kept inside a `width` × `height` picture; null when none of it is inside. */
export const readRect = (raw: unknown, width: number, height: number): { x: number; y: number; width: number; height: number } | null => {
  if (!isRec(raw)) return null;
  const x = num(raw.x);
  const y = num(raw.y);
  const w = num(raw.width);
  const h = num(raw.height);
  if (x === null || y === null || w === null || h === null) return null;
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.min(height, Math.ceil(y + h));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
};
