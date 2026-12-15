/**
 * Filter ▸ Vanishing Point: its settings — the tools, their options, the
 * limits — and the small things the editor needs at startup (a default, a
 * label). vpGeometry.ts works the planes out; vanishingPointRender.ts
 * replays the edits on them.
 */
import type { VanishingPointSettings, VpChildPlane, VpHeal, VpOp, VpPlane, VpRootPlane, VpTool } from "../../types";
import { perLocale, tr } from "../../i18n";

export const VP_LIMITS = {
  planes: 24,
  ops: 400,
  images: 12,
  measures: 40,
  /** Points along one stroke (x, y pairs: twice as many numbers). */
  strokePoints: 4000,
  gridSize: { min: 1, max: 1000 },
  angle: { min: 1, max: 359 },
  diameter: { min: 1, max: 500 },
  hardness: { min: 0, max: 100 },
  opacity: { min: 0, max: 100 },
  feather: { min: 0, max: 50 },
  scale: { min: 0.01, max: 100 },
  /** The longer side of a pasted picture, in pixels: bigger ones are shrunk on the way in. */
  imageMax: 1600,
} as const;

export interface VpToolDef {
  tool: VpTool;
  label: string;
  key: string;
  description: string;
}

export const VP_TOOLS: VpToolDef[] = [
  { tool: "editPlane", get label() { return tr("filters.vanishingPoint.editPlaneTool"); }, key: "V", get description() { return tr("filters.vanishingPoint.selectAPlaneDragCornerTo"); } },
  { tool: "createPlane", get label() { return tr("filters.vanishingPoint.createPlaneTool"); }, key: "C", get description() { return tr("filters.vanishingPoint.clickTheFourCornersOfA"); } },
  { tool: "marquee", get label() { return tr("filters.vanishingPoint.marqueeTool"); }, key: "M", get description() { return tr("filters.vanishingPoint.dragASelectionOnPlaneAlt"); } },
  { tool: "stamp", get label() { return tr("filters.vanishingPoint.stampTool"); }, key: "S", get description() { return tr("filters.vanishingPoint.altClickAPlaneToSet"); } },
  { tool: "brush", get label() { return tr("common.brushTool"); }, key: "B", get description() { return tr("filters.vanishingPoint.paintAColourOnPlaneIn"); } },
  { tool: "transform", get label() { return tr("filters.vanishingPoint.transformTool"); }, key: "T", get description() { return tr("filters.vanishingPoint.moveScaleAndTurnAFloating"); } },
  { tool: "eyedropper", get label() { return tr("filters.vanishingPoint.eyedropperTool"); }, key: "I", get description() { return tr("filters.vanishingPoint.clickThePictureToTakeA"); } },
  { tool: "measure", get label() { return tr("filters.vanishingPoint.measureTool"); }, key: "R", get description() { return tr("filters.vanishingPoint.dragOnAPlaneToMeasure"); } },
  { tool: "hand", get label() { return tr("filters.vanishingPoint.handTool"); }, key: "H", get description() { return tr("filters.vanishingPoint.dragToMoveAroundThePicture"); } },
  { tool: "zoom", get label() { return tr("filters.vanishingPoint.zoomTool"); }, key: "Z", get description() { return tr("filters.vanishingPoint.clickToZoomInAltClick"); } },
];

export const vpToolDef = (tool: VpTool) => VP_TOOLS.find((t) => t.tool === tool) ?? VP_TOOLS[0];

export const VP_HEAL: { value: VpHeal; label: string }[] = [
  { value: "off", get label() { return tr("common.off"); } },
  { value: "luminance", get label() { return tr("filters.vanishingPoint.luminance"); } },
  { value: "on", get label() { return tr("filters.vanishingPoint.on"); } },
];

export const isRootPlane = (p: VpPlane): p is VpRootPlane => "quad" in p;
export const isChildPlane = (p: VpPlane): p is VpChildPlane => "parent" in p;

