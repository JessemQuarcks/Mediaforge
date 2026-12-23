/**
 * Reading a typography back from a save, an import or the workspace prefs:
 * every field is checked and clamped. The optional fields (strikethrough,
 * small caps, baseline shift, indents, paragraph spacing, justification,
 * hyphenation, language and tab stops) are only kept when they do something,
 * so an untouched layer saves exactly as it always did.
 */
import type { TabAlign, TabStop, TextAlignLast, TypeLanguage, Typography } from "../types";
import { DEFAULT_TYPOGRAPHY } from "./defaults";
import { asBoolean, asCssValue, asEnum, asNumber, asPositive, isRecord } from "./sanitize";

export const TEXT_ALIGNS = ["left", "center", "right", "justify"] as const;
export const TEXT_ALIGN_LASTS = ["center", "right", "justify"] as const satisfies readonly TextAlignLast[];
export const VERTICAL_ALIGNS = ["top", "middle", "bottom"] as const;
export const TEXT_TRANSFORMS = ["none", "uppercase", "lowercase", "capitalize"] as const;
export const TAB_ALIGNS = ["left", "center", "right", "decimal"] as const satisfies readonly TabAlign[];
export const TYPE_LANGUAGES = ["en-US", "en-GB", "de", "fr", "es", "nl"] as const satisfies readonly TypeLanguage[];

/** [min, max] of each numeric control, shared by the panel and the reader. */
export const TYPE_LIMITS = {
  fontSize: [1, 400],
  letterSpacing: [-50, 100],
  lineHeight: [0.5, 10],
  baselineShift: [-200, 200],
  indent: [-200, 500],
  space: [0, 500],
  wordSpacing: [50, 300],
  hyphenMinWord: [2, 25],
  hyphenEdge: [1, 8],
  tabPosition: [0, 2000],
} as const;

/** What the optional settings are when they are unset. */
export const TYPE_DEFAULTS = {
  wordSpacing: 100,
  language: "en-US",
  hyphenMinWord: 6,
  hyphenBefore: 2,
  hyphenAfter: 3,
} as const;

/** The most tab stops a paragraph keeps. */
export const MAX_TABS = 20;

const clamp = (n: number, [min, max]: readonly [number, number]) => Math.min(Math.max(n, min), max);

/** Snap an arbitrary number to the nearest CSS font weight step (100–900). */
export const normalizeWeight = (value: unknown): number => {
  const n = asNumber(value, DEFAULT_TYPOGRAPHY.fontWeight);
  const snapped = Math.round(n / 100) * 100;
  return Math.min(Math.max(snapped, 100), 900);
};

/** The optional keys of a typography, in the order the panels show them. */
export const OPTIONAL_KEYS = [
  "strikethrough",
  "smallCaps",
  "baselineShift",
  "language",
  "indentLeft",
  "indentRight",
  "indentFirst",
  "spaceBefore",
  "spaceAfter",
  "alignLast",
  "wordSpacing",
  "hyphenate",
  "hyphenMinWord",
  "hyphenBefore",
  "hyphenAfter",
  "hyphenSkipCaps",
  "tabs",
] as const satisfies readonly (keyof Typography)[];

type Extras = Pick<Typography, (typeof OPTIONAL_KEYS)[number]>;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** A paragraph's tab stops, read back: in order, apart, at most `MAX_TABS`. Empty when there are none worth keeping. */
export const normalizeTabs = (value: unknown): TabStop[] => {
  if (!Array.isArray(value)) return [];
  const out: TabStop[] = [];
  for (const raw of value.slice(0, MAX_TABS * 2)) {
    if (!isRecord(raw)) continue;
    const position = Math.round(clamp(asNumber(raw.position, -1), [-1, TYPE_LIMITS.tabPosition[1]]) * 100) / 100;
    if (position < 0) continue;
    const align = asEnum(raw.align, TAB_ALIGNS, "left");
    const leader = typeof raw.leader === "string" ? [...raw.leader.replace(CONTROL, "")].slice(0, 2).join("") : "";
    const decimal = typeof raw.decimal === "string" ? [...raw.decimal.replace(CONTROL, "")].slice(0, 1).join("") : "";
    out.push({ position, align, ...(leader.trim() ? { leader } : {}), ...(align === "decimal" && decimal && decimal !== "." ? { decimal } : {}) });
  }
  out.sort((a, b) => a.position - b.position);
  // Two stops at one place are one: the later wins.
  const unique = out.filter((t, i) => i === out.length - 1 || Math.abs(out[i + 1].position - t.position) > 0.01);
  return unique.slice(0, MAX_TABS);
};

