import { perLocale, tr } from "../i18n";
/**
 * The undo history: one linear timeline of document states, like
 * Photoshop's History panel.
 *
 * Every edit is a transaction. It runs, and the document state it leaves
 * becomes the next entry, labelled with what it was ("Brush Stroke", "New
 * Layer"). Undo, redo and clicking an entry in the History panel all move the
 * same cursor along the timeline. Undoing twice and editing drops the two
 * undone entries, as in any editor.
 *
 * Entries hold whole states (cheap: states are immutable and share what did
 * not change), so a step never depends on replaying the ones around it.
 * That's why redo is as reliable as undo.
 *
 * When steps merge: a continuous edit (a drag, a slider scrub, typing in a
 * field) makes many calls with the same key. They merge into one entry while
 * they belong to the same pointer gesture, and for keyboard edits, while they
 * keep arriving within COALESCE_MS — or, in a run of arrow-key nudges, however
 * far apart they arrive. Two separate gestures never merge, even
 * with the same key: two quick brush strokes are two steps. `batch` groups
 * several different edits into one step under one label.
 */

export const HISTORY_LIMIT = 100;
/** Keyboard edits with one key closer together than this form one step. */
export const COALESCE_MS = 700;

export interface EditMeta {
  /** What the edit is, for merging: same key, same gesture → same step. */
  key: string;
  /** Shown in the History panel. */
  label: string;
  /** The pointer gesture the edit happened in (see gesture.ts). */
  gesture: number;
  /** A pointer is held down: a drag in progress merges however slow it is. */
  held: boolean;
  /** A run of arrow-key presses (see gesture.ts): nudges merge however far apart they come. */
  run?: boolean;
  at: number;
  /** The document the edit was made in, so undo can show it. */
  designId: string | null;
}

export interface HistoryEntry<S> {
  /** Unique for the life of the timeline; stable while the entry exists. */
  id: number;
  label: string;
  key: string;
  gesture: number;
  at: number;
  designId: string | null;
  /** The document as this step left it. */
  state: S;
}

/** What the History panel lists. */
export interface HistoryItem {
  id: number;
  label: string;
  designId: string | null;
  at: number;
}

export class Timeline<S> {
  private list: HistoryEntry<S>[];
  private index = 0;
  private nextId = 1;
  /** The entry at the cursor takes no more merges: it was restored, or a batch closed it. */
  private sealed = true;
  /** An open batch: everything recorded joins one entry with this label. */
  private batchLabel: string | null = null;
  private batchDepth = 0;
  private batchEntry: number | null = null;

  constructor(initial: S, private readonly limit = HISTORY_LIMIT, baseLabel = tr("common.open")) {
    this.list = [this.make(initial, { key: "", label: baseLabel, gesture: -1, held: false, at: Date.now(), designId: null })];
  }

  private make(state: S, meta: EditMeta): HistoryEntry<S> {
    return { id: this.nextId++, label: meta.label, key: meta.key, gesture: meta.gesture, at: meta.at, designId: meta.designId, state };
  }

  get cursor(): number {
    return this.index;
  }
  get entries(): readonly HistoryEntry<S>[] {
    return this.list;
  }
  get current(): S {
    return this.list[this.index].state;
  }
  get canUndo(): boolean {
    return this.index > 0;
  }
  get canRedo(): boolean {
    return this.index < this.list.length - 1;
  }
  /** Steps that can be undone and redone (the base entry is not a step). */
  get undoCount(): number {
    return this.index;
  }
  get redoCount(): number {
    return this.list.length - 1 - this.index;
  }

  items(): HistoryItem[] {
    return this.list.map(({ id, label, designId, at }) => ({ id, label, designId, at }));
  }

  /**
   * Record the state an edit left. Returns "merged" when it joined the
   * entry at the cursor (same continuous edit, or an open batch) and
   * "pushed" when it became a new step.
   */
  record(state: S, meta: EditMeta): "merged" | "pushed" {
    const last = this.list[this.index];
    const inBatch = this.batchDepth > 0;
    const merge = inBatch
      ? this.batchEntry === last.id
      : !this.sealed &&
        this.index > 0 &&
        this.index === this.list.length - 1 &&
        last.key === meta.key &&
        last.gesture === meta.gesture &&
        (meta.held || meta.run || meta.at - last.at < COALESCE_MS);
    if (merge) {
      this.list[this.index] = { ...last, state, at: meta.at };
      return "merged";
    }
    const entry = this.make(state, inBatch && this.batchLabel ? { ...meta, label: this.batchLabel } : meta);
    // A new step drops whatever had been undone.
    this.list = [...this.list.slice(0, this.index + 1), entry];
    // Beyond the limit the oldest states go; the oldest left becomes the base.
    if (this.list.length > this.limit + 1) this.list = this.list.slice(this.list.length - (this.limit + 1));
    this.index = this.list.length - 1;
    this.sealed = false;
    if (inBatch) this.batchEntry = entry.id;
    return "pushed";
  }

