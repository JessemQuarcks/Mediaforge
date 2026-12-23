/**
 * Character and paragraph styles: typography defined once on the document
 * and applied to type layers — text and serial numbers alike.
 *
 * A layer keeps its own typography, which is what it draws with, so nothing
 * that sets type needs to know about styles. Alongside it a layer may name a
 * paragraph style and a character style. What the two define is the layer's
 * *base*: the paragraph style (with the styles it is based on) and, over it,
 * the character style. Wherever the layer's typography differs from its
 * base, the layer has overridden the style there.
 *
 * - Applying a style makes the layer look like it: the settings the style
 *   defines replace the layer's own.
 * - Changing a style (or what it is based on) rewrites those settings on
 *   every layer that uses it — but where a layer had overridden one, it
 *   keeps its own. "Clear overrides" puts a layer back to its base.
 * - Deleting a style leaves its layers looking as they did.
 *
 * Paragraph styles carry any setting a type layer has but its vertical
 * alignment, which belongs to the box; character styles carry the character
 * settings only (font, size, colour, tracking, …). The styles are the
 * document's: every artboard keeps the same ones (see `withTextStyles`).
 */
import type { LabelDesign, LabelElement, NumberElement, TabStop, TextElement, TextStyle, TextStyles, Typography } from "../../types";
import { DEFAULT_TYPOGRAPHY } from "../defaults";
import { compactTypography, normalizeTypography, TYPE_DEFAULTS } from "../typography";
import { isRecord } from "../sanitize";
import { newId } from "../units";
import { tr } from "../../i18n";

export type StyleKind = "paragraph" | "character";

export type TypeLayer = TextElement | NumberElement;

export const isTypeLayer = (el: LabelElement): el is TypeLayer => el.type === "text" || el.type === "number";

/** The settings a character style may define: how the letters look. */
export const CHARACTER_KEYS = [
  "fontFamily",
  "fontWeight",
  "fontSize",
  "italic",
  "underline",
  "strikethrough",
  "smallCaps",
  "textTransform",
  "color",
  "letterSpacing",
  "lineHeight",
  "baselineShift",
  "language",
] as const satisfies readonly (keyof Typography)[];

/** The settings only a paragraph style defines: how the lines are set. */
export const PARAGRAPH_KEYS = [
  "align",
  "alignLast",
  "indentLeft",
  "indentRight",
  "indentFirst",
  "spaceBefore",
  "spaceAfter",
  "wordSpacing",
  "hyphenate",
  "hyphenMinWord",
  "hyphenBefore",
  "hyphenAfter",
  "hyphenSkipCaps",
  "tabs",
] as const satisfies readonly (keyof Typography)[];

export type StyleKey = (typeof CHARACTER_KEYS)[number] | (typeof PARAGRAPH_KEYS)[number];

export const keysOf = (kind: StyleKind): readonly StyleKey[] => (kind === "character" ? CHARACTER_KEYS : [...CHARACTER_KEYS, ...PARAGRAPH_KEYS]);

/** What each optional setting is when a typography leaves it unset. */
const UNSET: Partial<Record<StyleKey, unknown>> = {
  strikethrough: false,
  smallCaps: false,
  baselineShift: 0,
  language: TYPE_DEFAULTS.language,
  indentLeft: 0,
  indentRight: 0,
  indentFirst: 0,
  spaceBefore: 0,
  spaceAfter: 0,
  wordSpacing: TYPE_DEFAULTS.wordSpacing,
  hyphenate: false,
  hyphenMinWord: TYPE_DEFAULTS.hyphenMinWord,
  hyphenBefore: TYPE_DEFAULTS.hyphenBefore,
  hyphenAfter: TYPE_DEFAULTS.hyphenAfter,
  hyphenSkipCaps: false,
  tabs: [],
};

/** A setting as it takes effect: its value, or what unset means. */
export const valueOf = (t: Partial<Typography>, key: StyleKey): unknown => (t[key] !== undefined ? t[key] : UNSET[key]);

const sameTabs = (a: readonly TabStop[], b: readonly TabStop[]) =>
  a.length === b.length &&
  a.every((t, i) => t.position === b[i].position && t.align === b[i].align && (t.leader ?? "") === (b[i].leader ?? "") && (t.decimal ?? ".") === (b[i].decimal ?? "."));

export const sameValue = (key: StyleKey, a: unknown, b: unknown): boolean => {
  if (key === "tabs") return sameTabs((a as TabStop[] | undefined) ?? [], (b as TabStop[] | undefined) ?? []);
  if (key === "fontFamily" || key === "color") return String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
  return a === b;
};

