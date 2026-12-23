/**
 * Spot inks: the named inks a design prints in besides (or instead of) the
 * four process inks — a Pantone-style colour, a metallic, an opaque white or
 * a clear varnish. Each is a plate of its own in separations and a named
 * colorant in a PDF (see `plates.ts` and `export/files.ts`).
 *
 * A layer is put in an ink as a whole, or — for shapes — by its fill or its
 * stroke alone, at a tint. The colours the layer shows on the canvas follow
 * the ink: assigning it, re-tinting it or changing the ink's colour repaints
 * what the ink covers, as a swatch does in a layout program. What can't be
 * repainted (a picture) keeps its look and prints as a monotone in the ink.
 */
import type { LabelDesign, LabelElement, SpotAssignment, SpotInk, SpotInkKind, SpotPart } from "../../types";
import { newId } from "../units";
import { tr } from "../../i18n";

export const SPOT_KINDS: { kind: SpotInkKind; label: string }[] = [
  { kind: "spot", get label() { return tr("spots.inks.spotColour"); } },
  { kind: "metallic", get label() { return tr("spots.inks.metallic"); } },
  { kind: "white", get label() { return tr("common.white"); } },
  { kind: "varnish", get label() { return tr("spots.inks.varnish"); } },
];

export const kindLabel = (kind: SpotInkKind) => SPOT_KINDS.find((k) => k.kind === kind)?.label ?? kind;

/** The parts of a layer an ink can be given to, by layer type: a shape's fill and stroke each, or anything whole. */
export const partsFor = (el: Pick<LabelElement, "type">): SpotPart[] => (el.type === "shape" ? ["layer", "fill", "stroke"] : ["layer"]);

export const partLabel = (part: SpotPart) =>
  part === "fill" ? tr("common.fill") : part === "stroke" ? tr("common.stroke") : tr("spots.inks.wholeLayer");

/** Varnish and white go over what is beneath; a colour or a metallic knocks it out, as press work usually wants. */
export const defaultOverprint = (kind: SpotInkKind): boolean => kind === "varnish" || kind === "white";

export const overprints = (ink: Pick<SpotInk, "kind" | "overprint">): boolean => ink.overprint ?? defaultOverprint(ink.kind);

const DEFAULT_COLORS: Record<SpotInkKind, string> = {
  spot: "#e4002b",
  metallic: "#8a8d8f",
  white: "#f4f4f0",
  varnish: "#e9e3c8",
};

const DEFAULT_NAMES: Record<SpotInkKind, () => string> = {
  spot: () => tr("spots.inks.newSpotName"),
  metallic: () => tr("spots.inks.newMetallicName"),
  white: () => tr("spots.inks.newWhiteName"),
  varnish: () => tr("spots.inks.newVarnishName"),
};

export const inksOf = (design: Pick<LabelDesign, "spotInks">): SpotInk[] => design.spotInks ?? [];

export const findInk = (design: Pick<LabelDesign, "spotInks">, id: string): SpotInk | undefined => inksOf(design).find((i) => i.id === id);