  /**
   * Run `fn`; everything it records is one step called `label`. Nested
   * batches join the outermost. Nothing recorded, nothing added.
   */
  batch<T>(label: string, fn: () => T): T {
    if (this.batchDepth === 0) {
      this.batchLabel = label;
      this.batchEntry = null;
    }
    this.batchDepth++;
    try {
      return fn();
    } finally {
      this.batchDepth--;
      if (this.batchDepth === 0) {
        if (this.batchEntry !== null) this.sealed = true;
        this.batchLabel = null;
        this.batchEntry = null;
      }
    }
  }

  /**
   * Like `batch`, for work that waits in between (playing an action: a
   * filter renders, then the next step runs). Everything recorded until the
   * returned function is called is one step called `label`. Calling it again
   * does nothing. The caller keeps other edits out meanwhile.
   */
  open(label: string): () => void {
    if (this.batchDepth === 0) {
      this.batchLabel = label;
      this.batchEntry = null;
    }
    this.batchDepth++;
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      this.batchDepth--;
      if (this.batchDepth === 0) {
        if (this.batchEntry !== null) this.sealed = true;
        this.batchLabel = null;
        this.batchEntry = null;
      }
    };
  }

  /** The id of the entry at the cursor (the base's too). */
  get currentId(): number {
    return this.list[this.index].id;
  }

  /** The step at the cursor, for `extend` (null at the base). */
  mark(): number | null {
    return this.index > 0 ? this.list[this.index].id : null;
  }

  /**
   * Run `fn` as part of step `entryId`, renamed `label` — when that step is
   * still the newest and showing (nothing happened since it was marked).
   * Otherwise it's a batch of its own. For work that makes a step, waits
   * (rendering), and finishes it: the new layer a fill lands on, and the fill.
   */
  extend<T>(entryId: number | null, label: string, fn: () => T): T {
    const last = this.list[this.index];
    if (entryId === null || this.batchDepth > 0 || last.id !== entryId || this.index !== this.list.length - 1) {
      return this.batch(label, fn);
    }
    this.list[this.index] = { ...last, label };
    this.batchDepth++;
    this.batchLabel = label;
    this.batchEntry = last.id;
    try {
      return fn();
    } finally {
      this.batchDepth--;
      this.batchLabel = null;
      this.batchEntry = null;
      this.sealed = true;
    }
  }

  /** Rename the step at the cursor (a tool that only knows what it did afterwards). */
  relabel(label: string) {
    if (this.index === 0) return;
    this.list[this.index] = { ...this.list[this.index], label };
  }

  /** Stop the step at the cursor taking merges: the next edit is a step of its own. */
  seal() {
    this.sealed = true;
  }

  /**
   * Change the state at the cursor without making a step, for changes that
   * aren't edits (opening a smart object's contents in a tab).
   */
  amend(state: S) {
    this.list[this.index] = { ...this.list[this.index], state };
  }

  /** Move the cursor to entry `i`; returns that entry. The caller shows its state. */
  moveTo(i: number): HistoryEntry<S> | null {
    if (i < 0 || i >= this.list.length) return null;
    this.index = i;
    this.sealed = true;
    return this.list[i];
  }

  indexOf(id: number): number {
    return this.list.findIndex((e) => e.id === id);
  }

  /**
   * The document a move from the cursor to `i` should show: going back,
   * where the last step undone was made; going forward, where the last step
   * redone was made.
   */
  designFor(i: number): string | null {
    if (i === this.index) return this.list[i]?.designId ?? null;
    return i < this.index ? this.list[i + 1]?.designId ?? null : this.list[i]?.designId ?? null;
  }

  /** Forget every step; `state` becomes the base. */
  reset(state: S, label = tr("common.open")) {
    this.list = [this.make(state, { key: "", label, gesture: -1, held: false, at: Date.now(), designId: null })];
    this.index = 0;
    this.sealed = true;
  }

  /** The states other than the current one, as undo and redo stacks (next to restore last). */
  stacks(): [S[], S[]] {
    return [
      this.list.slice(0, this.index).map((e) => e.state),
      this.list
        .slice(this.index + 1)
        .reverse()
        .map((e) => e.state),
    ];
  }

  /** Swap one entry's state for an equivalent one (paged out to a scratch disk, or compacted). */
  replaceState(from: S, to: S) {
    this.list = this.list.map((e) => (e.state === from ? { ...e, state: to } : e));
  }

  /**
   * Map every state, the current one too: a collaborator's change, written
   * into the whole history as if it had always been there — so undo and
   * redo move only this person's own steps and never take a collaborator's
   * work back.
   */
  mapAll(fn: (state: S) => S) {
    this.list = this.list.map((e) => {
      const state = fn(e.state);
      return state === e.state ? e : { ...e, state };
    });
  }

  /** Map every state but the current one (compaction). */
  mapInactive(fn: (state: S) => S) {
    this.list = this.list.map((e, i) => (i === this.index ? e : { ...e, state: fn(e.state) }));
  }
}

