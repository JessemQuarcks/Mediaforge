/**
 * Modes: the editor arranged for one kind of work at a time.
 *
 * - **Pixel** — painting and compositing: selections, brushes, fills, the
 *   Select and Filter menus.
 * - **Vector** — laying out a label: type, serial numbers, barcodes, shapes,
 *   the Pen and path tools, measurements.
 * - **Retouch** — correcting photographs: selections, healing, cloning,
 *   dodging and burning, adjustments.
 * - **All tools** — everything at once, as the editor was before modes:
 *   for work that crosses them (tracing a picture into shapes, say).
 *
 * A mode decides which tools the tool strip shows, which menu entries are
 * offered, which kinds of layer the Layers panel makes, and — remembered per
 * mode — where the panels are. It never hides anything for good: a tool of
 * another mode can still be picked by its key (the strip shows it as
 * borrowed), and every panel is in the Window menu.
 */
import type { MenuEntry } from "../components/Menu";
import type { PanelLayout } from "./workspace";
import type { ToolId } from "./tools";
import { familyOf } from "./tools";
import { tr } from "../i18n";

export type EditMode = "pixel" | "vector" | "retouch" | "motion" | "all";

/** The modes for still work: each has its tools on the tool strip. */
export const MAIN_MODES: Exclude<EditMode, "all" | "motion">[] = ["pixel", "vector", "retouch"];
/** The modes the switcher shows as its main choices, in order. Motion is an interface of its own (see components/motion). */
export const SWITCHER_MODES: Exclude<EditMode, "all">[] = [...MAIN_MODES, "motion"];
export const EDIT_MODES: EditMode[] = [...SWITCHER_MODES, "all"];

/** The mode a fresh workspace starts in: a label is laid out first. */
export const DEFAULT_MODE: EditMode = "vector";

export const MODE_LABELS: Record<EditMode, string> = {
  get pixel() { return tr("modes.pixel"); },
  get vector() { return tr("modes.vector"); },
  get retouch() { return tr("modes.retouch"); },
  get motion() { return tr("modes.motion"); },
  get all() { return tr("modes.allTools"); },
};

export const MODE_HINTS: Record<EditMode, string> = {
  get pixel() { return tr("modes.pixelHint"); },
  get vector() { return tr("modes.vectorHint"); },
  get retouch() { return tr("modes.retouchHint"); },
  get motion() { return tr("modes.motionHint"); },
  get all() { return tr("modes.allToolsHint"); },
};

/* -------------------------------------------------------------------------
 * The tool strip
 * ---------------------------------------------------------------------- */

/**
 * Each mode's tool strip: groups separated by a rule, top to bottom. A tool
 * that heads a family stands for the whole family's slot. "vector" is the
 * vector section: the shape tools, the Pen tools and the path selection tools.
 */
export type ToolGroup = ToolId[] | "vector";

export const MODE_TOOLBAR: Record<EditMode, ToolGroup[]> = {
  pixel: [
    ["move", "hand", "zoom"],
    ["marquee-rect", "lasso", "object-select"],
    ["brush", "eraser", "gradient"],
    ["crop", "comment"],
  ],
  vector: [
    ["move", "hand", "zoom"],
    ["text", "number", "barcode"],
    "vector",
    ["crop", "measure", "comment"],
  ],
  retouch: [
    ["move", "hand", "zoom"],
    ["marquee-rect", "lasso", "object-select"],
    ["spot-heal", "clone-stamp", "dodge"],
    ["brush", "eraser"],
    ["crop", "comment"],
  ],
  // Motion has no tool strip: these are the tools its preview offers.
  motion: [["move", "hand", "zoom"]],
  all: [
    ["move", "hand", "zoom"],
    ["marquee-rect", "lasso", "object-select"],
    ["text", "number", "barcode"],
    "vector",
    ["brush", "eraser", "clone-stamp", "spot-heal", "dodge", "gradient"],
    ["crop", "measure", "comment"],
  ],
};

/** The family slots that sit in the vector section, after the shape tools. */
export const VECTOR_FAMILIES: ToolId[] = ["pen", "path-select"];

const toolsCache = new Map<EditMode, Set<ToolId>>();
/** Every tool a mode's strip offers: each slot's whole family, and the vector section. */
export const modeTools = (mode: EditMode): Set<ToolId> => {
  let set = toolsCache.get(mode);
  if (!set) {
    set = new Set<ToolId>();
    const add = (t: ToolId) => {
      const family = familyOf(t);
      for (const id of family ? family.tools : [t]) set?.add(id);
    };
    for (const group of MODE_TOOLBAR[mode]) {
      if (group === "vector") {
        set.add("shape");
        VECTOR_FAMILIES.forEach(add);
      } else group.forEach(add);
    }
    toolsCache.set(mode, set);
  }
  return set;
};

