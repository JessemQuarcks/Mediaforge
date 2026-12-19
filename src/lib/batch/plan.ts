/**
 * File ▸ Batch process…: everything about a batch that can be worked out
 * without touching a pixel — what the settings are, how big each picture
 * comes out, what each file is called, and whether an action can run in a
 * batch at all.
 *
 * Pure, with no React and no document: the pool's workers import the sizing
 * from here too.
 */
import type { FilterSettings } from "../../types";
import type { ResizeSettings } from "./size";
import { MAX_OUTPUT_PX } from "./size";

export type { PxSize, ResizeMode, ResizeSettings } from "./size";
export { MAX_OUTPUT_PX, targetSize } from "./size";
import type { ActionDef } from "../actions/model";
import { playable } from "../actions/model";
import { tr } from "../../i18n";
import { fixed } from "../../i18n/format";

/* ---------------------------------------------------------------------
 * Settings
 * ------------------------------------------------------------------ */

/** A format a picture can be written in. */
export type OutFormat = "png" | "jpeg" | "webp";
/** …or "original": each picture keeps its own, where a browser can write it. */
export type BatchFormat = OutFormat | "original";

export const SEPARATORS = ["-", "_", " ", ""] as const;
export type Separator = (typeof SEPARATORS)[number];

export interface NamingSettings {
  /** The name each file starts from: its own, or the same text for all. */
  base: "original" | "custom";
  custom: string;
  prefix: string;
  suffix: string;
  /** Add a running number. Always on with a custom name: nothing else tells the files apart. */
  sequence: boolean;
  start: number;
  /** Fewest digits, padded with zeros: 3 → 001. More are used when the numbers need them. */
  digits: number;
  separator: Separator;
}

/** What to do when the folder already holds a file of that name. */
export type ExistsPolicy = "rename" | "overwrite" | "skip";

export interface BatchSettings {
  /** The action played on every picture; null converts, resizes and renames only. */
  actionId: string | null;
  /** A saved script run on every picture, after the action (see lib/scripting); null for none. */
  scriptId: string | null;
  format: BatchFormat;
  /** 1–100, for JPEG and WebP. */
  quality: number;
  resize: ResizeSettings;
  naming: NamingSettings;
  onExists: ExistsPolicy;
}

export const DEFAULT_BATCH: BatchSettings = {
  actionId: null,
  scriptId: null,
  format: "original",
  quality: 90,
  resize: { mode: "original", percent: 50, width: 1920, height: 1080, edge: 2048, enlarge: false },
  naming: { base: "original", custom: "image", prefix: "", suffix: "", sequence: false, start: 1, digits: 3, separator: "-" },
  onExists: "rename",
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fallback);
const int = (v: unknown, min: number, max: number, fallback: number) => Math.round(num(v, min, max, fallback));
const text = (v: unknown, fallback: string, max = 80) => (typeof v === "string" ? v.slice(0, max) : fallback);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

/** Settings read back from storage: anything unusable falls back to the default. */
export const sanitizeBatch = (raw: unknown): BatchSettings => {
  const d = DEFAULT_BATCH;
  const r = isRecord(raw) ? raw : {};
  const rs = isRecord(r.resize) ? r.resize : {};
  const n = isRecord(r.naming) ? r.naming : {};
  return {
    actionId: typeof r.actionId === "string" && r.actionId ? r.actionId.slice(0, 200) : null,
    scriptId: typeof r.scriptId === "string" && r.scriptId ? r.scriptId.slice(0, 200) : null,
    format: oneOf(r.format, ["original", "png", "jpeg", "webp"] as const, d.format),
    quality: int(r.quality, 1, 100, d.quality),
    resize: {
      mode: oneOf(rs.mode, ["original", "scale", "fit", "width", "height", "longEdge"] as const, d.resize.mode),
      percent: num(rs.percent, 1, 1000, d.resize.percent),
      width: int(rs.width, 1, MAX_OUTPUT_PX, d.resize.width),
      height: int(rs.height, 1, MAX_OUTPUT_PX, d.resize.height),
      edge: int(rs.edge, 1, MAX_OUTPUT_PX, d.resize.edge),
      enlarge: typeof rs.enlarge === "boolean" ? rs.enlarge : d.resize.enlarge,
    },
    naming: {
      base: oneOf(n.base, ["original", "custom"] as const, d.naming.base),
      custom: text(n.custom, d.naming.custom),
      prefix: text(n.prefix, d.naming.prefix),
      suffix: text(n.suffix, d.naming.suffix),
      sequence: typeof n.sequence === "boolean" ? n.sequence : d.naming.sequence,
      start: int(n.start, 0, 99_999_999, d.naming.start),
      digits: int(n.digits, 1, 8, d.naming.digits),
      separator: oneOf(n.separator, SEPARATORS, d.naming.separator),
    },
    onExists: oneOf(r.onExists, ["rename", "overwrite", "skip"] as const, d.onExists),
  };
};