/* -------------------------------------------------------------------------
 * The document's styles
 * ---------------------------------------------------------------------- */

export const NO_STYLES: TextStyles = { paragraph: [], character: [] };

export const stylesOf = (design: Pick<LabelDesign, "textStyles">): TextStyles => design.textStyles ?? NO_STYLES;

export const findStyle = (styles: TextStyles, kind: StyleKind, id: string | undefined): TextStyle | undefined => (id ? styles[kind].find((s) => s.id === id) : undefined);

/** The paragraph styles `id` is based on, nearest first, `id` itself at the front. Stops at a loop. */
export const basedOnChain = (styles: TextStyles, id: string | undefined): TextStyle[] => {
  const out: TextStyle[] = [];
  const seen = new Set<string>();
  for (let s = findStyle(styles, "paragraph", id); s && !seen.has(s.id); s = findStyle(styles, "paragraph", s.basedOn)) {
    seen.add(s.id);
    out.push(s);
  }
  return out;
};

/** Everything a paragraph style defines, what it is based on filled in. */
export const resolvedParagraph = (styles: TextStyles, id: string | undefined): Partial<Typography> => {
  const chain = basedOnChain(styles, id);
  const out: Partial<Typography> = {};
  for (let i = chain.length - 1; i >= 0; i -= 1) Object.assign(out, chain[i].props);
  return out;
};

/** What a layer's styles define for it: the paragraph style, and the character style over it. Empty with neither. */
export const baseOf = (styles: TextStyles, layer: Pick<TypeLayer, "paragraphStyle" | "characterStyle">): Partial<Typography> => {
  const out = resolvedParagraph(styles, layer.paragraphStyle) as Record<string, unknown>;
  const character = findStyle(styles, "character", layer.characterStyle);
  if (character) for (const key of CHARACTER_KEYS) if (character.props[key] !== undefined) out[key] = character.props[key];
  // A style that sets the alignment sets how the last line goes with it: unset there is "aligned left", not "the layer's own".
  if (out.align !== undefined && !("alignLast" in out)) out.alignLast = undefined;
  return out as Partial<Typography>;
};

/** The settings where a layer differs from what its styles define: its overrides. */
export const overridesOf = (typography: Typography, base: Partial<Typography>): StyleKey[] =>
  (Object.keys(base) as StyleKey[]).filter((key) => !sameValue(key, valueOf(typography, key), valueOf(base, key)));

/** The layer's typography with its base laid over it, keeping its own value for each of `keep`. */
const withBase = (t: Typography, base: Partial<Typography>, keep: readonly StyleKey[] = []): Typography => {
  const next = { ...t, ...base } as Typography;
  for (const key of keep) (next as unknown as Record<string, unknown>)[key] = t[key];
  // Tab stops are the layer's own copy, never shared with the style.
  if (next.tabs) next.tabs = next.tabs.map((s) => ({ ...s }));
  return compactTypography(next);
};

/* -------------------------------------------------------------------------
 * Layers
 * ---------------------------------------------------------------------- */

const linked = (layer: TypeLayer, kind: StyleKind, id: string | null): TypeLayer => {
  const key = kind === "paragraph" ? "paragraphStyle" : "characterStyle";
  const { [key]: _old, ...rest } = layer;
  void _old;
  return (id ? { ...rest, [key]: id } : rest) as TypeLayer;
};

const mapTypeLayers = (design: LabelDesign, ids: ReadonlySet<string> | null, fn: (layer: TypeLayer) => TypeLayer): LabelDesign => {
  let changed = false;
  const elements = design.elements.map((el) => {
    if (!isTypeLayer(el) || (ids && !ids.has(el.id))) return el;
    const next = fn(el);
    if (next !== el) changed = true;
    return next;
  });
  return changed ? { ...design, elements } : design;
};

/**
 * These layers set in a style (or, with null, out of any of that kind). A
 * style applied replaces the settings it defines; taking a style off leaves
 * the layer looking as it did.
 */
export const applyStyle = (design: LabelDesign, ids: readonly string[], kind: StyleKind, id: string | null): LabelDesign => {
  const styles = stylesOf(design);
  if (id && !findStyle(styles, kind, id)) return design;
  return mapTypeLayers(design, new Set(ids), (layer) => {
    const next = linked(layer, kind, id);
    if (!id) return next;
    return { ...next, typography: withBase(layer.typography, baseOf(styles, next)) };
  });
};

