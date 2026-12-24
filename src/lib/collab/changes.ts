/**
 * What a collaborative edit is, as it travels between the editor and the
 * collaboration server — and how a document changes by it.
 *
 * A document here is the shared part of the editor's state: its designs
 * (each with its layers) and its print settings. Who is looking at which
 * design, pixel selections and the like are each person's own and never
 * travel.
 *
 * An edit is a list of changes, each as small as it can be: one field of one
 * layer ("Logo's x is now 12"), one layer added or removed, one design-level
 * field, the order of a design's layers. The server puts every change from
 * everyone in one order and that order decides: where two people change the
 * same field of the same layer, the later change wins; where they change
 * different fields or different layers, both stand. Orders are merged rather
 * than replaced, so a layer someone added is never dropped by someone else
 * reordering at the same moment.
 *
 * Shared by the editor and the server: it imports nothing, uses only syntax
 * that Node can run as it is, and works on plain JSON. Pure: tested as it is.
 */

/** A design as JSON: an id, its layers, and its other fields. */
export interface DocDesign {
  id: string;
  elements: DocElement[];
  /** Smart object contents open in a tab: each person's own, never shared. */
  smartContentOf?: unknown;
  [field: string]: unknown;
}

export interface DocElement {
  id: string;
  [field: string]: unknown;
}

/** The shared part of the editor's state. */
export interface Doc {
  designs: DocDesign[];
  print: Record<string, unknown>;
}

export type Fields = Record<string, unknown>;

export type Change =
  /** A design added (or replaced whole). */
  | { t: "dput"; d: DocDesign }
  | { t: "ddel"; id: string }
  /** The order of the designs. */
  | { t: "dorder"; ids: string[] }
  /** Design-level fields set (`f`) and removed (`u`). */
  | { t: "dset"; id: string; f: Fields; u: string[] }
  /** A layer added to design `id` (or replaced whole). */
  | { t: "eput"; id: string; e: DocElement }
  | { t: "edel"; id: string; eid: string }
  /** Layer fields set and removed. */
  | { t: "eset"; id: string; eid: string; f: Fields; u: string[] }
  /** The order of design `id`'s layers, bottom first. */
  | { t: "eorder"; id: string; ids: string[] }
  /** Print settings fields. */
  | { t: "pset"; f: Fields; u: string[] };

/* ------------------------------------------------------------------ limits */

export const MAX_CHANGES = 5000;
export const MAX_ID = 100;
export const MAX_FIELDS = 200;
export const MAX_FIELD_NAME = 64;
export const MAX_DESIGNS_IN_DOC = 200;
export const MAX_ELEMENTS_IN_DESIGN = 2000;

/** Fields a change never sets: an object's identity, and its layers (they have changes of their own). */
const DESIGN_RESERVED = new Set(["id", "elements"]);
const ELEMENT_RESERVED = new Set(["id"]);
/** Names that could reach an object's prototype if ever copied carelessly. */
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

/* ------------------------------------------------------------------ helpers */

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const shared = (d: DocDesign) => !d.smartContentOf;

/** What `prev` → `next` set and removed, field by field. Unchanged fields (the same object) are left out. */
const fieldDiff = (prev: Record<string, unknown>, next: Record<string, unknown>, reserved: Set<string>): { f: Fields; u: string[] } => {
  const f: Fields = {};
  const u: string[] = [];
  for (const k of Object.keys(next)) {
    if (reserved.has(k)) continue;
    const v = next[k];
    if (v === undefined) {
      if (own(prev, k) && prev[k] !== undefined) u.push(k);
    } else if (prev[k] !== v) f[k] = v;
  }
  for (const k of Object.keys(prev)) {
    if (reserved.has(k) || own(next, k)) continue;
    if (prev[k] !== undefined) u.push(k);
  }
  return { f, u };
};

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/* ------------------------------------------------------------------ diff */

/**
 * The changes that turn `prev` into `next`. States share what didn't change
 * (the editor's states are immutable), so this looks only where the objects
 * differ. Smart object contents tabs are left out on both sides.
 */