/** An extension's tool has no mode of its own: it is at home wherever there is a tool strip. */
export const toolInMode = (tool: ToolId, mode: EditMode) => (tool === "extension" ? mode !== "motion" : modeTools(mode).has(tool));

/** The main mode a tool belongs to (for "switch to … mode"): the first that offers it. */
export const homeMode = (tool: ToolId): Exclude<EditMode, "all"> => MAIN_MODES.find((m) => toolInMode(tool, m)) ?? "pixel";

/* -------------------------------------------------------------------------
 * Menus
 * ---------------------------------------------------------------------- */

/** Shorthands for the modes a menu entry belongs to. */
export const PAINTING: EditMode[] = ["pixel", "retouch"];
export const PIXEL_ONLY: EditMode[] = ["pixel"];
export const LAYOUT: EditMode[] = ["vector"];
/** What a composition is put together from: Vector's layers, and Motion's. */
export const COMPOSING: EditMode[] = ["vector", "motion"];
/** Still work only: what makes no sense on a layer whose place changes over time. */
export const STILL: EditMode[] = ["pixel", "vector", "retouch"];
export const MOTION_ONLY: EditMode[] = ["motion"];
/** Image Trace turns pixels into vectors: both ends offer it. */
export const TRACING: EditMode[] = ["pixel", "vector"];

/** An entry is offered in a mode when it names no modes, or names that one. All tools offers everything. */
const offered = (modes: EditMode[] | undefined, mode: EditMode) => mode === "all" || !modes || modes.includes(mode);

/**
 * A menu's entries as a mode offers them: entries of other modes taken out,
 * submenus left empty taken out with them, and the separators and headings
 * that no longer separate anything tidied away.
 */
export const forMode = (entries: MenuEntry[], mode: EditMode): MenuEntry[] => {
  if (mode === "all") return entries;
  const kept: MenuEntry[] = [];
  for (const e of entries) {
    if (e.kind === "separator" || e.kind === "heading") {
      kept.push(e);
      continue;
    }
    if (!offered(e.modes, mode)) continue;
    if (e.kind === "submenu") {
      const items = forMode(e.items, mode);
      if (!items.some((i) => i.kind !== "separator" && i.kind !== "heading")) continue;
      kept.push(items === e.items ? e : { ...e, items });
      continue;
    }
    kept.push(e);
  }
  // A heading with nothing under it, and separators at either end or side by side, go.
  const out: MenuEntry[] = [];
  kept.forEach((e, i) => {
    if (e.kind === "heading") {
      const next = kept[i + 1];
      if (!next || next.kind === "separator" || next.kind === "heading") return;
    }
    if (e.kind === "separator" && (out.length === 0 || out[out.length - 1].kind === "separator")) return;
    out.push(e);
  });
  while (out.length && out[out.length - 1].kind === "separator") out.pop();
  return out;
};

/** Whether a top-level menu (or anything with `modes`) is offered in a mode. */
export const inMode = (modes: EditMode[] | undefined, mode: EditMode) => offered(modes, mode);

/**
 * Whether a keyboard shortcut works in Motion mode: files, undo, layers,
 * the view and the modes do; everything about pixels, paths, selections and
 * the other modes' tools waits for its own mode.
 */
export const motionShortcut = (id: string): boolean =>
  /^(file|help|mode)\./.test(id) ||
  /^view\.(zoomIn|zoomOut|fit|actualSize|grid|rulers|guides|lockGuides|snapGuides|smartGuides|focus|compare|compareFlip)$/.test(id) ||
  /^edit\.(undo|redo|duplicate|delete|selectAllLayers)$/.test(id) ||
  /^layer\.(group|ungroup|forward|backward|front|back)$/.test(id) ||
  /^tool\.(move|hand|zoom)$/.test(id);

/* -------------------------------------------------------------------------
 * Panels
 * ---------------------------------------------------------------------- */

/** What a mode remembers: where its panels were, and the workspace it was in. */
export interface ModeLayout {
  layout: PanelLayout;
  workspace: string;
}

/** The workspace each mode starts in the first time it is chosen (see lib/workspaces). */
export const MODE_WORKSPACE: Record<EditMode, string> = {
  pixel: "painting",
  vector: "vectorLayout",
  retouch: "retouching",
  // Motion lays itself out; the panels wait as they were.
  motion: "essentials",
  all: "essentials",
};