/** These layers put back to exactly what their styles define. */
export const clearOverrides = (design: LabelDesign, ids: readonly string[]): LabelDesign => {
  const styles = stylesOf(design);
  return mapTypeLayers(design, new Set(ids), (layer) => {
    const base = baseOf(styles, layer);
    if (!overridesOf(layer.typography, base).length) return layer;
    return { ...layer, typography: withBase(layer.typography, base) };
  });
};

/**
 * A layer's overrides, by the style they belong to: the settings its
 * character style defines, and those only its paragraph style does.
 */
export const overridesByKind = (styles: TextStyles, layer: TypeLayer): Record<StyleKind, StyleKey[]> => {
  const all = overridesOf(layer.typography, baseOf(styles, layer));
  const character = findStyle(styles, "character", layer.characterStyle);
  const fromCharacter = (k: StyleKey) => !!character && character.props[k] !== undefined;
  return { character: all.filter(fromCharacter), paragraph: layer.paragraphStyle ? all.filter((k) => !fromCharacter(k)) : [] };
};

/** Which of a layer's settings it has changed from its styles. */
export const layerOverrides = (design: Pick<LabelDesign, "textStyles">, layer: TypeLayer): StyleKey[] => overridesOf(layer.typography, baseOf(stylesOf(design), layer));

/** The layers set in a style (for a paragraph style, in one based on it too), top of the stack first. */
export const styleUsers = (design: Pick<LabelDesign, "elements" | "textStyles">, kind: StyleKind, id: string): TypeLayer[] => {
  const styles = stylesOf(design);
  const out: TypeLayer[] = [];
  for (let i = design.elements.length - 1; i >= 0; i -= 1) {
    const el = design.elements[i];
    if (!isTypeLayer(el)) continue;
    if (kind === "character" ? el.characterStyle === id : basedOnChain(styles, el.paragraphStyle).some((s) => s.id === id)) out.push(el);
  }
  return out;
};

/* -------------------------------------------------------------------------
 * Changing the styles
 * ---------------------------------------------------------------------- */

/**
 * The design with other styles: every type layer whose styles now define
 * something else gets the new settings — except those it had overridden.
 * Layers naming a style that is gone keep their look and lose the name.
 */
export const withTextStyles = (design: LabelDesign, next: TextStyles): LabelDesign => {
  const before = stylesOf(design);
  const elements = design.elements.map((el) => {
    if (!isTypeLayer(el) || (!el.paragraphStyle && !el.characterStyle)) return el;
    let layer: TypeLayer = el;
    if (layer.paragraphStyle && !findStyle(next, "paragraph", layer.paragraphStyle)) layer = linked(layer, "paragraph", null);
    if (layer.characterStyle && !findStyle(next, "character", layer.characterStyle)) layer = linked(layer, "character", null);
    const oldBase = baseOf(before, el);
    const newBase = baseOf(next, layer);
    if (JSON.stringify(oldBase) === JSON.stringify(newBase)) return layer;
    const kept = overridesOf(el.typography, oldBase);
    // What the styles stopped defining is left as it was.
    return { ...layer, typography: withBase(layer.typography, newBase, kept) };
  });
  const empty = !next.paragraph.length && !next.character.length;
  const { textStyles: _old, ...rest } = design;
  void _old;
  return { ...rest, elements, ...(empty ? {} : { textStyles: next }) } as LabelDesign;
};

const replaceIn = (styles: TextStyles, kind: StyleKind, list: TextStyle[]): TextStyles => ({ ...styles, [kind]: list });

/** A name no other style of the kind has ("Body", "Body 2", …). */
export const freeStyleName = (styles: TextStyles, kind: StyleKind, base: string): string => {
  const taken = new Set(styles[kind].map((s) => s.name.trim().toLowerCase()));
  if (!taken.has(base.trim().toLowerCase())) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
};

/** The settings of a typography a style of this kind would take: a paragraph style all of them, a character style what differs from `against`. */
export const propsFrom = (kind: StyleKind, t: Typography, against: Partial<Typography> = DEFAULT_TYPOGRAPHY): Partial<Typography> => {
  const out: Record<string, unknown> = {};
  if (kind === "paragraph") {
    for (const key of keysOf(kind)) {
      const v = valueOf(t, key);
      if (v !== undefined) out[key] = key === "tabs" ? (v as TabStop[]).map((s) => ({ ...s })) : v;
    }
    return out as Partial<Typography>;
  }
  for (const key of CHARACTER_KEYS) if (!sameValue(key, valueOf(t, key), valueOf(against, key))) out[key] = valueOf(t, key);
  // Nothing different: the letterforms, so the style is a style of something.
  if (!Object.keys(out).length) for (const key of ["fontFamily", "fontWeight", "fontSize", "italic", "color"] as const) out[key] = t[key];
  return out as Partial<Typography>;
};