export const diffDocs = (prev: Doc, next: Doc): Change[] => {
  const out: Change[] = [];
  if (prev.designs !== next.designs) {
    const before = prev.designs.filter(shared);
    const after = next.designs.filter(shared);
    const byId = new Map(before.map((d) => [d.id, d]));
    const afterIds = new Set(after.map((d) => d.id));
    for (const d of before) if (!afterIds.has(d.id)) out.push({ t: "ddel", id: d.id });
    for (const d of after) {
      const was = byId.get(d.id);
      if (!was) {
        out.push({ t: "dput", d });
        continue;
      }
      if (was === d) continue;
      const { f, u } = fieldDiff(was, d, DESIGN_RESERVED);
      if (Object.keys(f).length || u.length) out.push({ t: "dset", id: d.id, f, u });
      if (was.elements !== d.elements) out.push(...diffElements(d.id, was.elements, d.elements));
    }
    // Applying the changes above leaves the designs that stayed in their old order, then the new ones:
    // only an order other than that is a change of order.
    const keptBefore = before.filter((d) => afterIds.has(d.id)).map((d) => d.id);
    const afterOrder = after.map((d) => d.id);
    if (!sameIds(afterOrder, [...keptBefore, ...afterOrder.filter((id) => !byId.has(id))])) out.push({ t: "dorder", ids: afterOrder });
  }
  if (prev.print !== next.print) {
    const { f, u } = fieldDiff(prev.print ?? {}, next.print ?? {}, new Set());
    if (Object.keys(f).length || u.length) out.push({ t: "pset", f, u });
  }
  return out;
};

const diffElements = (designId: string, before: DocElement[], after: DocElement[]): Change[] => {
  const out: Change[] = [];
  const byId = new Map(before.map((e) => [e.id, e]));
  const afterIds = new Set(after.map((e) => e.id));
  for (const e of before) if (!afterIds.has(e.id)) out.push({ t: "edel", id: designId, eid: e.id });
  for (const e of after) {
    const was = byId.get(e.id);
    if (!was) out.push({ t: "eput", id: designId, e });
    else if (was !== e) {
      const { f, u } = fieldDiff(was, e, ELEMENT_RESERVED);
      if (Object.keys(f).length || u.length) out.push({ t: "eset", id: designId, eid: e.id, f, u });
    }
  }
  const kept = before.filter((e) => afterIds.has(e.id)).map((e) => e.id);
  const order = after.map((e) => e.id);
  const expected = [...kept, ...order.filter((id) => !byId.has(id))];
  if (!sameIds(order, expected)) out.push({ t: "eorder", id: designId, ids: order });
  return out;
};

/* ------------------------------------------------------------------ order */

/**
 * `wanted` as an order of `current`: ids that are gone are dropped, and ids
 * `wanted` doesn't mention (added meanwhile by someone else) keep their
 * place — right after whatever they came after in `current`.
 */