let counter = 0;
export const vpId = (prefix = "vp") => {
  counter = (counter + 1) % 0x7fffffff;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}`;
};

export const defaultVanishingPoint = (): VanishingPointSettings => ({
  kind: "vanishingPoint",
  refWidth: 0,
  refHeight: 0,
  planes: [],
  ops: [],
  images: [],
  measures: [],
  gridSize: 64,
  measureScale: 1,
  renderGrids: false,
  renderMeasurements: false,
});

/** Does it change the picture at all? */
export const vanishingPointActive = (s: VanishingPointSettings) =>
  s.ops.length > 0 || (s.planes.length > 0 && (s.renderGrids || (s.renderMeasurements && s.measures.length > 0)));

const OP_NAMES: Record<VpOp["type"], [string, string]> = perLocale(() => ({
  stamp: [tr("filters.vanishingPoint.stampStroke"), tr("filters.vanishingPoint.stampStrokes")],
  brush: [tr("filters.vanishingPoint.brushStroke"), tr("filters.vanishingPoint.brushStrokes")],
  float: [tr("filters.vanishingPoint.movedSelection"), tr("filters.vanishingPoint.movedSelections")],
  paste: [tr("filters.vanishingPoint.pastedPicture"), tr("filters.vanishingPoint.pastedPictures")],
}));

/** "2 planes · 3 stamp strokes · 1 pasted picture" */
export const vanishingPointLabel = (s: VanishingPointSettings): string => {
  if (!s.planes.length && !s.ops.length) return tr("filters.vanishingPoint.noPlanes");
  const parts = [tr("filters.vanishingPoint.countPlanePlanes", { count: s.planes.length })];
  for (const type of ["stamp", "brush", "float", "paste"] as const) {
    const n = s.ops.filter((o) => o.type === type).length;
    if (n) parts.push(`${n} ${OP_NAMES[type][n === 1 ? 0 : 1]}`);
  }
  if (s.renderGrids) parts.push("grids");
  if (s.renderMeasurements && s.measures.length) parts.push("measurements");
  return parts.join(" · ");
};

/** The planes that hang off `id`, however far down. */
export const planeDescendants = (planes: VpPlane[], id: string): string[] => {
  const out: string[] = [];
  const walk = (parent: string) => {
    for (const p of planes) {
      if (isChildPlane(p) && p.parent === parent && !out.includes(p.id)) {
        out.push(p.id);
        walk(p.id);
      }
    }
  };
  walk(id);
  return out;
};

/** The root plane a plane's surface belongs to. */
export const planeRoot = (planes: VpPlane[], id: string): string | null => {
  let cur = planes.find((p) => p.id === id);
  for (let guard = 0; cur && guard < 64; guard += 1) {
    if (isRootPlane(cur)) return cur.id;
    const parent: string = cur.parent;
    cur = planes.find((p) => p.id === parent);
  }
  return null;
};

/** Delete a plane, the planes torn off it and — for a root — every edit made on its surface. */
export const removePlane = (s: VanishingPointSettings, id: string): VanishingPointSettings => {
  const plane = s.planes.find((p) => p.id === id);
  if (!plane) return s;
  const gone = new Set([id, ...planeDescendants(s.planes, id)]);
  const planes = s.planes.filter((p) => !gone.has(p.id));
  if (!isRootPlane(plane)) return { ...s, planes };
  const ops = s.ops.filter((o) => o.group !== id && !((o.type === "stamp" || o.type === "float") && o.srcGroup === id));
  const used = new Set(ops.flatMap((o) => (o.type === "paste" ? [o.image] : [])));
  return { ...s, planes, ops, images: s.images.filter((i) => used.has(i.id)), measures: s.measures.filter((m) => m.group !== id) };
};

/** How many edits live on a root plane's surface (what deleting it would take with it). */
export const editsOnPlane = (s: VanishingPointSettings, id: string) =>
  s.ops.filter((o) => o.group === id || ((o.type === "stamp" || o.type === "float") && o.srcGroup === id)).length;
