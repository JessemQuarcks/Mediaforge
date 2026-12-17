/**
 * Content-Aware Scale's live preview, off the main thread. It keeps the
 * seams it has found between frames, so following the handles only carves
 * what is new. Each frame comes back compressed (where this engine can), as
 * a picture the canvas can show in the layer's place.
 *
 * Messages in: { type: "source", gen, planes, skin }, then any number of
 * { type: "resize", gen, seq, width, height, amount }. Out, for each resize:
 * { type: "frame", gen, seq, width, height, blob | pixels } or
 * { type: "failed", gen, seq, message }.
 */
import type { Planes } from "./carve";
import { ContentAwareScaler } from "./carve";

type Incoming =
  | { type: "source"; gen: number; planes: Planes; skin: boolean }
  | { type: "resize"; gen: number; seq: number; width: number; height: number; amount: number };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

let scaler: ContentAwareScaler | null = null;
let generation = -1;

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === "source") {
    scaler = new ContentAwareScaler(m.planes, m.skin);
    generation = m.gen;
    return;
  }
  if (!scaler || m.gen !== generation) return;
  const { gen, seq } = m;
  void (async () => {
    try {
      const out = scaler!.resize(m.width, m.height, m.amount);
      if (typeof OffscreenCanvas !== "undefined") {
        const canvas = new OffscreenCanvas(out.width, out.height);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.putImageData(new ImageData(out.data, out.width, out.height), 0, 0);
          const blob = await canvas.convertToBlob({ type: "image/png" });
          scope.postMessage({ type: "frame", gen, seq, width: out.width, height: out.height, blob });
          return;
        }
      }
      scope.postMessage({ type: "frame", gen, seq, width: out.width, height: out.height, pixels: out.data }, [out.data.buffer]);
    } catch (error) {
      scope.postMessage({ type: "failed", gen, seq, message: error instanceof Error ? error.message : String(error) });
    }
  })();
};