export const mergeOrder = (current: readonly string[], wanted: readonly string[]): string[] => {
  const present = new Set(current);
  const out = wanted.filter((id, i) => present.has(id) && wanted.indexOf(id) === i);
  const placed = new Set(out);
  current.forEach((id, i) => {
    if (placed.has(id)) return;
    // After the nearest earlier id that has a place; at the very start if none has.
    let at = 0;
    for (let j = i - 1; j >= 0; j -= 1) {
      const k = out.indexOf(current[j]);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    out.splice(at, 0, id);
    placed.add(id);
  });
  return out;
};

const reorder = <T extends { id: string }>(list: T[], ids: readonly string[]): T[] => {
  const order = mergeOrder(
    list.map((x) => x.id),
    ids
  );
  if (sameIds(order, list.map((x) => x.id))) return list;
  const byId = new Map(list.map((x) => [x.id, x]));
  return order.map((id) => byId.get(id) as T);
};

/* ------------------------------------------------------------------ keys */

/**
 * What a change writes, as keys: a field of a layer, a layer as a whole, a
 * design's order… Two changes with a key in common write the same thing.
 */
export const changeKeys = (c: Change): string[] => {
  switch (c.t) {
    case "dput":
    case "ddel":
      return [`d:${c.t === "dput" ? c.d.id : c.id}`];
    case "dorder":
      return ["D"];
    case "dset":
      return [...Object.keys(c.f), ...c.u].map((k) => `d:${c.id}.${k}`);
    case "eput":
      return [`e:${c.id}:${c.e.id}`];
    case "edel":
      return [`e:${c.id}:${c.eid}`];
    case "eset":
      return [...Object.keys(c.f), ...c.u].map((k) => `e:${c.id}:${c.eid}.${k}`);
    case "eorder":
      return [`o:${c.id}`];
    case "pset":
      return [...Object.keys(c.f), ...c.u].map((k) => `p.${k}`);
  }
};

/**
 * `changes` without what `skip` says to leave out: whole changes by their
 * key, single fields of a field change by theirs. (The editor leaves out
 * what it has changed itself and not yet heard back about: its own change
 * comes after, and wins.)
 */
export const withoutKeys = (changes: readonly Change[], skip: (key: string) => boolean): Change[] => {
  const out: Change[] = [];
  for (const c of changes) {
    if (c.t === "dset" || c.t === "eset" || c.t === "pset") {
      const prefix = c.t === "dset" ? `d:${c.id}.` : c.t === "eset" ? `e:${c.id}:${c.eid}.` : "p.";
      const f: Fields = {};
      for (const k of Object.keys(c.f)) if (!skip(prefix + k)) f[k] = c.f[k];
      const u = c.u.filter((k) => !skip(prefix + k));
      if (Object.keys(f).length || u.length) out.push({ ...c, f, u });
    } else if (!changeKeys(c).some(skip)) out.push(c);
  }
  return out;
};

/* ------------------------------------------------------------------ apply */

const setFields = <T extends Record<string, unknown>>(obj: T, f: Fields, u: readonly string[], reserved: Set<string>): T => {
  let out: Record<string, unknown> | null = null;
  for (const k of Object.keys(f)) {
    if (reserved.has(k) || UNSAFE.has(k) || obj[k] === f[k]) continue;
    out ??= { ...obj };
    out[k] = f[k];
  }
  for (const k of u) {
    if (reserved.has(k) || UNSAFE.has(k) || !own(obj, k)) continue;
    out ??= { ...obj };
    delete out[k];
  }
  return (out as T | null) ?? obj;
};

const mapDesign = (doc: Doc, id: string, fn: (d: DocDesign) => DocDesign): Doc => {
  const i = doc.designs.findIndex((d) => d.id === id && shared(d));
  if (i < 0) return doc;
  const next = fn(doc.designs[i]);
  if (next === doc.designs[i]) return doc;
  const designs = doc.designs.slice();
  designs[i] = next;
  return { ...doc, designs };
};

/** One change applied. A change to something that isn't there (deleted meanwhile) changes nothing. */
export const applyChange = (doc: Doc, c: Change): Doc => {
  switch (c.t) {
    case "dput": {
      const i = doc.designs.findIndex((d) => d.id === c.d.id);
      const designs = doc.designs.slice();
      if (i >= 0) designs[i] = c.d;
      else designs.push(c.d);
      return { ...doc, designs };
    }
    case "ddel":
      return doc.designs.some((d) => d.id === c.id) ? { ...doc, designs: doc.designs.filter((d) => d.id !== c.id) } : doc;
    case "dorder": {
      // Contents tabs aren't shared: they keep their places at the end.
      const sharedDesigns = doc.designs.filter(shared);
      const ordered = reorder(sharedDesigns, c.ids);
      if (ordered === sharedDesigns) return doc;
      return { ...doc, designs: [...ordered, ...doc.designs.filter((d) => !shared(d))] };
    }
    case "dset":
      return mapDesign(doc, c.id, (d) => setFields(d, c.f, c.u, DESIGN_RESERVED));
    case "eput":
      return mapDesign(doc, c.id, (d) => {
        const i = d.elements.findIndex((e) => e.id === c.e.id);
        const elements = d.elements.slice();
        if (i >= 0) elements[i] = c.e;
        else elements.push(c.e);
        return { ...d, elements };
      });
    case "edel":
      return mapDesign(doc, c.id, (d) => (d.elements.some((e) => e.id === c.eid) ? { ...d, elements: d.elements.filter((e) => e.id !== c.eid) } : d));
    case "eset":
      return mapDesign(doc, c.id, (d) => {
        const i = d.elements.findIndex((e) => e.id === c.eid);
        if (i < 0) return d;
        const next = setFields(d.elements[i], c.f, c.u, ELEMENT_RESERVED);
        if (next === d.elements[i]) return d;
        const elements = d.elements.slice();
        elements[i] = next;
        return { ...d, elements };
      });
    case "eorder":
      return mapDesign(doc, c.id, (d) => {
        const elements = reorder(d.elements, c.ids);
        return elements === d.elements ? d : { ...d, elements };
      });
    case "pset": {
      const print = setFields(doc.print ?? {}, c.f, c.u, new Set());
      return print === doc.print ? doc : { ...doc, print };
    }
  }
};

export const applyChanges = (doc: Doc, changes: readonly Change[]): Doc => changes.reduce((next, change) => applyChange(next, change), doc);

/**
 * How the server applies an edit: each change in turn, with what it
 * actually did written back — a change to something that is gone dropped,
 * an order replaced by the order that resulted. Everyone (the sender too)
 * is sent the result, so everyone ends up with the same document.
 */
export const applyAuthoritative = (doc: Doc, changes: readonly Change[]): { doc: Doc; changes: Change[] } => {
  let cur = doc;
  const done: Change[] = [];
  for (const c of changes) {
    const next = applyChange(cur, c);
    // Something added goes at the end here — which needn't be where it is on any other screen (or the sender's):
    // the order that resulted is said too, so every screen ends with the same.
    const added =
      c.t === "dput" ? !cur.designs.some((d) => d.id === c.d.id) : c.t === "eput" ? !!cur.designs.find((d) => d.id === c.id) && !cur.designs.find((d) => d.id === c.id)?.elements.some((e) => e.id === c.e.id) : false;
    if (added && c.t === "dput") {
      done.push(c, { t: "dorder", ids: next.designs.filter(shared).map((d) => d.id) });
      cur = next;
      continue;
    }
    if (added && c.t === "eput") {
      done.push(c, { t: "eorder", id: c.id, ids: (next.designs.find((d) => d.id === c.id) as DocDesign).elements.map((e) => e.id) });
      cur = next;
      continue;
    }
    if (c.t === "dorder") {
      done.push({ t: "dorder", ids: next.designs.filter(shared).map((d) => d.id) });
    } else if (c.t === "eorder") {
      const d = next.designs.find((x) => x.id === c.id);
      if (d) done.push({ t: "eorder", id: c.id, ids: d.elements.map((e) => e.id) });
    } else if (next !== cur || c.t === "dput" || c.t === "eput") {
      // A put that changed nothing (the same object) still says what is there.
      if (c.t !== "eput" || next.designs.some((d) => d.id === c.id)) done.push(c);
    }
    cur = next;
  }
  return { doc: cur, changes: done };
};

/* ------------------------------------------------------------------ reading what was sent */

const readId = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= MAX_ID ? v : null);