/* ---------------------------------------------------------------------
 * Labels: what the History panel calls a step whose caller didn't name it.
 * ------------------------------------------------------------------ */

const PREFIX_LABELS: [RegExp, string][] = perLocale(() => ([
  [/^(move|drag|nudge)\b/, tr("history.move")],
  [/^resize\b/, tr("history.resize")],
  [/^scale\b/, tr("common.scale")],
  [/^transform\b/, tr("common.freeTransform")],
  [/^align\b/, tr("common.align")],
  [/^distribute\b/, tr("history.distribute")],
  [/^add:/, tr("history.newLayer")],
  [/^delete:/, tr("history.deleteLayer")],
  [/^duplicate:/, tr("history.duplicateLayer")],
  [/^group:/, tr("history.groupLayers")],
  [/^ungroup:/, tr("history.ungroupLayers")],
  [/^drop:/, tr("history.reorderLayers")],
  [/^reorder:/, tr("history.reorderLayers")],
  [/^arrange:/, tr("common.arrange")],
  [/^visible:|^solo:/, tr("history.visibility")],
  [/^effects:/, tr("common.effects")],
  [/^smart-filter-toggle/, tr("history.showHideSmartFilter")],
  [/^smart-filter-delete/, tr("history.deleteSmartFilter")],
  [/^smart-filter-clear/, tr("history.clearSmartFilters")],
  [/^smart-filter-move/, tr("history.moveSmartFilter")],
  [/^smart-filter-blend/, tr("history.smartFilterBlending")],
  [/^smart-filter/, tr("history.smartFilter")],
  [/^filter-mask-toggle/, tr("history.enableDisableFilterMask")],
  [/^filter-mask-invert/, tr("history.invertFilterMask")],
  [/^filter-mask-add/, tr("history.addFilterMask")],
  [/^filter-mask-delete/, tr("history.deleteFilterMask")],
  [/^filter-mask/, tr("history.filterMask")],
  [/^smart-convert:/, tr("common.convertToSmartObject")],
  [/^smart-copy:/, tr("history.newSmartObjectViaCopy")],
  [/^smart-unpack:/, tr("common.convertToLayers")],
  [/^smart-replace:/, tr("history.replaceContents")],
  [/^rasterize-vector-mask/, tr("history.rasterizeVectorMask")],
  [/^rasterize/, tr("common.rasterize")],
  [/^replace:/, tr("history.replaceLayer")],
  [/^add-design:/, tr("history.newDocument")],
  [/^delete-design:/, tr("history.closeDocument")],
  [/^import:/, tr("common.import")],
  [/^font:/, tr("history.addFont")],
  [/^remove-font:/, tr("history.removeFont")],
  [/^guide-new/, tr("history.newGuide")],
  [/^guide-move/, tr("history.moveGuide")],
  [/^guide-delete/, tr("history.deleteGuide")],
  [/^guide-clear/, tr("history.clearGuides")],
  [/^guide-layout/, tr("history.newGuideLayout")],
  [/^guide-shape/, tr("history.newGuidesFromShape")],
  [/^guide/, tr("common.guides")],
  [/^work-from-selection/, tr("common.makeWorkPath")],
  [/^convert-anchors/, tr("history.convertAnchorPoint")],
  [/^ops:/, tr("history.pathOperation")],
  [/^delete-parts/, tr("history.deleteAnchorPoint")],
  [/^color-tag/, tr("history.layerColor")],
  [/^group-patch:[^:]*:name$/, tr("history.renameGroup")],
  [/^group-patch:[^:]*:collapsed$/, tr("history.expandCollapseGroup")],
  [/^group-patch/, tr("history.groupProperties")],
  [/^patch\+design/, tr("common.layerStyle")],
  [/^selection:/, tr("common.selection")],
  [/^patch-many/, tr("history.layerProperties")],
]));