export const newStyle = (styles: TextStyles, kind: StyleKind, props: Partial<Typography>, name?: string, basedOn?: string): TextStyle => ({
  id: newId(),
  name: freeStyleName(styles, kind, name?.trim() || (kind === "paragraph" ? tr("textStyles.newParagraphStyle") : tr("textStyles.newCharacterStyle"))),
  props: cleanProps(kind, props),
  ...(kind === "paragraph" && basedOn && findStyle(styles, "paragraph", basedOn) ? { basedOn } : {}),
});

/** The styles with one more, at the end of its list. */
export const addStyle = (styles: TextStyles, kind: StyleKind, style: TextStyle): TextStyles => replaceIn(styles, kind, [...styles[kind], style]);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f]/g;

/**
 * The styles with one changed. A paragraph style can't be based on itself
 * or on one based on it; a character style keeps character settings only.
 */
export const updateStyle = (styles: TextStyles, kind: StyleKind, id: string, patch: Partial<Omit<TextStyle, "id">>): TextStyles => {
  const list = styles[kind];
  const at = list.findIndex((s) => s.id === id);
  if (at < 0) return styles;
  const next: TextStyle = { ...list[at], ...patch };
  if (patch.name !== undefined) next.name = patch.name.replace(CONTROL, "").slice(0, 80);
  if (patch.props) next.props = cleanProps(kind, patch.props);
  if (kind === "character" || !next.basedOn || next.basedOn === id || basedOnChain(styles, next.basedOn).some((s) => s.id === id)) delete next.basedOn;
  const copy = [...list];
  copy[at] = next;
  return replaceIn(styles, kind, copy);
};

/** A style's settings with one taken out: from then on the layer (or the style it is based on) decides it. */
export const withoutProp = (props: Partial<Typography>, key: StyleKey): Partial<Typography> => {
  const { [key]: _gone, ...rest } = props;
  void _gone;
  return rest;
};

/**
 * The styles without one. Styles based on it take what it defined into
 * their own settings and are based on what it was based on, so they look
 * the same.
 */
export const removeStyle = (styles: TextStyles, kind: StyleKind, id: string): TextStyles => {
  const gone = findStyle(styles, kind, id);
  if (!gone) return styles;
  const list = styles[kind]
    .filter((s) => s.id !== id)
    .map((s): TextStyle => {
      if (kind !== "paragraph" || s.basedOn !== id) return s;
      const { basedOn: _b, ...rest } = s;
      void _b;
      return { ...rest, props: { ...gone.props, ...s.props }, ...(gone.basedOn ? { basedOn: gone.basedOn } : {}) };
    });
  return replaceIn(styles, kind, list);
};

/** A copy of a style, next to it. */
export const duplicateStyle = (styles: TextStyles, kind: StyleKind, id: string): { styles: TextStyles; copy: TextStyle | null } => {
  const at = styles[kind].findIndex((s) => s.id === id);
  if (at < 0) return { styles, copy: null };
  const from = styles[kind][at];
  const copy: TextStyle = { ...from, id: newId(), name: freeStyleName(styles, kind, tr("textStyles.copyName", { name: from.name })), props: cleanProps(kind, from.props) };
  const list = [...styles[kind]];
  list.splice(at + 1, 0, copy);
  return { styles: replaceIn(styles, kind, list), copy };
};