/** A name not yet taken by another ink of the design ("Varnish", "Varnish 2", …). */
export const freeInkName = (design: Pick<LabelDesign, "spotInks">, base: string): string => {
  const taken = new Set(inksOf(design).map((i) => i.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
};

/** A new ink of this kind, named so it doesn't clash. */
export const newInk = (design: Pick<LabelDesign, "spotInks">, kind: SpotInkKind = "spot"): SpotInk => ({
  id: newId(),
  name: freeInkName(design, DEFAULT_NAMES[kind]()),
  color: DEFAULT_COLORS[kind],
  kind,
});

/**
 * Names two inks share, ignoring case and the spaces around them. Inks are
 * told apart by name in a PDF and at the press: two of the same name print
 * on one plate.
 */
export const clashingNames = (design: Pick<LabelDesign, "spotInks">): Set<string> => {
  const seen = new Set<string>();
  const clash = new Set<string>();
  for (const ink of inksOf(design)) {
    const key = ink.name.trim().toLowerCase();
    if (seen.has(key)) clash.add(key);
    seen.add(key);
  }
  // The process plates' own names are taken too.
  for (const ink of inksOf(design)) if (PROCESS_NAMES.has(ink.name.trim().toLowerCase())) clash.add(ink.name.trim().toLowerCase());
  return clash;
};

const PROCESS_NAMES = new Set(["cyan", "magenta", "yellow", "black", "all", "none"]);

/* -------------------------------------------------------------------------
 * Colours
 * ---------------------------------------------------------------------- */

const HEX6 = /^#[0-9a-f]{6}$/i;

/** How a tint of the ink looks on paper: the ink's colour let down toward white. */
export const tintColor = (color: string, tint = 100): string => {
  if (!HEX6.test(color)) return color;
  const t = Math.min(Math.max(tint, 0), 100) / 100;
  const n = parseInt(color.slice(1), 16);
  const mix = (c: number) => Math.round(c * t + 255 * (1 - t)).toString(16).padStart(2, "0");
  return `#${mix(n >> 16)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
};

export const tintOf = (a: Pick<SpotAssignment, "tint">): number => a.tint ?? 100;

/**
 * The layer repainted for the ink in one of its parts: the colours that part
 * shows, made the ink's (at the tint). A picture's own pixels are left as
 * they are.
 */
const paint = (el: LabelElement, part: SpotPart, color: string): LabelElement => {
  switch (el.type) {
    case "shape":
      if (part === "fill") return el.fill === "none" ? el : { ...el, fill: color };
      if (part === "stroke") return { ...el, border: { ...el.border, color } };
      return { ...el, ...(el.fill !== "none" ? { fill: color } : {}), border: { ...el.border, color } };
    case "text":
    case "number":
      return { ...el, typography: { ...el.typography, color } };
    case "adjustment":
      return el.adjustment.kind === "solidColor" ? { ...el, adjustment: { ...el.adjustment, color } } : el;
    default:
      return el;
  }
};

/** The layer with every part that is in an ink shown in that ink's colour. */
export const repaint = (el: LabelElement, inks: readonly SpotInk[]): LabelElement => {
  let out = el;
  // The whole layer first, so a part in an ink of its own shows that one.
  const ordered = [...(el.spots ?? [])].sort((a, b) => (a.part === "layer" ? -1 : b.part === "layer" ? 1 : 0));
  for (const a of ordered) {
    const ink = inks.find((i) => i.id === a.inkId);
    if (ink) out = paint(out, a.part, tintColor(ink.color, tintOf(a)));
  }
  return out;
};

/* -------------------------------------------------------------------------
 * Assigning
 * ---------------------------------------------------------------------- */

export const spotsOf = (el: Pick<LabelElement, "spots">): SpotAssignment[] => el.spots ?? [];

export const spotFor = (el: Pick<LabelElement, "spots">, part: SpotPart): SpotAssignment | undefined => spotsOf(el).find((a) => a.part === part);

/**
 * The layer with `part` put in an ink (or taken out of any, with null).
 * The whole layer and its parts exclude each other: a layer in one ink has
 * no fill or stroke in another.
 */
export const withSpot = (el: LabelElement, part: SpotPart, inkId: string | null, tint = 100, inks: readonly SpotInk[] = []): LabelElement => {
  if (!partsFor(el).includes(part)) return el;
  // Taking a part out leaves the others; putting it in an ink clears what it can't share the layer with.
  const rest = spotsOf(el).filter((a) => a.part !== part && (!inkId || (part === "layer" ? false : a.part !== "layer")));
  const t = Math.round(Math.min(Math.max(tint, 1), 100));
  const next = inkId ? [...rest, { inkId, part, ...(t !== 100 ? { tint: t } : {}) }] : rest;
  const { spots: _old, ...plain } = el;
  void _old;
  const out = (next.length ? { ...plain, spots: next } : plain) as LabelElement;
  return inkId ? repaint(out, inks) : out;
};

/** The design with layers' parts put in an ink (or out of it), repainted to match. */
export const assignSpot = (design: LabelDesign, ids: readonly string[], part: SpotPart, inkId: string | null, tint = 100): LabelDesign => {
  const keep = new Set(ids);
  const inks = inksOf(design);
  let changed = false;
  const elements = design.elements.map((el) => {
    if (!keep.has(el.id) || !partsFor(el).includes(part)) return el;
    changed = true;
    return withSpot(el, part, inkId, tint, inks);
  });
  return changed ? { ...design, elements } : design;
};

/** A new ink added to the design, at the end of the print order. */
export const addInk = (design: LabelDesign, ink: SpotInk): LabelDesign => ({ ...design, spotInks: [...inksOf(design), ink] });

/** An ink changed. A new colour repaints every layer that uses it. */
export const updateInk = (design: LabelDesign, id: string, patch: Partial<Omit<SpotInk, "id">>): LabelDesign => {
  const before = findInk(design, id);
  if (!before) return design;
  const after: SpotInk = { ...before, ...patch };
  if (after.overprint === defaultOverprint(after.kind) || after.overprint === undefined) delete after.overprint;
  const spotInks = inksOf(design).map((i) => (i.id === id ? after : i));
  const next = { ...design, spotInks };
  if (after.color === before.color) return next;
  return { ...next, elements: design.elements.map((el) => (spotsOf(el).some((a) => a.inkId === id) ? repaint(el, spotInks) : el)) };
};

/** The ink gone, and every layer that used it back in process colour (keeping the colours it shows). */
export const removeInk = (design: LabelDesign, id: string): LabelDesign => {
  const spotInks = inksOf(design).filter((i) => i.id !== id);
  const elements = design.elements.map((el) => {
    if (!spotsOf(el).some((a) => a.inkId === id)) return el;
    const left = spotsOf(el).filter((a) => a.inkId !== id);
    const { spots: _old, ...plain } = el;
    void _old;
    return (left.length ? { ...plain, spots: left } : plain) as LabelElement;
  });
  const out: LabelDesign = { ...design, elements };
  if (spotInks.length) out.spotInks = spotInks;
  else delete out.spotInks;
  // A duotone printed in the ink goes on without it; one with no ink left is the same picture in grey.
  if (design.duotone?.inks.some((i) => i.inkId === id)) {
    const left = design.duotone.inks.filter((i) => i.inkId !== id);
    if (left.length) out.duotone = { inks: left };
    else {
      delete out.duotone;
      if (out.colorMode?.model === "duotone") out.colorMode = { ...out.colorMode, model: "grayscale" };
    }
  }
  return out;
};

/** The inks in another print order: `id` moved one place earlier (-1) or later (1). */
export const moveInk = (design: LabelDesign, id: string, by: -1 | 1): LabelDesign => {
  const list = [...inksOf(design)];
  const at = list.findIndex((i) => i.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return design;
  [list[at], list[to]] = [list[to], list[at]];
  return { ...design, spotInks: list };
};

/* -------------------------------------------------------------------------
 * Who uses an ink
 * ---------------------------------------------------------------------- */

export interface InkUse {
  element: LabelElement;
  part: SpotPart;
  tint: number;
}

/** The layers that print in this ink, top of the stack first, with the part and tint of each. */
export const inkUses = (design: Pick<LabelDesign, "elements">, inkId: string): InkUse[] => {
  const uses: InkUse[] = [];
  for (let i = design.elements.length - 1; i >= 0; i -= 1) {
    const element = design.elements[i];
    for (const a of spotsOf(element)) if (a.inkId === inkId) uses.push({ element, part: a.part, tint: tintOf(a) });
  }
  return uses;
};

type InkUser = Pick<LabelDesign, "elements" | "spotInks"> & Partial<Pick<LabelDesign, "colorMode" | "duotone">>;

/** The inks the design prints in — some layer's, or its duotone's (Image ▸ Mode ▸ Duotone) — in print order. */
export const usedInks = (design: InkUser): SpotInk[] => {
  const used = new Set(design.elements.flatMap((el) => spotsOf(el).map((a) => a.inkId)));
  if (design.colorMode?.model === "duotone") for (const ink of design.duotone?.inks ?? []) if (ink.inkId) used.add(ink.inkId);
  return inksOf(design).filter((i) => used.has(i.id));
};

/** The inks used by any of these designs, one per name (inks of one name share a plate), in the order first met. */
export const usedInksOf = (designs: readonly InkUser[]): SpotInk[] => {
  const seen = new Map<string, SpotInk>();
  for (const d of designs) for (const ink of usedInks(d)) if (!seen.has(inkKey(ink))) seen.set(inkKey(ink), ink);
  return [...seen.values()];
};

/** What makes inks the same plate: their name. */
export const inkKey = (ink: Pick<SpotInk, "name">) => ink.name.trim().toLowerCase();

/* -------------------------------------------------------------------------
 * Reading saved designs
 * ---------------------------------------------------------------------- */

const MAX_INKS = 32;
const KINDS: SpotInkKind[] = ["spot", "metallic", "white", "varnish"];

export const normalizeSpotInks = (value: unknown): SpotInk[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: SpotInk[] = [];
  for (const raw of value.slice(0, MAX_INKS)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === "string" && r.id ? r.id.slice(0, 100) : newId();
    if (seen.has(id)) continue;
    seen.add(id);
    // Control characters can't be in a PDF name or a file name.
    // eslint-disable-next-line no-control-regex
    const name = typeof r.name === "string" ? r.name.replace(/[\u0000-\u001f]/g, "").slice(0, 80).trim() : "";
    const kind = KINDS.includes(r.kind as SpotInkKind) ? (r.kind as SpotInkKind) : "spot";
    out.push({
      id,
      name: name || DEFAULT_NAMES[kind](),
      color: typeof r.color === "string" && HEX6.test(r.color) ? r.color.toLowerCase() : DEFAULT_COLORS[kind],
      kind,
      ...(typeof r.overprint === "boolean" && r.overprint !== defaultOverprint(kind) ? { overprint: r.overprint } : {}),
    });
  }
  return out;
};

const PARTS: SpotPart[] = ["layer", "fill", "stroke"];

/** A layer's saved assignments: one per part, the whole layer excluding the others, only the parts its type has. */
export const normalizeSpots = (value: unknown, type: LabelElement["type"]): SpotAssignment[] => {
  if (!Array.isArray(value)) return [];
  const allowed = partsFor({ type });
  const out: SpotAssignment[] = [];
  for (const raw of value.slice(0, 3)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.inkId !== "string" || !r.inkId) continue;
    const part = PARTS.includes(r.part as SpotPart) ? (r.part as SpotPart) : "layer";
    if (!allowed.includes(part) || out.some((a) => a.part === part)) continue;
    const tint = typeof r.tint === "number" && Number.isFinite(r.tint) ? Math.round(Math.min(Math.max(r.tint, 1), 100)) : 100;
    out.push({ inkId: r.inkId.slice(0, 100), part, ...(tint !== 100 ? { tint } : {}) });
  }
  return out.some((a) => a.part === "layer") ? out.filter((a) => a.part === "layer") : out;
};

/** Assignments to inks the design doesn't have are dropped. */
export const pruneSpots = (design: LabelDesign): LabelDesign => {
  const known = new Set(inksOf(design).map((i) => i.id));
  if (!design.elements.some((el) => spotsOf(el).some((a) => !known.has(a.inkId)))) return design;
  return {
    ...design,
    elements: design.elements.map((el) => {
      const keep = spotsOf(el).filter((a) => known.has(a.inkId));
      if (keep.length === spotsOf(el).length) return el;
      const { spots: _old, ...plain } = el;
      void _old;
      return (keep.length ? { ...plain, spots: keep } : plain) as LabelElement;
    }),
  };
};
