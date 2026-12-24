/**
 * The editor's side of a script run: what goes into the sandbox, and what
 * is believed of what comes out.
 *
 * In: a copy of the documents (`openSession`). Pictures, masks and fonts —
 * megabytes of text a script has no use for — stay behind: each is swapped
 * for a short token, and put back when the documents return.
 *
 * Out: whatever the script made of the copy (`closeSession`). None of it is
 * trusted. A document that comes back exactly as it went is the editor's
 * own, untouched; every other one is read field by field through the same
 * checks a saved project goes through (`normalizeDesign`), so a script can
 * no more put something odd in a document than a damaged file can. What
 * can't be right — no documents, too many, something that isn't one — fails
 * the whole run, and nothing changes.
 *
 * Pure but for measuring type (point text is fitted to its words, as after
 * any edit): no sandbox, no storage.
 */
import type { ActionDef } from "../actions/model";
import { repairArtboards } from "../artboards";
import { batchSupport } from "../batch/plan";
import { playAction } from "../batch/player";
import { createBlankDesign, createElement } from "../defaults";
import { MAX_DESIGNS, MAX_ELEMENTS, MAX_GROUPS, normalizeDesign, normalizePrint } from "../storage";
import { fitPointText, isPointText, measurePointText } from "../textLayout";
import { reflowFrames } from "../autoLayout/engine";
import { refitWarps } from "../warpText";
import { domMeasurer } from "../autoLayout/measure";
import { newId } from "../units";
import type { ElementType, LabelDesign, LabelElement, PrintSettings } from "../../types";
import { tr } from "../../i18n";

/** A failure of a script run, with a message fit to show as it is. */
export class ScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptError"; // i18n-ignore
  }
}

export interface SessionInput {
  designs: readonly LabelDesign[];
  activeId: string | null;
  print: PrintSettings;
  /** The selected layers and groups of the active design. */
  selection: readonly string[];
  /** The designs that have a tab, in tab order. Unset: all of them. */
  open?: readonly string[];
  /** The actions `doc.play()` may play. */
  actions?: readonly ActionDef[];
  /** In a batch: which picture this is. */
  batch?: { index: number; count: number; fileName: string };
}

export interface Session {
  /** What the sandbox is sent. */
  snapshot: Record<string, unknown>;
  input: SessionInput;
  /** Each document as it was sent, as text: one that comes back the same is untouched. */
  sent: Map<string, string>;
  original: Map<string, LabelDesign>;
  /** The long strings kept behind, by the token that stands for each. */
  blobs: Map<string, string>;
  tokens: Map<string, string>;
  prefix: string;
}

export interface Outcome {
  designs: LabelDesign[];
  activeId: string;
  /** The documents that have a tab, in tab order: the active one among them. */
  open: string[];
  print: PrintSettings;
  selection: string[];
  summary: { added: number; removed: number; changed: number };
}

/** Strings longer than this stay with the editor. */
const BLOB_CHARS = 1024;
/** The most text one document may come back as (its pictures not counted: they never left). */
const MAX_DESIGN_CHARS = 16 * 1024 * 1024;

/** The layers `doc.add()` can make, as the editor makes them. */
const ADDABLE: ElementType[] = ["text", "number", "shape", "image", "barcode"];

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A design as text, its long strings swapped for tokens. */
const pack = (session: Pick<Session, "blobs" | "tokens" | "prefix">, design: LabelDesign): string =>
  JSON.stringify(design, (_key, value: unknown) => {
    if (typeof value !== "string" || value.length <= BLOB_CHARS) return value;
    let token = session.tokens.get(value);
    if (!token) {
      token = `${session.prefix}${session.tokens.size}`;
      session.tokens.set(value, token);
      session.blobs.set(token, value);
    }
    return token;
  });

/** Text back into data, every token it holds swapped for what it stood for. A token that was never given out stays text. */
const unpack = (session: Pick<Session, "blobs" | "prefix">, text: string): unknown =>
  JSON.parse(text, (_key, value: unknown) => (typeof value === "string" && value.startsWith(session.prefix) ? (session.blobs.get(value) ?? value) : value));

