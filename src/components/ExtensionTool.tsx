/**
 * An extension's tool on the canvas.
 *
 * A stroke works on a copy of the selected pixel layer's pixels (see
 * lib/extensions/surface): the extension reads and writes rectangles of it
 * as the pointer moves, the canvas shows the copy as it changes, and when
 * the pointer lifts and the extension has finished the copy becomes the
 * layer — one undo step. If the extension fails, runs out of time or is
 * switched off mid-stroke, the copy is thrown away and the layer is as it
 * was. It stays inside the pixel selection when there is one.
 */
import { useCallback, useRef } from "react";
import type { RefObject } from "react";
import type { OptionValues, ToolCursor } from "../lib/extensions/api";
import { StrokeSurface } from "../lib/extensions/surface";
import { beginStroke } from "../lib/extensions/stroke";
import type { ToolId } from "../lib/tools";
import { decodePixels } from "../lib/jobs/render";
import { decodeRaster } from "../lib/raster";
import { context2d, encodeRgbaPng } from "../lib/selection/pixels";
import { track } from "../lib/track";
import { PX_PER_MM } from "../lib/units";
import type { PaintCommit, PaintSession, PaintTarget } from "./Canvas";
import { tr } from "../i18n";

/** What the App gives the canvas about the extension tool that is picked. */
export interface CanvasExtensionTool {
  extension: string;
  tool: string;
  name: string;
  cursor: ToolCursor;
  values: OptionValues;
  /** The foreground colour, `#rrggbb`. */
  color: string;
  /** The pixel selection in the target's pixels (0–255), or null when nothing is selected. */
  clip?: (target: PaintTarget) => Uint8ClampedArray | null;
  notify: (tone: "info" | "error", message: string) => void;
}

interface Deps {
  tool: ToolId;
  active?: CanvasExtensionTool | null;
  pointToMm: (clientX: number, clientY: number) => { x: number; y: number };
  paintCanvasRef: RefObject<HTMLCanvasElement>;
  onBeginPaint: (erase: boolean) => PaintTarget | null;
  onCommitPaint: (target: PaintTarget, src: string, label?: string) => PaintCommit;
  setPaint: (session: PaintSession | null) => void;
}

export const useExtensionTool = ({ tool, active, pointToMm, paintCanvasRef, onBeginPaint, onCommitPaint, setPaint }: Deps) => {
  /** One stroke at a time: a second press while the last is still being finished is ignored. */
  const busy = useRef(false);

  const onPointerDown = useCallback(
    (event: React.PointerEvent): boolean => {
      if (tool !== "extension") return false;
      if (event.button !== 0) return true;
      if (!active) return true;
      if (busy.current) return true;
      const target = onBeginPaint(false);
      if (!target) return true;
      if (target.kind !== "layer") {
        active.notify("info", tr("extensionTool.nameWorksOnPixelLayers", { name: active.name }));
        return true;
      }
      event.preventDefault();
      busy.current = true;
      const el = target.element;
      const rect = { x: el.x, y: el.y, width: el.width, height: el.height };
      const { pxWidth, pxHeight } = el;
      const toPx = (e: { clientX: number; clientY: number; pressure?: number; pointerType?: string }) => {
        const p = pointToMm(e.clientX, e.clientY);
        return { x: ((p.x - rect.x) * pxWidth) / rect.width, y: ((p.y - rect.y) * pxHeight) / rect.height, pressure: e.pointerType === "pen" && e.pressure ? e.pressure : 1 };
      };
      const first = toPx(event);
      // Points that arrive while the layer's pixels are still being read wait here.
      const early: ReturnType<typeof toPx>[] = [];
      let lifted = false;
      let stroke: ReturnType<typeof beginStroke> | null = null;
      let surface: StrokeSurface | null = null;
      let frame = 0;

      const draw = () => {
        frame = 0;
        const canvas = paintCanvasRef.current;
        const dirty = surface?.takeDirty();
        if (!canvas || !surface || !dirty) return;
        const ctx = context2d(canvas);
        if (!ctx) return;
        const image = ctx.createImageData(dirty.width, dirty.height);
        image.data.set(surface.read(dirty).data);
        ctx.putImageData(image, dirty.x, dirty.y);
      };
      const schedule = () => {
        if (!frame && typeof requestAnimationFrame === "function") frame = requestAnimationFrame(draw);
      };

      const finish = async () => {
        const s = stroke;
        const done = surface;
        if (!s || !done) return;
        try {
          await s.end();
          if (!done.changed) return setPaint(null);
          draw();
          const src = encodeRgbaPng({ width: pxWidth, height: pxHeight, data: done.data });
          const written = onCommitPaint(target, src, active.name);
          // The live canvas stays up until the new pixels have decoded, so the layer never flickers back.
          await Promise.resolve(written)
            .then((final) => decodeRaster(final || src))
            .catch(() => null);
          setPaint(null);
        } catch (error) {
          // The copy goes; the layer is as it was.
          setPaint(null);
          active.notify("error", tr("extensionTool.nameStoppedTheLayerIsAs", { name: active.name, message: error instanceof Error ? error.message : String(error) }));
        } finally {
          if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
          busy.current = false;
        }
      };

      track(
        (e) => {
          const point = toPx(e);
          if (stroke) stroke.move(point);
          else early.push(point);
        },
        () => {
          lifted = true;
          void finish();
        }
      );

      void (async () => {
        setPaint({ id: el.id, rect, pxWidth, pxHeight, mask: false });
        const pixels = el.src ? await decodePixels(el.src, pxWidth, pxHeight).catch(() => null) : null;
        if (el.src && !pixels) {
          busy.current = false;
          setPaint(null);
          active.notify("error", tr("extensionTool.couldntReadTheLayersPixels"));
          return;
        }
        surface = new StrokeSurface(pxWidth, pxHeight, pixels?.data ?? null, active.clip?.(target) ?? null);
        // The live canvas starts as the layer is.
        const canvas = paintCanvasRef.current;
        const ctx = canvas ? context2d(canvas) : null;
        if (ctx) {
          const image = ctx.createImageData(pxWidth, pxHeight);
          image.data.set(surface.data);
          ctx.putImageData(image, 0, 0);
        }
        stroke = beginStroke({
          extension: active.extension,
          tool: active.tool,
          values: active.values,
          surface,
          scale: rect.width > 0 ? pxWidth / (rect.width * PX_PER_MM) : 1,
          color: active.color,
          point: first,
          onPaint: schedule,
        });
        early.forEach((point) => stroke?.move(point));
        if (lifted) void finish();
      })();
      return true;
    },
    [tool, active, pointToMm, paintCanvasRef, onBeginPaint, onCommitPaint, setPaint]
  );

  return { onPointerDown, cursor: tool === "extension" ? (active?.cursor ?? "crosshair") : null };
};