/** Patched fields → label, for plain `patch:id:fields` keys. Checked in order. */
const FIELD_LABELS: [RegExp, string][] = perLocale(() => ([
  [/^name$/, tr("history.renameLayer")],
  [/^visible$/, tr("history.visibility")],
  [/^opacity$/, tr("common.opacity")],
  [/^(fillOpacity)$/, tr("history.fillOpacity")],
  [/^layerStyle$/, tr("common.layerStyle")],
  [/^mask$/, tr("history.layerMask")],
  [/^vectorMask$/, tr("history.vectorMask")],
  [/^(src|generative)(,|$)/, tr("history.editPixels")],
  [/\bcrop\b/, tr("common.crop")],
  [/\bclip\b/, tr("history.clippingMask")],
  [/\badjustment\b/, tr("history.adjustment")],
  [/\bfilters\b/, tr("history.smartFilters")],
  [/^(x,y|y,x)$|^(rotation)$/, tr("common.transform")],
  [/\b(text|content|fontFamily|fontSize|fontWeight|align)\b/, tr("history.editText")],
  [/\b(fill|color|stroke|border)\b/, tr("common.fill")],
  [/\blocked\b|\block[A-Z]/, tr("history.lock")],
]));

const DESIGN_FIELDS: [RegExp, string][] = perLocale(() => ([
  [/\b(width|height)\b/, tr("history.canvasSize")],
  [/\bcolorMode\b/, tr("common.mode")],
  [/\bbackground\b/, tr("common.background")],
  [/\bname\b/, tr("history.renameDocument")],
  [/\bunit\b/, tr("history.units")],
]));

/** Path edits: `path:<what>:…`, from the pen tools and the Paths panel. */
const PATH_LABELS: [RegExp, string][] = perLocale(() => ([
  [/^new:/, tr("history.newPath")],
  [/^dup:/, tr("history.duplicatePath")],
  [/^delete:/, tr("history.deleteAnchorPoint")],
  [/^rename:/, tr("history.renamePath")],
  [/^save:/, tr("history.savePath")],
  [/^vmask-delete:/, tr("history.deleteVectorMask")],
  [/^vmask-toggle:/, tr("history.enableDisableVectorMask")],
  [/^vmask:/, tr("history.addVectorMask")],
  [/^(pen|curve):/, tr("history.pen")],
  [/^freeform:/, tr("history.freeformPen")],
  [/^trace:/, tr("history.contentAwareTracing")],
  [/^handle:/, tr("history.dragDirectionPoint")],
  [/^convert(-anchors)?:/, tr("history.convertPoint")],
  [/^(move|components|nudge)/, tr("history.movePath")],
  [/^bend:/, tr("history.bendSegment")],
  [/^(pop|delete-anchors|delete-parts):/, tr("history.deleteAnchorPoint")],
  [/^ops:/, tr("history.pathOperation")],
  [/^arrange:/, tr("history.arrangePath")],
  [/^work-from-selection:/, tr("common.makeWorkPath")],
  [/^to-shape:/, tr("history.makeShapeLayer")],
]));

/** A readable label for a history key. */
export const labelForKey = (key: string): string => {
  if (key.startsWith("path:")) {
    const inner = key.slice(5);
    for (const [re, label] of PATH_LABELS) if (re.test(inner)) return label;
    return tr("history.editPath");
  }
  const patch = /^patch(?:-many)?:[^:]*:(.*)$/.exec(key);
  if (patch) {
    const fields = patch[1];
    for (const [re, label] of FIELD_LABELS) if (re.test(fields)) return label;
    return tr("history.layerProperties");
  }
  const design = /^design:(.*)$/.exec(key);
  if (design) {
    for (const [re, label] of DESIGN_FIELDS) if (re.test(design[1])) return label;
    return tr("history.documentProperties");
  }
  for (const [re, label] of PREFIX_LABELS) if (re.test(key)) return label;
  // A caller's own key: its first word, capitalised ("liquify:123" → "Liquify").
  const word = /^[a-z][a-z-]*/i.exec(key)?.[0];
  return word ? word.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : tr("common.edit");
};