const readFields = (v: unknown, reserved: Set<string>): Fields | null => {
  if (!isRec(v)) return null;
  const keys = Object.keys(v);
  if (keys.length > MAX_FIELDS) return null;
  const out: Fields = {};
  for (const k of keys) {
    if (k.length === 0 || k.length > MAX_FIELD_NAME || UNSAFE.has(k) || reserved.has(k)) return null;
    if (v[k] === undefined) continue;
    out[k] = v[k];
  }
  return out;
};

const readUnset = (v: unknown, reserved: Set<string>): string[] | null => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > MAX_FIELDS) return null;
  for (const k of v) if (typeof k !== "string" || k.length === 0 || k.length > MAX_FIELD_NAME || UNSAFE.has(k) || reserved.has(k)) return null;
  return v as string[];
};

const readIds = (v: unknown, max: number): string[] | null => {
  if (!Array.isArray(v) || v.length > max) return null;
  for (const id of v) if (!readId(id)) return null;
  return v as string[];
};

const readElement = (v: unknown): DocElement | null => {
  if (!isRec(v) || !readId(v.id) || Object.keys(v).length > MAX_FIELDS) return null;
  if (Object.keys(v).some((k) => UNSAFE.has(k))) return null;
  return v as DocElement;
};

const readDesign = (v: unknown): DocDesign | null => {
  if (!isRec(v) || !readId(v.id) || !Array.isArray(v.elements) || v.elements.length > MAX_ELEMENTS_IN_DESIGN) return null;
  if (Object.keys(v).length > MAX_FIELDS || Object.keys(v).some((k) => UNSAFE.has(k)) || v.smartContentOf !== undefined) return null;
  const ids = new Set<string>();
  for (const e of v.elements) {
    const el = readElement(e);
    if (!el || ids.has(el.id)) return null;
    ids.add(el.id);
  }
  return v as DocDesign;
};

