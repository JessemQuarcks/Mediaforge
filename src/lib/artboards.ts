/**
 * Artboards: several canvases in one document — the front and the back of a
 * label, or one label in three sizes. Each artboard is a design in its own
 * right, with its own size and layers, so every tool works on it as it does
 * on any design; what makes them one document is the `artboard` each
 * carries (see `ArtboardInfo`). A design without it is a document with one
 * artboard.
 *
 * Pure: everything here takes the list of designs and gives back a new one.
 */
import type { CustomFont, LabelDesign, PrintSettings } from "../types";
import { remapFrameLayers } from "./animation/frames";
import { scaleDesign } from "./imageSize/scale";
import { remapTracks } from "./motion/motion";
import { activeData, runLength } from "./printData";
import { tr } from "../i18n";

/** The most artboards one document holds. */
export const MAX_ARTBOARDS = 24;
/** The most copies of one artboard an export or a print run makes. */
export const MAX_COPIES = 5000;
export const MAX_ARTBOARD_NAME = 80;

/** What the designs of one document have in common: the document's id, or the design's own when it stands alone. */
export const documentKey = (design: LabelDesign): string => design.artboard?.documentId ?? design.id;

export const sameDocument = (a: LabelDesign, b: LabelDesign): boolean => documentKey(a) === documentKey(b);

/** The artboards of the document this design belongs to, in order. A design that stands alone is its only one. */
export const artboardsOf = (designs: readonly LabelDesign[], design: LabelDesign): LabelDesign[] => {
  if (!design.artboard) return [design];
  const key = documentKey(design);
  return designs.filter((d) => !d.smartContentOf && d.artboard?.documentId === key);
};