/** A copy of the documents for a sandbox to work on, and what is needed to read its answer. */
export const openSession = (input: SessionInput): Session => {
  // Unguessable, so no string a script makes can pass for a token of another run.
  // i18n-ignore
  const session: Session = { snapshot: {}, input, sent: new Map(), original: new Map(), blobs: new Map(), tokens: new Map(), prefix: `\u0001blob:${newId()}:` };
  const designs: unknown[] = [];
  for (const design of input.designs) {
    // The contents of a smart object open in a tab are part of their document, not a document.
    if (design.smartContentOf || session.original.has(design.id)) continue;
    const text = pack(session, design);
    session.sent.set(design.id, text);
    session.original.set(design.id, design);
    designs.push(JSON.parse(text));
  }
  const templates: Record<string, unknown> = {};
  for (const type of ADDABLE) {
    const template: Record<string, unknown> = { ...createElement(type, { width: 1000, height: 1000 }) };
    delete template.id;
    delete template.x;
    delete template.y;
    templates[type] = template;
  }
  const blank: Record<string, unknown> = { ...createBlankDesign() };
  delete blank.id;
  delete blank.elements;
  session.snapshot = {
    designs,
    activeId: input.activeId,
    open: [...(input.open ?? input.designs.map((d) => d.id))],
    selection: [...input.selection],
    print: { startNumber: input.print.startNumber, count: input.print.count, gap: input.print.gap },
    actions: (input.actions ?? []).map((a) => a.name),
    limits: { documents: MAX_DESIGNS, layers: MAX_ELEMENTS, groups: MAX_GROUPS },
    templates,
    blank,
    ...(input.batch ? { batch: input.batch } : {}),
  };
  return session;
};

/** One document a sandbox sent, read: checked, its pictures back in place. */
const readDesign = (session: Session, raw: unknown, text: string): LabelDesign => {
  const name = isRec(raw) && typeof raw.name === "string" ? raw.name.slice(0, 60) : "?";
  if (text.length > MAX_DESIGN_CHARS) throw new ScriptError(tr("scripting.session.nameIsTooLargeToTake", { name }));
  const value = unpack(session, text);
  if (isRec(value) && Array.isArray(value.elements) && value.elements.length > MAX_ELEMENTS) {
    throw new ScriptError(tr("scripting.session.nameWouldHaveCountLayersA", { name, count: value.elements.length, max: MAX_ELEMENTS }));
  }
  // A script makes documents, never the contents tab of a smart object.
  if (isRec(value)) delete value.smartContentOf;
  const design = normalizeDesign(value);
  if (!design) throw new ScriptError(tr("scripting.session.theScriptLeftSomethingThatIs"));
  // No two layers of a document share an id.
  const seen = new Set<string>();
  let clash = false;
  const elements = design.elements.map((e) => {
    if (!seen.has(e.id)) return seen.add(e.id), e;
    clash = true;
    const id = newId();
    seen.add(id);
    return { ...e, id } as LabelElement;
  });
  return clash ? { ...design, elements } : design;
};

/** Point text follows its words: fitted against what it was, or — new — to what it says. */
const fitType = (before: LabelDesign | undefined, design: LabelDesign): LabelDesign => {
  const fitted = before ? fitPointText(before, design) : design;
  const known = new Set(before?.elements.map((e) => e.id));
  let changed = false;
  const elements = fitted.elements.map((el) => {
    if (known.has(el.id) || !isPointText(el)) return el;
    const size = measurePointText(el.text, el.typography);
    if (!size) return el;
    changed = true;
    return { ...el, width: size.width, height: size.height };
  });
  // Frames then make room for whatever the script changed, as after an edit by hand.
  return reflowFrames(before ?? null, refitWarps(before ?? null, changed ? { ...fitted, elements } : fitted), domMeasurer);
};

/** What a new document is measured against: the one it was copied from, its layers under the copy's ids. */
const originOf = (session: Session, origins: unknown, id: string): LabelDesign | undefined => {
  const from = isRec(origins) ? origins[id] : null;
  if (!isRec(from) || typeof from.design !== "string" || !isRec(from.layers)) return undefined;
  const source = session.original.get(from.design);
  if (!source) return undefined;
  const fresh = new Map<string, string>();
  for (const [copy, old] of Object.entries(from.layers)) if (typeof old === "string") fresh.set(old, copy);
  return { ...source, elements: source.elements.map((e) => (fresh.has(e.id) ? ({ ...e, id: fresh.get(e.id) as string } as LabelElement) : e)) };
};

/**
 * What a sandbox sent back, as documents to put in place of the ones it was
 * given. Throws a `ScriptError`, in words, for anything that can't be.
 */