/** A style moved one place up (-1) or down (1) its list. */
export const moveStyle = (styles: TextStyles, kind: StyleKind, id: string, by: -1 | 1): TextStyles => {
  const list = [...styles[kind]];
  const at = list.findIndex((s) => s.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return styles;
  [list[at], list[to]] = [list[to], list[at]];
  return replaceIn(styles, kind, list);
};

/**
 * A style made to match a layer ("Redefine style"): a paragraph style takes
 * all of the layer's settings, less what the style it is based on already
 * gives; a character style keeps the settings it defines, at the layer's values.
 */
export const redefineFrom = (styles: TextStyles, kind: StyleKind, id: string, layer: TypeLayer): TextStyles => {
  const style = findStyle(styles, kind, id);
  if (!style) return styles;
  let props: Partial<Typography>;
  if (kind === "paragraph") {
    const parent = resolvedParagraph(styles, style.basedOn);
    const all = propsFrom("paragraph", layer.typography);
    props = style.basedOn ? Object.fromEntries(Object.entries(all).filter(([k, v]) => !sameValue(k as StyleKey, v, valueOf(parent, k as StyleKey)))) : all;
  } else {
    props = Object.fromEntries((Object.keys(style.props) as StyleKey[]).map((k) => [k, valueOf(layer.typography, k)]));
  }
  return updateStyle(styles, kind, id, { props });
};

/* -------------------------------------------------------------------------
 * Reading saved styles
 * ---------------------------------------------------------------------- */

const MAX_STYLES = 200;

/** A style's settings, read back: only the keys its kind may define, each checked as a typography's would be. */
export const cleanProps = (kind: StyleKind, raw: unknown): Partial<Typography> => {
  if (!isRecord(raw)) return {};
  // Read as a whole typography would be, so every value is checked the same way; the last line's alignment needs a justified paragraph to survive.
  const full = normalizeTypography({ ...DEFAULT_TYPOGRAPHY, ...raw, align: raw.align ?? "justify" });
  const out: Record<string, unknown> = {};
  for (const key of keysOf(kind)) {
    if (!Object.prototype.hasOwnProperty.call(raw, key) || raw[key] === undefined) continue;
    const v = valueOf(full, key);
    if (v === undefined) continue;
    out[key] = key === "tabs" ? ((v as TabStop[]) ?? []).map((s) => ({ ...s })) : v;
  }
  return out as Partial<Typography>;
};

const normalizeList = (value: unknown, kind: StyleKind): TextStyle[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: TextStyle[] = [];
  for (const raw of value.slice(0, MAX_STYLES)) {
    if (!isRecord(raw)) continue;
    const id = typeof raw.id === "string" && raw.id ? raw.id.slice(0, 100) : newId();
    if (seen.has(id)) continue;
    seen.add(id);
    const name = typeof raw.name === "string" ? raw.name.replace(CONTROL, "").slice(0, 80).trim() : "";
    out.push({
      id,
      name: name || (kind === "paragraph" ? tr("textStyles.newParagraphStyle") : tr("textStyles.newCharacterStyle")),
      props: cleanProps(kind, raw.props),
      ...(kind === "paragraph" && typeof raw.basedOn === "string" && raw.basedOn ? { basedOn: raw.basedOn.slice(0, 100) } : {}),
    });
  }
  // A style based on one that isn't there (or on itself, round a loop) is based on nothing.
  if (kind === "paragraph") {
    const styles = { paragraph: out, character: [] };
    for (const s of out) {
      if (!s.basedOn) continue;
      const chain = basedOnChain(styles, s.basedOn);
      if (!chain.length || chain.some((c) => c.id === s.id)) delete s.basedOn;
    }
  }
  return out;
};

/** The document's styles, read back. Undefined when there are none. */
export const normalizeTextStyles = (value: unknown): TextStyles | undefined => {
  if (!isRecord(value)) return undefined;
  const paragraph = normalizeList(value.paragraph, "paragraph");
  const character = normalizeList(value.character, "character");
  return paragraph.length || character.length ? { paragraph, character } : undefined;
};

/** A layer's style names, read back. */
export const normalizeStyleRefs = (value: Record<string, unknown>): Pick<TypeLayer, "paragraphStyle" | "characterStyle"> => ({
  ...(typeof value.paragraphStyle === "string" && value.paragraphStyle ? { paragraphStyle: value.paragraphStyle.slice(0, 100) } : {}),
  ...(typeof value.characterStyle === "string" && value.characterStyle ? { characterStyle: value.characterStyle.slice(0, 100) } : {}),
});

/** Layers that name a style the design doesn't have lose the name (they keep their look). */
export const pruneStyleRefs = (design: LabelDesign): LabelDesign => {
  const styles = stylesOf(design);
  const bad = (layer: TypeLayer) =>
    (!!layer.paragraphStyle && !findStyle(styles, "paragraph", layer.paragraphStyle)) || (!!layer.characterStyle && !findStyle(styles, "character", layer.characterStyle));
  if (!design.elements.some((el) => isTypeLayer(el) && bad(el))) return design;
  return mapTypeLayers(design, null, (layer) => {
    let next = layer;
    if (next.paragraphStyle && !findStyle(styles, "paragraph", next.paragraphStyle)) next = linked(next, "paragraph", null);
    if (next.characterStyle && !findStyle(styles, "character", next.characterStyle)) next = linked(next, "character", null);
    return next;
  });
};
