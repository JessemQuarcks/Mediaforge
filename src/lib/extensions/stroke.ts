/**
 * One stroke of an extension's tool: the pointer's path sent to the
 * extension step by step, and the extension's reads and writes answered
 * from the stroke's surface (surface.ts) — the only pixels it can reach.
 *
 * The extension is never sent a step while it is still working on the last
 * one: points that arrive meanwhile wait, and go together in the next. So a
 * slow tool falls behind in batches, not in a queue that grows without end.
 */
import { tr } from "../../i18n";
import type { OptionValues } from "./api";
import { ExtensionError, fitValues } from "./api";
import { LIMITS } from "./host";
import { callExtension, describeOptions } from "./manager";
import type { StrokeSurface } from "./surface";

export interface StrokePoint {
  /** In the surface's pixels. */
  x: number;
  y: number;
  /** 0–1: a pen's; 1 for a mouse. */
  pressure: number;
}

export interface StrokeStart {
  extension: string;
  tool: string;
  values: OptionValues;
  surface: StrokeSurface;
  /** Surface pixels per document pixel. */
  scale: number;
  /** The editor's foreground colour, `#rrggbb`. */
  color: string;
  point: StrokePoint;
  /** Something was written: time to redraw. */
  onPaint?: () => void;
}

export interface Stroke {
  move: (point: StrokePoint) => void;
  /** The pointer lifted: resolves when the extension has finished, rejects with what went wrong. */
  end: () => Promise<void>;
  /** Called off: the extension is told, nothing is waited for. */
  cancel: () => void;
}

/** The most points kept waiting for a tool that is behind. */
const BACKLOG = 4000;
let strokes = 0;

export const beginStroke = (start: StrokeStart): Stroke => {
  const id = (strokes += 1);
  const { surface } = start;
  let waiting: StrokePoint[] = [];
  let failure: Error | null = null;
  let closed = false;
  let cancelled = false;
  let sending = false;

  const onRequest = (stroke: unknown, op: string, args: Record<string, unknown>) => {
    // Only this stroke, and only while it lasts.
    if (stroke !== id || closed) throw new ExtensionError(tr("extensions.host.doesNotProvideThat"));
    if (op === "read") return surface.read(args);
    if (op === "write") {
      surface.write(args);
      start.onPaint?.();
      return null;
    }
    throw new ExtensionError(tr("extensions.host.doesNotProvideThat"));
  };
  const call = (method: string, args: Record<string, unknown>) => callExtension(start.extension, method, args, { timeout: LIMITS.step, onRequest });

  let chain: Promise<void> = (async () => {
    const controls = await describeOptions("tool", start.extension, start.tool, start.values);
    await call("tool.start", {
      id: start.tool,
      stroke: id,
      surface: { width: surface.width, height: surface.height, scale: start.scale },
      values: fitValues(controls, start.values),
      color: start.color,
      point: start.point,
    });
  })().catch((error: Error) => {
    failure = error;
  });

  const send = () => {
    if (sending || failure) return;
    sending = true;
    chain = chain.then(async () => {
      while (waiting.length && !failure) {
        const points = waiting;
        waiting = [];
        try {
          await call("tool.move", { stroke: id, points });
        } catch (error) {
          failure = error as Error;
        }
      }
      sending = false;
    });
  };

  return {
    move: (point) => {
      if (closed || failure) return;
      waiting.push(point);
      if (waiting.length > BACKLOG) waiting.splice(0, waiting.length - BACKLOG);
      send();
    },
    end: async () => {
      if (!closed) send();
      await chain;
      // Called off: whatever the extension made of that is nobody's concern.
      if (cancelled) return;
      if (!failure && !closed) {
        try {
          await call("tool.end", { stroke: id });
        } catch (error) {
          failure = error as Error;
        }
      }
      closed = true;
      if (failure) throw failure;
    },
    cancel: () => {
      if (closed) return;
      cancelled = true;
      closed = true;
      waiting = [];
      void call("tool.end", { stroke: id, cancelled: true }).catch(() => undefined);
    },
  };
};
