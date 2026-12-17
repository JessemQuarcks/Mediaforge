/**
 * Content-Aware Scale's live preview, from the main thread's side: one
 * frame asked for at a time, and only the latest size waiting behind it, so
 * the preview never falls behind the handles however fast they move. Runs
 * in a worker (previewWorker.ts) where there is one, and here where there
 * isn't (tests, very old engines).
 */
import type { Planes } from "./carve";
import { ContentAwareScaler } from "./carve";
import { encodeRgbaPng } from "../selection/pixels";

export interface PreviewFrame {
  /** A URL the canvas can show (blob: from the worker, a data: URL from here). Revoke blob: ones when done. */
  url: string;
  width: number;
  height: number;
}

export interface PreviewEngine {
  /** The picture to scale, and how. Frames for an earlier source are dropped. */
  source: (planes: Planes, skin: boolean) => void;
  /** Ask for the picture at this size; `amount` 0…1. */
  request: (width: number, height: number, amount: number) => void;
  dispose: () => void;
}

interface Request {
  width: number;
  height: number;
  amount: number;
}

const workersHere = () => typeof Worker !== "undefined" && typeof window !== "undefined" && !/jsdom/i.test(navigator.userAgent);

export const createPreviewEngine = (onFrame: (frame: PreviewFrame) => void, onError: (message: string) => void): PreviewEngine => {
  let gen = 0;
  let seq = 0;
  let src: { planes: Planes; skin: boolean } | null = null;
  /** The size asked for while a frame was being made. */
  let waiting: Request | null = null;
  let busy = false;
  let disposed = false;

  /* ---------- here, on the main thread ---------- */

  let scaler: ContentAwareScaler | null = null;
  let timer = 0;
  const runHere = () => {
    timer = 0;
    const next = waiting;
    waiting = null;
    if (!next || !scaler || disposed) {
      busy = false;
      return;
    }
    busy = true;
    try {
      const out = scaler.resize(next.width, next.height, next.amount);
      onFrame({ url: encodeRgbaPng(out), width: out.width, height: out.height });
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    // The next frame after a pause, so the page gets to draw this one.
    timer = window.setTimeout(runHere, 0);
  };

  /* ---------- in a worker ---------- */

  let worker: Worker | null = null;
  if (workersHere()) {
    try {
      worker = new Worker(new URL("./previewWorker.ts", import.meta.url), { type: "module" });
    } catch {
      worker = null;
    }
  }

  const fallBack = () => {
    worker?.terminate();
    worker = null;
    busy = false;
    if (src) scaler = new ContentAwareScaler(src.planes, src.skin);
    if (waiting && !timer) timer = window.setTimeout(runHere, 0);
  };

  const sendNext = () => {
    if (!worker || busy || !waiting) return;
    const next = waiting;
    waiting = null;
    busy = true;
    seq += 1;
    worker.postMessage({ type: "resize", gen, seq, ...next });
  };

  if (worker) {
    worker.onmessage = (e: MessageEvent<{ type: "frame" | "failed"; gen: number; seq: number; width: number; height: number; blob?: Blob; pixels?: Uint8ClampedArray; message?: string }>) => {
      const m = e.data;
      if (disposed) return;
      if (m.gen === gen) busy = false;
      if (m.gen === gen && m.type === "frame") {
        const url = m.blob ? URL.createObjectURL(m.blob) : m.pixels ? encodeRgbaPng({ width: m.width, height: m.height, data: m.pixels }) : "";
        if (url) onFrame({ url, width: m.width, height: m.height });
      } else if (m.gen === gen && m.type === "failed") onError(m.message ?? "");
      sendNext();
    };
    // A worker that can't load (a file:// page, a strict policy) leaves the work to this thread.
    worker.onerror = (e) => {
      e.preventDefault?.();
      fallBack();
    };
  }

  return {
    source: (planes, skin) => {
      if (disposed) return;
      src = { planes, skin };
      gen += 1;
      busy = false;
      if (worker) worker.postMessage({ type: "source", gen, planes, skin });
      else scaler = new ContentAwareScaler(planes, skin);
    },
    request: (width, height, amount) => {
      if (disposed) return;
      waiting = { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), amount };
      if (worker) sendNext();
      else if (!busy && !timer) timer = window.setTimeout(runHere, 0);
    },
    dispose: () => {
      disposed = true;
      worker?.terminate();
      worker = null;
      scaler = null;
      if (timer) window.clearTimeout(timer);
    },
  };
};