/* ---------------------------------------------------------------------
 * Formats
 * ------------------------------------------------------------------ */

export const OUT_FORMATS: { value: OutFormat; label: string; extension: string; mime: string }[] = [
  { value: "png", label: "PNG", extension: "png", mime: "image/png" },
  { value: "jpeg", label: "JPEG", extension: "jpg", mime: "image/jpeg" },
  { value: "webp", get label() { return tr("batch.plan.webp"); }, extension: "webp", mime: "image/webp" },
];

export const outFormatInfo = (format: OutFormat) => OUT_FORMATS.find((f) => f.value === format) ?? OUT_FORMATS[0];

/** Formats with a quality setting. */
export const isLossy = (format: OutFormat) => format !== "png";
/** Formats that keep transparency; the rest are written on white. */
export const keepsAlpha = (format: OutFormat) => format !== "jpeg";

const extensionOf = (name: string) => /\.([^./\\]+)$/.exec(name)?.[1].toLowerCase() ?? "";

/**
 * The format one picture is written in. "Same as original" keeps PNG, JPEG
 * and WebP; anything a browser reads but cannot write (GIF, BMP, AVIF, SVG)
 * becomes PNG, which loses nothing. Without WebP here, WebP becomes PNG too.
 */
export const formatFor = (file: { name: string; type?: string }, format: BatchFormat, canWebp = true): OutFormat => {
  if (format !== "original") return format;
  const type = (file.type ?? "").toLowerCase();
  const ext = extensionOf(file.name);
  if (type === "image/jpeg" || type === "image/jpg" || (!type && (ext === "jpg" || ext === "jpeg"))) return "jpeg";
  if ((type === "image/webp" || (!type && ext === "webp")) && canWebp) return "webp";
  return "png";
};

/* ---------------------------------------------------------------------
 * Dimensions
 * ------------------------------------------------------------------ */

/** The resize in words, for the summary line: "fit inside 1920 × 1080 px". */
export const describeResize = (r: ResizeSettings): string => {
  switch (r.mode) {
    case "original":
      return tr("batch.plan.originalSize");
    case "scale":
      return tr("batch.plan.percentOfTheOriginal", { percent: Math.round(r.percent * 100) / 100 });
    case "fit":
      return tr("batch.plan.fittedInsideWidthHeightPx", { width: r.width, height: r.height, enlarge: r.enlarge });
    case "width":
      return tr("batch.plan.widthPxWideUp", { width: r.width, enlarge: r.enlarge });
    case "height":
      return tr("batch.plan.heightPxTallUp", { height: r.height, enlarge: r.enlarge });
    case "longEdge":
      return tr("batch.plan.edgePxOnTheLongUp", { edge: r.edge, enlarge: r.enlarge });
  }
};

/* ---------------------------------------------------------------------
 * Names
 * ------------------------------------------------------------------ */

/** "holiday/IMG_0042.JPG" → "IMG_0042". */
export const stemOf = (name: string): string => {
  const file = name.split(/[\\/]/).pop() ?? "";
  return file.replace(/\.[^.]+$/, "") || file;
};

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A name every file system takes: no separators or control characters, not a device name, not endless. */
export const safeFileStem = (stem: string): string => {
  let s = Array.from(stem, (ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? "_" : ch)).join("");
  s = s.replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  if (!s) s = "image";
  if (RESERVED.test(s)) s = `_${s}`;
  return s.slice(0, 180);
};

/** Whether the names carry a running number: asked for, or needed (one custom name for every file). */
export const usesSequence = (naming: NamingSettings) => naming.sequence || naming.base === "custom";

/** How many digits the numbers are written with: what was asked for, or more where the last number needs them. */
export const sequenceDigits = (naming: NamingSettings, count: number) =>
  Math.max(naming.digits, String(naming.start + Math.max(0, count - 1)).length);