export const closeSession = (session: Session, raw: unknown, now = Date.now()): Outcome => {
  if (!isRec(raw) || !Array.isArray(raw.designs)) throw new ScriptError(tr("scripting.session.theScriptLeftSomethingThatIs"));
  if (raw.designs.length === 0) throw new ScriptError(tr("scripting.session.aProjectKeepsAtLeastOne"));
  if (raw.designs.length > MAX_DESIGNS) throw new ScriptError(tr("scripting.session.theScriptMadeCountDocumentsA", { count: raw.designs.length, max: MAX_DESIGNS }));

  const seen = new Set<string>();
  let added = 0;
  let changed = 0;
  let designs = raw.designs.map((entry: unknown): LabelDesign => {
    if (!isRec(entry)) throw new ScriptError(tr("scripting.session.theScriptLeftSomethingThatIs"));
    const text = JSON.stringify(entry);
    const id = typeof entry.id === "string" ? entry.id : "";
    const before = seen.has(id) ? undefined : session.original.get(id);
    if (before && session.sent.get(id) === text) {
      seen.add(id);
      return before;
    }
    let design = readDesign(session, entry, text);
    // An id is one document's: a second with it is a document of its own.
    if (seen.has(design.id)) design = { ...design, id: newId() };
    seen.add(design.id);
    if (before) changed += 1;
    else added += 1;
    return { ...fitType(before ?? originOf(session, raw.origins, id), design), updatedAt: now };
  });
  designs = repairArtboards(designs);
  const removed = [...session.original.keys()].filter((id) => !seen.has(id)).length;

  const wanted = typeof raw.activeId === "string" ? raw.activeId : "";
  const active = designs.find((d) => d.id === wanted) ?? designs.find((d) => d.id === session.input.activeId) ?? designs[0];
  const ids = new Set([...active.elements.map((e) => e.id), ...(active.groups ?? []).map((g) => g.id)]);
  const selection = (Array.isArray(raw.selection) ? raw.selection : []).filter((id): id is string => typeof id === "string" && ids.has(id));
  // The run's own numbers; what drives it from a spreadsheet was never the script's to see.
  const print = normalizePrint({ ...session.input.print, ...(isRec(raw.print) ? { startNumber: raw.print.startNumber, count: raw.print.count, gap: raw.print.gap } : {}) });
  const here = new Set(designs.map((d) => d.id));
  const open = [...new Set((Array.isArray(raw.open) ? raw.open : []).filter((id): id is string => typeof id === "string" && here.has(id)))];
  if (!open.includes(active.id)) open.push(active.id);
  return { designs, activeId: active.id, open, print, selection: [...new Set(selection)], summary: { added, removed, changed } };
};

/**
 * `doc.play(name)`: one of the editor's actions played on a document the
 * sandbox sent, and the document sent back. The action runs here, through
 * the player a batch uses — never on the open document, never in the undo
 * history: what it made only counts if the script's run does.
 */
export const playForSession = async (session: Session, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ design: unknown; selection: string[] }> => {
  const wanted = typeof args.action === "string" ? args.action : "";
  const actions = session.input.actions ?? [];
  const action = actions.find((a) => a.name === wanted) ?? actions.find((a) => a.name.toLowerCase() === wanted.toLowerCase());
  if (!action) throw new ScriptError(tr("scripting.session.thereIsNoActionCalledName", { name: wanted.slice(0, 80) }));
  const blocked = batchSupport(action).blocked[0];
  if (blocked) throw new ScriptError(tr("scripting.session.nameCantBePlayedFromA", { name: action.name, step: blocked.label, reason: blocked.reason }));
  if (!isRec(args.design)) throw new ScriptError(tr("scripting.session.theScriptLeftSomethingThatIs"));
  const design = readDesign(session, args.design, JSON.stringify(args.design));
  const ids = new Set([...design.elements.map((e) => e.id), ...(design.groups ?? []).map((g) => g.id)]);
  const selectedIds = (Array.isArray(args.selection) ? args.selection : []).filter((id): id is string => typeof id === "string" && ids.has(id));
  const played = await playAction({ design, selectedIds, selection: null }, action, { signal });
  // Pictures it made stay here, under tokens of their own.
  return { design: JSON.parse(pack(session, played.design)), selection: played.selectedIds };
};