/**
 * Changes as they arrived over the network, checked one by one: every id an
 * id, every field name a plain name, every list of a sane length. Null when
 * any of them isn't what a change is — the whole edit is refused rather
 * than half of it applied.
 */
export const readChanges = (raw: unknown): Change[] | null => {
  if (!Array.isArray(raw) || raw.length > MAX_CHANGES) return null;
  const out: Change[] = [];
  for (const c of raw) {
    if (!isRec(c)) return null;
    switch (c.t) {
      case "dput": {
        const d = readDesign(c.d);
        if (!d) return null;
        out.push({ t: "dput", d });
        break;
      }
      case "ddel": {
        const id = readId(c.id);
        if (!id) return null;
        out.push({ t: "ddel", id });
        break;
      }
      case "dorder": {
        const ids = readIds(c.ids, MAX_DESIGNS_IN_DOC);
        if (!ids) return null;
        out.push({ t: "dorder", ids });
        break;
      }
      case "dset": {
        const id = readId(c.id);
        const f = readFields(c.f, DESIGN_RESERVED);
        const u = readUnset(c.u, DESIGN_RESERVED);
        if (!id || !f || !u || (c.f as Fields).smartContentOf !== undefined) return null;
        out.push({ t: "dset", id, f, u });
        break;
      }
      case "eput": {
        const id = readId(c.id);
        const e = readElement(c.e);
        if (!id || !e) return null;
        out.push({ t: "eput", id, e });
        break;
      }
      case "edel": {
        const id = readId(c.id);
        const eid = readId(c.eid);
        if (!id || !eid) return null;
        out.push({ t: "edel", id, eid });
        break;
      }
      case "eset": {
        const id = readId(c.id);
        const eid = readId(c.eid);
        const f = readFields(c.f, ELEMENT_RESERVED);
        const u = readUnset(c.u, ELEMENT_RESERVED);
        if (!id || !eid || !f || !u) return null;
        out.push({ t: "eset", id, eid, f, u });
        break;
      }
      case "eorder": {
        const id = readId(c.id);
        const ids = readIds(c.ids, MAX_ELEMENTS_IN_DESIGN);
        if (!id || !ids) return null;
        out.push({ t: "eorder", id, ids });
        break;
      }
      case "pset": {
        const f = readFields(c.f, new Set());
        const u = readUnset(c.u, new Set());
        if (!f || !u) return null;
        out.push({ t: "pset", f, u });
        break;
      }
      default:
        return null;
    }
  }
  return out;
};

/** A whole document as it arrived (a project being created), checked the same way. Null when it isn't one. */
export const readDoc = (raw: unknown): Doc | null => {
  if (!isRec(raw) || !Array.isArray(raw.designs) || raw.designs.length === 0 || raw.designs.length > MAX_DESIGNS_IN_DOC) return null;
  const ids = new Set<string>();
  const designs: DocDesign[] = [];
  for (const d of raw.designs) {
    const design = readDesign(d);
    if (!design || ids.has(design.id)) return null;
    ids.add(design.id);
    designs.push(design);
  }
  const print = raw.print === undefined ? {} : readFields(raw.print, new Set());
  if (!print) return null;
  return { designs, print };
};