/**
 * What each output file is called, in order. A sequence number follows a
 * picture's place in the list, so a picture that fails leaves a gap rather
 * than renumbering the rest. Two that would share a name (the same file name
 * from two folders, or `a.png` and `a.jpg` both becoming JPEG) are told
 * apart with " (2)", " (3)"…: no output ever overwrites another.
 */
export const planNames = (files: { name: string }[], formats: OutFormat[], naming: NamingSettings): string[] => {
  const seq = usesSequence(naming);
  const digits = sequenceDigits(naming, files.length);
  const taken = new Set<string>();
  return files.map((file, i) => {
    const base = naming.base === "custom" ? naming.custom : stemOf(file.name);
    const number = seq ? `${naming.separator}${String(naming.start + i).padStart(digits, "0")}` : "";
    const stem = safeFileStem(`${naming.prefix}${base}${naming.suffix}${number}`);
    const ext = outFormatInfo(formats[i] ?? "png").extension;
    let name = `${stem}.${ext}`;
    // File systems that ignore case would still see these as one file.
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${stem} (${n}).${ext}`;
    taken.add(name.toLowerCase());
    return name;
  });
};

/** `name` with " (n)" before its extension. */
export const numberedName = (name: string, n: number): string => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
};

/** Pictures in a steady order: by name, with numbers read as numbers (`img2` before `img10`). */
export const sortFiles = <T extends { name: string; webkitRelativePath?: string }>(files: T[]): T[] => {
  const key = (f: T) => f.webkitRelativePath || f.name;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return [...files].sort((a, b) => collator.compare(key(a), key(b)));
};

/* ---------------------------------------------------------------------
 * Actions in a batch
 * ------------------------------------------------------------------ */

/**
 * Commands a batch can't run: they work through the editor itself (the
 * foreground colour and paint target of a fill) or on what it remembers
 * (the last selection).
 */
const NOT_IN_BATCH: Record<string, string> = {
  get fill() { return tr("batch.plan.fillWorksOnTheEditorsPaint"); },
  reselect: "there is no earlier selection to bring back in a batch",
};

export interface BatchSupport {
  /** Steps that will play. */
  steps: number;
  /** Steps that are switched on but can't run in a batch, and why. */
  blocked: { label: string; reason: string }[];
}

/** Whether `action` can run on pictures in a batch: every step that is switched on has to. */
export const batchSupport = (action: ActionDef): BatchSupport => {
  const steps = action.steps.filter(playable);
  const blocked: BatchSupport["blocked"] = [];
  for (const step of steps) {
    for (const op of step.ops) {
      const reason = op.op === "command" ? NOT_IN_BATCH[op.command.type] : undefined;
      if (reason) {
        blocked.push({ label: step.label, reason });
        break;
      }
    }
  }
  return { steps: steps.length, blocked };
};

/**
 * Filters that may draw past the picture's own box (a warp pulling it out
 * of its frame): those need the document the picture sits in.
 */
const NEEDS_DOCUMENT = new Set(["puppetWarp", "perspectiveWarp"]);

/**
 * The filters of an action that is nothing but filters on the picture —
 * the commonest thing to batch — in the order they apply; null for any
 * other action. Such an action needs no document at all: a worker can open
 * the picture, filter it, resize it and compress it without the main thread
 * touching a pixel.
 */
export const filterOnlyStack = (action: ActionDef): FilterSettings[] | null => {
  const out: FilterSettings[] = [];
  for (const step of action.steps.filter(playable)) {
    for (const op of step.ops) {
      if (op.op !== "command" || op.command.type !== "filter" || NEEDS_DOCUMENT.has(op.command.settings.kind)) return null;
      out.push(op.command.settings);
    }
  }
  return out.length ? out : null;
};

/* ---------------------------------------------------------------------
 * In words
 * ------------------------------------------------------------------ */

export const formatBytes = (bytes: number): string => {
  if (bytes < 1000) return `${Math.max(0, Math.round(bytes))} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value >= 99.5 ? Math.round(value) : fixed(value, 1)} ${units[unit]}`;
};

export const formatDuration = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return tr("batch.plan.mMinS", { m, s: String(s % 60).padStart(2, "0") });
  return tr("batch.plan.mHM2Min", { m: Math.floor(m / 60), m2: String(m % 60).padStart(2, "0") });
};
