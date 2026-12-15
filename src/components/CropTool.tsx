/**
 * The Crop tool on the canvas: the crop box and its handles, dragging out a
 * new box, sliding it, the rule-of-thirds overlay while it moves, and the
 * Straighten line. The geometry is lib/crop/canvasCrop.ts; this is the
 * pointer work and what is drawn over the label.
 */
import { useRef, useState } from "react";
import type { LabelDesign, Unit } from "../types";
import type { Rect } from "../lib/imageEdit";
import type { Pt } from "../lib/transform";
import type { CanvasCropDraft } from "../lib/crop/canvasCrop";
import { MIN_CROP_MM, boxFromDrag, boxInStage, limitBox, resizeCropBox, roundRect, straightenAngle } from "../lib/crop/canvasCrop";
import { snapShift, snapValue } from "../lib/guides";
import { fromMm, round } from "../lib/units";
import { track } from "../lib/track";
import { tr } from "../i18n";
import { numberText } from "../i18n/format";

/** What the canvas needs to run a canvas crop. */
export interface CanvasCrop {
  /** Everything there is to crop, in label mm: the label plus what hangs over its edges. */
  stage: Rect;
  /** The design drawn over the whole stage (see `stageDesign`). */
  stageDesign: LabelDesign;
  draft: CanvasCropDraft;
  /** Locked width : height, or null. */
  ratio: number | null;
  /** The next drag draws a Straighten line. */
  straighten: boolean;
  /** The draft differs from the label as it is: there is something to apply. */
  changed: boolean;
  onChange: (draft: CanvasCropDraft) => void;
  /** A Straighten line was drawn: turn the content this much further (degrees, clockwise). */
  onStraighten: (delta: number) => void;
  onApply: () => void;
}

type Handle = { key: string; hx: -1 | 0 | 1; hy: -1 | 0 | 1; cursor: string };

const HANDLES: Handle[] = [
  { key: "nw", hx: -1, hy: -1, cursor: "nwse-resize" },
  { key: "n", hx: 0, hy: -1, cursor: "ns-resize" },
  { key: "ne", hx: 1, hy: -1, cursor: "nesw-resize" },
  { key: "e", hx: 1, hy: 0, cursor: "ew-resize" },
  { key: "se", hx: 1, hy: 1, cursor: "nwse-resize" },
  { key: "s", hx: 0, hy: 1, cursor: "ns-resize" },
  { key: "sw", hx: -1, hy: 1, cursor: "nesw-resize" },
  { key: "w", hx: -1, hy: 0, cursor: "ew-resize" },
];

const DRAG_THRESHOLD_PX = 3;
const DOUBLE_CLICK_MS = 400;

/** Lines the crop's edges snap to, and how close counts (mm). */
export interface CropSnap {
  xs: number[];
  ys: number[];
  tol: number;
  /** Snap to the grid as well. */
  grid: (value: number) => number;
}

interface Deps {
  crop: CanvasCrop | null | undefined;
  unit: Unit;
  pointToMm: (clientX: number, clientY: number) => Pt;
  /** The guides and edges to snap to right now. */
  snapLines: () => CropSnap;
}

const inside = (r: Rect, p: Pt) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height;