/** The first artboard of every document, in order: one entry per document, and the same one whichever artboard is open. */
export const documentHeads = (designs: readonly LabelDesign[]): LabelDesign[] => {
  const seen = new Set<string>();
  return designs.filter((d) => {
    const key = documentKey(d);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const artboardName = (design: LabelDesign): string => design.artboard?.name || tr("artboards.artboardN", { n: 1 });

/** Whether an export or a print run of the document takes this artboard. */
export const artboardIncluded = (design: LabelDesign): boolean => !design.artboard?.skip;

/** How many of this artboard an export or a print run of the document makes. */
export const artboardCopies = (design: LabelDesign): number => Math.min(Math.max(Math.round(design.artboard?.copies ?? 1) || 1, 1), MAX_COPIES);

/** "Jar label – Front": what an artboard's files and menu entries are called. A design that stands alone keeps its name. */
export const artboardTitle = (design: LabelDesign): string => (design.artboard ? `${design.name} – ${design.artboard.name}` : design.name);

const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_ARTBOARD_NAME);

/** A name no other artboard of the document has: "Front", then "Front 2". */
export const uniqueArtboardName = (members: readonly LabelDesign[], wanted: string, exceptId?: string): string => {
  const base = cleanName(wanted) || tr("artboards.artboardN", { n: members.length + 1 });
  const taken = new Set(members.filter((m) => m.id !== exceptId).map((m) => artboardName(m).toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) {
    const next = `${base} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
};

/** The name a new artboard is offered: "Artboard 3", skipping any already there. */
export const nextArtboardName = (members: readonly LabelDesign[]): string => {
  const taken = new Set(members.map((m) => artboardName(m).toLowerCase()));
  for (let n = members.length + 1; ; n += 1) {
    const name = tr("artboards.artboardN", { n });
    if (!taken.has(name.toLowerCase())) return name;
  }
};

const mapDesign = (designs: readonly LabelDesign[], id: string, change: (design: LabelDesign) => LabelDesign): LabelDesign[] =>
  designs.map((d) => (d.id === id ? change(d) : d));

/* ------------------------------------------------------------------ making one */

export interface NewArtboard {
  name: string;
  /** mm */
  width: number;
  height: number;
  /** Empty, or with everything the artboard it is made from holds. */
  from: "blank" | "copy";
  /** A copy at another size: its layers scaled to fit the new size (from the top-left corner), rather than left as they are. */
  scale?: boolean;
}

/** A copy of a design's layers under new ids, with what names layers by id (animation frames, motion) following. */
const copyOf = (design: LabelDesign, makeId: () => string): LabelDesign => {
  const ids = new Map(design.elements.map((e) => [e.id, makeId()]));
  return {
    ...design,
    elements: design.elements.map((e) => ({ ...e, id: ids.get(e.id) as string })),
    ...(design.animation ? { animation: remapFrameLayers(design.animation, ids) } : {}),
    ...(design.motion ? { motion: remapTracks(design.motion, ids) } : {}),
  };
};

/**
 * A new artboard for the document `source` belongs to. It takes the
 * document's name, unit, resolution, colour mode and fonts; a copy takes the
 * source's layers too. `makeId` is called once for the artboard, then once
 * per copied layer.
 */
export const makeArtboard = (source: LabelDesign, spec: NewArtboard, makeId: () => string): LabelDesign => {
  const id = makeId();
  const artboard = { documentId: documentKey(source), name: cleanName(spec.name) || tr("artboards.artboardN", { n: 2 }) };
  if (spec.from === "copy") {
    const copy = copyOf(source, makeId);
    const k = Math.min(spec.width / source.width, spec.height / source.height);
    const sized = spec.scale && Math.abs(k - 1) > 1e-9 ? scaleDesign(copy, { sx: k, sy: k, scaleStyles: true }) : copy;
    const { updatedAt: _stamp, ...rest } = sized;
    void _stamp;
    return { ...rest, id, width: spec.width, height: spec.height, artboard };
  }
  return {
    id,
    name: source.name,
    width: spec.width,
    height: spec.height,
    unit: source.unit,
    ...(source.resolution !== undefined ? { resolution: source.resolution } : {}),
    background: source.background,
    border: { ...source.border },
    elements: [],
    fonts: source.fonts ?? [],
    ...(source.colorMode ? { colorMode: source.colorMode } : {}),
    ...(source.globalLight ? { globalLight: source.globalLight } : {}),
    // The document's character and paragraph styles are every artboard's.
    ...(source.textStyles ? { textStyles: source.textStyles } : {}),
    artboard,
  };
};

/**
 * The designs with `board` added to the document of the design `sourceId`,
 * after that document's last artboard. A design that stood alone becomes the
 * document's first artboard. Null when the document is full or the source is
 * not there.
 */
export const addArtboard = (designs: readonly LabelDesign[], sourceId: string, board: LabelDesign): LabelDesign[] | null => {
  const source = designs.find((d) => d.id === sourceId);
  if (!source || source.smartContentOf) return null;
  const key = documentKey(source);
  const members = artboardsOf(designs, source);
  if (members.length >= MAX_ARTBOARDS) return null;
  const withInfo = designs.map((d) => (d.id === source.id && !d.artboard ? { ...d, artboard: { documentId: key, name: tr("artboards.artboardN", { n: 1 }) } } : d));
  const named = withInfo.filter((d) => d.artboard?.documentId === key);
  const added: LabelDesign = {
    ...board,
    name: source.name,
    artboard: { documentId: key, name: uniqueArtboardName(named, board.artboard?.name ?? "") },
  };
  const last = withInfo.reduce((at, d, i) => (d.artboard?.documentId === key ? i : at), -1);
  return [...withInfo.slice(0, last + 1), added, ...withInfo.slice(last + 1)];
};

/* ------------------------------------------------------------------ changing them */

export const renameArtboard = (designs: readonly LabelDesign[], id: string, name: string): LabelDesign[] => {
  const design = designs.find((d) => d.id === id);
  if (!design?.artboard) return [...designs];
  const next = uniqueArtboardName(artboardsOf(designs, design), name || design.artboard.name, id);
  if (next === design.artboard.name) return [...designs];
  return mapDesign(designs, id, (d) => ({ ...d, artboard: { ...(d.artboard as NonNullable<LabelDesign["artboard"]>), name: next } }));
};

/** The document's name, on every one of its artboards. */
export const renameDocument = (designs: readonly LabelDesign[], id: string, name: string): LabelDesign[] => {
  const design = designs.find((d) => d.id === id);
  const next = name.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!design || !next) return [...designs];
  const key = documentKey(design);
  return designs.map((d) => (documentKey(d) === key && !d.smartContentOf && d.name !== next ? { ...d, name: next } : d));
};

/** Whether the artboard is exported and printed with its document, and how many of it. */
export const setArtboardOutput = (designs: readonly LabelDesign[], id: string, output: { include?: boolean; copies?: number }): LabelDesign[] =>
  mapDesign(designs, id, (d) => {
    if (!d.artboard) return d;
    const { skip: _skip, copies: _copies, ...rest } = d.artboard;
    void _skip;
    void _copies;
    const include = output.include ?? !d.artboard.skip;
    const copies = Math.min(Math.max(Math.round(output.copies ?? d.artboard.copies ?? 1) || 1, 1), MAX_COPIES);
    const next = { ...rest, ...(include ? {} : { skip: true }), ...(copies > 1 ? { copies } : {}) };
    return next.skip === d.artboard.skip && next.copies === d.artboard.copies ? d : { ...d, artboard: next };
  });

/** The artboard one place earlier (`by` −1) or later (+1) among its document's. */
export const moveArtboard = (designs: readonly LabelDesign[], id: string, by: -1 | 1): LabelDesign[] => {
  const design = designs.find((d) => d.id === id);
  if (!design?.artboard) return [...designs];
  const members = artboardsOf(designs, design);
  const other = members[members.indexOf(design) + by];
  if (!other) return [...designs];
  const a = designs.indexOf(design);
  const b = designs.indexOf(other);
  const out = [...designs];
  out[a] = other;
  out[b] = design;
  return out;
};

/**
 * The designs without this artboard (and without smart object contents open
 * from it), and the artboard to show instead. Null when it is its document's
 * only one: a document always has an artboard.
 */
export const removeArtboard = (designs: readonly LabelDesign[], id: string): { designs: LabelDesign[]; nextId: string } | null => {
  const design = designs.find((d) => d.id === id);
  if (!design?.artboard) return null;
  const members = artboardsOf(designs, design);
  if (members.length <= 1) return null;
  const at = members.indexOf(design);
  const next = members[at + 1] ?? members[at - 1];
  return { designs: designs.filter((d) => d.id !== id && d.smartContentOf?.designId !== id), nextId: next.id };
};

/** The designs without the document this design belongs to: every artboard of it, and contents open from them. */
export const removeDocument = (designs: readonly LabelDesign[], id: string): LabelDesign[] => {
  const design = designs.find((d) => d.id === id);
  if (!design) return [...designs];
  const gone = new Set(artboardsOf(designs, design).map((d) => d.id));
  return designs.filter((d) => !gone.has(d.id) && !(d.smartContentOf && gone.has(d.smartContentOf.designId)));
};

/**
 * A copy of the whole document — every artboard, under new ids — called
 * `name`, after the last design. Gives the copy of the artboard `id` too:
 * the one to open.
 */
export const duplicateDocument = (designs: readonly LabelDesign[], id: string, name: string, makeId: () => string): { designs: LabelDesign[]; activeId: string } | null => {
  const design = designs.find((d) => d.id === id);
  if (!design) return null;
  const members = artboardsOf(designs, design);
  const documentId = makeId();
  let activeId = "";
  const copies = members.map((m) => {
    const copy: LabelDesign = { ...copyOf(m, makeId), id: makeId(), name, ...(m.artboard ? { artboard: { ...m.artboard, documentId } } : {}) };
    if (m.id === id) activeId = copy.id;
    return copy;
  });
  return { designs: [...designs, ...copies], activeId };
};

/* ------------------------------------------------------------------ fonts */

/** A change to the document's fonts, on every artboard of it: type set on the back is drawn with the font added on the front. */
export const withDocumentFonts = (designs: readonly LabelDesign[], id: string, change: (fonts: CustomFont[]) => CustomFont[]): LabelDesign[] => {
  const design = designs.find((d) => d.id === id);
  if (!design) return [...designs];
  const key = documentKey(design);
  return designs.map((d) => {
    if (d.id !== id && (d.smartContentOf || documentKey(d) !== key)) return d;
    const fonts = d.fonts ?? [];
    const next = change(fonts);
    return next === fonts ? d : { ...d, fonts: next };
  });
};

/* ------------------------------------------------------------------ what was stored, what is imported */

/**
 * Designs read back from storage or a file, their artboards made
 * consistent: every artboard of a document carries the document's name (the
 * first one's), no two the same artboard name, none past the limit — and a
 * design that could not be an artboard (smart object contents) is not one.
 */
export const repairArtboards = (designs: readonly LabelDesign[]): LabelDesign[] => {
  const seen = new Map<string, LabelDesign[]>();
  return designs.map((d) => {
    if (!d.artboard) return d;
    const members = seen.get(d.artboard.documentId) ?? [];
    if (d.smartContentOf || members.length >= MAX_ARTBOARDS) {
      const { artboard: _dropped, ...rest } = d;
      void _dropped;
      return rest;
    }
    const name = uniqueArtboardName(members, d.artboard.name);
    const documentName = members[0]?.name ?? d.name;
    const out = name === d.artboard.name && documentName === d.name ? d : { ...d, name: documentName, artboard: { ...d.artboard, name } };
    seen.set(d.artboard.documentId, [...members, out]);
    return out;
  });
};

/**
 * Designs coming in beside the ones already open: a document among them
 * whose id is already in use gets a new one, so its artboards arrive as a
 * document of their own instead of joining the one open.
 */
export const separateDocuments = (incoming: readonly LabelDesign[], existing: readonly LabelDesign[], makeId: () => string): LabelDesign[] => {
  const taken = new Set(existing.map(documentKey));
  const renamed = new Map<string, string>();
  return incoming.map((d) => {
    if (!d.artboard || !taken.has(d.artboard.documentId)) return d;
    const documentId = renamed.get(d.artboard.documentId) ?? makeId();
    renamed.set(d.artboard.documentId, documentId);
    return { ...d, artboard: { ...d.artboard, documentId } };
  });
};

/* ------------------------------------------------------------------ printing the document */

/** One artboard's part of a print run: the artboard, and the run as it prints it. */
export interface ArtboardRun {
  design: LabelDesign;
  print: PrintSettings;
}

/**
 * What printing prints. A design that stands alone prints the run as it is
 * set. A document with artboards prints each artboard that is included, in
 * order, as many times as it asks for — every one numbered from the run's
 * start number — except an artboard filled from a CSV, which prints a label
 * per row as ever.
 */
export const documentRuns = (designs: readonly LabelDesign[], design: LabelDesign, print: PrintSettings): ArtboardRun[] => {
  if (!design.artboard) return [{ design, print }];
  return artboardsOf(designs, design)
    .filter(artboardIncluded)
    .map((d) => ({ design: d, print: activeData(print, d) ? print : { ...print, count: artboardCopies(d) } }));
};

/** How many labels those runs come to. */
export const documentRunLength = (runs: readonly ArtboardRun[]): number => runs.reduce((sum, run) => sum + runLength(run.print, run.design), 0);