/** The optional fields of `value` that are switched on, clamped. */
export const typographyExtras = (value: Record<string, unknown>): Extras => {
  const out: Extras = {};
  if (value.strikethrough === true) out.strikethrough = true;
  if (value.smallCaps === true) out.smallCaps = true;
  const amount = (key: "baselineShift" | "indentLeft" | "indentRight" | "indentFirst" | "spaceBefore" | "spaceAfter", limits: readonly [number, number]) => {
    const n = clamp(asNumber(value[key], 0), limits);
    if (n !== 0) out[key] = n;
  };
  amount("baselineShift", TYPE_LIMITS.baselineShift);
  amount("indentLeft", TYPE_LIMITS.indent);
  amount("indentRight", TYPE_LIMITS.indent);
  amount("indentFirst", TYPE_LIMITS.indent);
  amount("spaceBefore", TYPE_LIMITS.space);
  amount("spaceAfter", TYPE_LIMITS.space);
  // The last line's alignment only means something in a justified paragraph.
  if (value.align === "justify" && (TEXT_ALIGN_LASTS as readonly unknown[]).includes(value.alignLast)) out.alignLast = value.alignLast as TextAlignLast;
  const unlessDefault = <K extends "wordSpacing" | "hyphenMinWord" | "hyphenBefore" | "hyphenAfter">(key: K, limits: readonly [number, number]) => {
    const n = Math.round(clamp(asNumber(value[key], TYPE_DEFAULTS[key]), limits));
    if (n !== TYPE_DEFAULTS[key]) out[key] = n;
  };
  unlessDefault("wordSpacing", TYPE_LIMITS.wordSpacing);
  if ((TYPE_LANGUAGES as readonly unknown[]).includes(value.language) && value.language !== TYPE_DEFAULTS.language) out.language = value.language as TypeLanguage;
  if (value.hyphenate === true) out.hyphenate = true;
  unlessDefault("hyphenMinWord", TYPE_LIMITS.hyphenMinWord);
  unlessDefault("hyphenBefore", TYPE_LIMITS.hyphenEdge);
  unlessDefault("hyphenAfter", TYPE_LIMITS.hyphenEdge);
  if (value.hyphenSkipCaps === true) out.hyphenSkipCaps = true;
  const tabs = normalizeTabs(value.tabs);
  if (tabs.length) out.tabs = tabs;
  return out;
};

export const normalizeTypography = (value: unknown): Typography => {
  if (!isRecord(value)) return { ...DEFAULT_TYPOGRAPHY };
  return {
    fontFamily: asCssValue(value.fontFamily, DEFAULT_TYPOGRAPHY.fontFamily, 200),
    fontSize: Math.min(asPositive(value.fontSize, DEFAULT_TYPOGRAPHY.fontSize), 400),
    fontWeight: normalizeWeight(value.fontWeight),
    italic: asBoolean(value.italic, DEFAULT_TYPOGRAPHY.italic),
    underline: asBoolean(value.underline, DEFAULT_TYPOGRAPHY.underline),
    color: asCssValue(value.color, DEFAULT_TYPOGRAPHY.color),
    align: asEnum(value.align, TEXT_ALIGNS, DEFAULT_TYPOGRAPHY.align),
    verticalAlign: asEnum(value.verticalAlign, VERTICAL_ALIGNS, DEFAULT_TYPOGRAPHY.verticalAlign),
    letterSpacing: clamp(asNumber(value.letterSpacing, DEFAULT_TYPOGRAPHY.letterSpacing), TYPE_LIMITS.letterSpacing),
    lineHeight: Math.min(asPositive(value.lineHeight, DEFAULT_TYPOGRAPHY.lineHeight), 10),
    textTransform: asEnum(value.textTransform, TEXT_TRANSFORMS, DEFAULT_TYPOGRAPHY.textTransform),
    ...typographyExtras(value),
  };
};

/**
 * The optional fields put back to unset where they do nothing: off, zero,
 * their default, or (the last line's alignment) meaningless for the
 * paragraph's alignment. So "off" is always stored as unset.
 */
export const compactTypography = (t: Typography): Typography => {
  const next: Typography = { ...t };
  for (const key of ["strikethrough", "smallCaps", "baselineShift", "indentLeft", "indentRight", "indentFirst", "spaceBefore", "spaceAfter", "hyphenate", "hyphenSkipCaps"] as const) {
    if (!next[key]) delete next[key];
  }
  if (next.align !== "justify" || !next.alignLast) delete next.alignLast;
  for (const key of ["wordSpacing", "language", "hyphenMinWord", "hyphenBefore", "hyphenAfter"] as const) {
    if (next[key] === undefined || next[key] === TYPE_DEFAULTS[key]) delete next[key];
  }
  if (!next.tabs?.length) delete next.tabs;
  return next;
};

/**
 * A change to a typography, with the optional fields dropped again when they
 * are switched back off — so "off" is always stored as unset.
 */
export const patchTypography = (t: Typography, patch: Partial<Typography>): Typography => compactTypography({ ...t, ...patch });

/** An optional setting as it takes effect: its value, or what unset means. */
export const effective = <K extends keyof typeof TYPE_DEFAULTS>(t: Partial<Typography>, key: K): NonNullable<Typography[K]> =>
  (t[key] ?? TYPE_DEFAULTS[key]) as NonNullable<Typography[K]>;