export const useCanvasCrop = ({ crop, unit, pointToMm, snapLines }: Deps) => {
  /** A box drag is under way: the thirds show. */
  const [dragging, setDragging] = useState(false);
  const [line, setLine] = useState<{ a: Pt; b: Pt } | null>(null);
  const lastPress = useRef<{ at: number; x: number; y: number } | null>(null);
  const latest = useRef(crop);
  latest.current = crop;

  const validFor = (c: CanvasCrop) => (r: Rect) =>
    r.width >= MIN_CROP_MM - 1e-6 && r.height >= MIN_CROP_MM - 1e-6 && boxInStage(r, c.stage, c.draft.angle, c.draft.pivot, 1e-6);

  const commit = (c: CanvasCrop, box: Rect) => c.onChange({ ...c.draft, box: roundRect(box) });

  const snapPoint = (p: Pt): Pt => {
    const s = snapLines();
    return { x: snapValue(s.grid(p.x), s.xs, s.tol), y: snapValue(s.grid(p.y), s.ys, s.tol) };
  };

  /** Drag a handle. */
  const startResize = (event: React.PointerEvent, handle: Handle) => {
    const c = latest.current;
    if (!c || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const origin = c.draft.box;
    const start = pointToMm(event.clientX, event.clientY);
    const valid = validFor(c);
    setDragging(true);
    track(
      (e) => {
        const p = pointToMm(e.clientX, e.clientY);
        let dx = p.x - start.x;
        let dy = p.y - start.y;
        // The edges being moved snap to the grid, guides and the label's own edges.
        if (handle.hx) {
          const edge = handle.hx === -1 ? origin.x : origin.x + origin.width;
          dx = snapPoint({ x: edge + dx, y: 0 }).x - edge;
        }
        if (handle.hy) {
          const edge = handle.hy === -1 ? origin.y : origin.y + origin.height;
          dy = snapPoint({ x: 0, y: edge + dy }).y - edge;
        }
        const next = resizeCropBox(origin, handle.hx, handle.hy, dx, dy, { ratio: c.ratio, fromCenter: e.altKey });
        commit(c, limitBox(origin, next, valid));
      },
      () => setDragging(false)
    );
  };

  /** Drag inside the box: slide it over the picture. */
  const startMove = (event: React.PointerEvent, c: CanvasCrop) => {
    const origin = c.draft.box;
    const start = pointToMm(event.clientX, event.clientY);
    const startClient = { x: event.clientX, y: event.clientY };
    const valid = validFor(c);
    let moved = false;
    track(
      (e) => {
        if (!moved && Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y) < DRAG_THRESHOLD_PX) return;
        if (!moved) setDragging(true);
        moved = true;
        const p = pointToMm(e.clientX, e.clientY);
        let dx = p.x - start.x;
        let dy = p.y - start.y;
        if (e.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const s = snapLines();
        const x = origin.x + dx;
        const y = origin.y + dy;
        const gx = dx === 0 ? null : snapShift([x, x + origin.width / 2, x + origin.width], s.xs, s.tol);
        const gy = dy === 0 ? null : snapShift([y, y + origin.height / 2, y + origin.height], s.ys, s.tol);
        const next = { ...origin, x: gx === null ? s.grid(x) : x + gx, y: gy === null ? s.grid(y) : y + gy };
        // Each axis on its own first, so the box slides along an edge it has reached.
        const alongX = limitBox(origin, { ...origin, x: next.x }, valid);
        commit(c, limitBox(alongX, { ...alongX, y: next.y }, valid));
      },
      () => setDragging(false)
    );
  };

  /** Drag out a new box. */
  const startDraw = (event: React.PointerEvent, c: CanvasCrop) => {
    const a = snapPoint(pointToMm(event.clientX, event.clientY));
    const startClient = { x: event.clientX, y: event.clientY };
    const valid = validFor(c);
    const seed: Rect = { x: a.x - MIN_CROP_MM / 2, y: a.y - MIN_CROP_MM / 2, width: MIN_CROP_MM, height: MIN_CROP_MM };
    // Starting off the picture: there is nothing to crop from there.
    const from = valid(seed) ? seed : null;
    let moved = false;
    track(
      (e) => {
        if (!from) return;
        if (!moved && Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y) < DRAG_THRESHOLD_PX) return;
        if (!moved) setDragging(true);
        moved = true;
        const b = snapPoint(pointToMm(e.clientX, e.clientY));
        const next = boxFromDrag(a, b, c.ratio);
        if (next.width < MIN_CROP_MM || next.height < MIN_CROP_MM) return;
        commit(c, limitBox(from, next, valid));
      },
      () => setDragging(false)
    );
  };

  /** Draw a line along something that should be level (or upright). */
  const startLine = (event: React.PointerEvent, c: CanvasCrop) => {
    const a = pointToMm(event.clientX, event.clientY);
    const startClient = { x: event.clientX, y: event.clientY };
    let b = a;
    let far = false;
    setLine({ a, b });
    track(
      (e) => {
        b = pointToMm(e.clientX, e.clientY);
        far = Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y) >= 8;
        setLine({ a, b });
      },
      () => {
        setLine(null);
        // A click (or a twitch) is not a line.
        if (far) c.onStraighten(straightenAngle(a, b));
      }
    );
  };

  /** A press anywhere on the canvas with the Crop tool. */
  const onPointerDown = (event: React.PointerEvent) => {
    const c = latest.current;
    if (!c || event.button !== 0) return;
    event.preventDefault();
    if (c.straighten || event.ctrlKey || event.metaKey) {
      startLine(event, c);
      return;
    }
    const p = pointToMm(event.clientX, event.clientY);
    const within = inside(c.draft.box, p);
    // Double-click inside the box applies it, as Enter does.
    const now = Date.now();
    const last = lastPress.current;
    lastPress.current = { at: now, x: event.clientX, y: event.clientY };
    if (within && c.changed && last && now - last.at < DOUBLE_CLICK_MS && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 5) {
      lastPress.current = null;
      c.onApply();
      return;
    }
    // A box already drawn slides when dragged from inside; anywhere else (or
    // on the untouched canvas) a drag draws a new one.
    if (within && c.changed) startMove(event, c);
    else startDraw(event, c);
  };

  const overlay = (px: (mm: number) => number) => {
    const c = crop;
    if (!c) return null;
    const { box, angle } = c.draft;
    const size = `${numberText(round(fromMm(box.width, unit), 2))} × ${numberText(round(fromMm(box.height, unit), 2))} ${unit}`;
    const lineAngle = line ? straightenAngle(line.a, line.b) : 0;
    return (
      <>
        <div
          role="group"
          aria-label={tr("cropTool.cropCanvas")}
          data-crop-box={`${box.x},${box.y},${box.width},${box.height}`}
          className="canvas-crop-box pointer-events-none absolute"
          style={{ left: px(box.x), top: px(box.y), width: px(box.width), height: px(box.height) }}
        >
          {dragging && <div data-testid="crop-thirds" aria-hidden="true" className="crop-thirds pointer-events-none absolute inset-0 overflow-hidden" />}
          {HANDLES.map((handle) => (
            <div
              key={handle.key}
              role="button"
              tabIndex={-1}
              aria-label={tr("cropTool.cropHandleKey", { key: handle.key })}
              onPointerDown={(e) => startResize(e, handle)}
              className="crop-handle pointer-events-auto absolute"
              style={{
                left: handle.hx === -1 ? 0 : handle.hx === 1 ? "100%" : "50%",
                top: handle.hy === -1 ? 0 : handle.hy === 1 ? "100%" : "50%",
                cursor: handle.cursor,
              }}
            />
          ))}
          <span data-testid="crop-size" className="canvas-crop-size pointer-events-none absolute left-0 top-full mt-1.5 whitespace-nowrap">
            {size}
            {Math.abs(angle) > 1e-4 ? ` · ${numberText(round(angle, 2))}°` : ""}
          </span>
        </div>
        {line && (
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%">
            <line x1={px(line.a.x)} y1={px(line.a.y)} x2={px(line.b.x)} y2={px(line.b.y)} stroke="#000" strokeOpacity={0.6} strokeWidth={3} />
            <line x1={px(line.a.x)} y1={px(line.a.y)} x2={px(line.b.x)} y2={px(line.b.y)} stroke="#fff" strokeWidth={1.25} />
            <text x={px(line.b.x) + 10} y={px(line.b.y) - 8} className="canvas-crop-angle">
              {numberText(round(lineAngle, 1))}°
            </text>
          </svg>
        )}
      </>
    );
  };

  const cursor = !crop ? undefined : "crosshair";

  return { onPointerDown, overlay, cursor, dragging };
};

/**
 * The design as the Crop tool shows it: laid over the whole stage, so layers
 * hidden past the label's edges can be seen and cropped back in. Its origin
 * is the stage's corner; the label's border belongs to the label's edge, not
 * the stage's, and is left off.
 */
export const stageDesign = (design: LabelDesign, stage: Rect): LabelDesign => ({
  ...design,
  width: stage.width,
  height: stage.height,
  border: { ...design.border, style: "none", width: 0, radius: 0 },
  elements:
    stage.x === 0 && stage.y === 0
      ? design.elements
      : design.elements.map((el) => ({ ...el, x: el.x - stage.x, y: el.y - stage.y })),
});
