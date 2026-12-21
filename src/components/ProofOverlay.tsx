import { memo, useEffect, useRef, useState } from "react";
import type { LabelDesign } from "../types";
import type { ProofTable } from "../lib/color/proof";
import type { VisionSim } from "../lib/color/cvd";
import { proofPixels } from "../lib/color/proof";
import { parseHex } from "../lib/color/spaces";
import { ensureSmartRenders, rasterizeDesign } from "../lib/smartRender";
import { PX_PER_MM } from "../lib/units";

/** What the canvas is asked to show of the print, and to whom: View ▸ Proof Colors, Gamut Warning and Color Vision. */
export interface CanvasProof {
  /** The lookup table for the print condition; null while it is being built, or when only a colour vision is shown. */
  table: ProofTable | null;
  proof: boolean;
  gamut: boolean;
  /** The gamut warning's colour, "#rrggbb". */
  warning: string;
  /** View ▸ Color Vision: as this viewer sees it; null for normal vision. */
  vision?: VisionSim | null;
}

/** The most pixels a proof is drawn at: a large label zoomed far in is proofed a little soft rather than slowly. */
const MAX_PIXELS = 6_000_000;
/** How long the design has to hold still before it is proofed again. */
const SETTLE_MS = 120;

const canRaster = () => typeof document !== "undefined" && !/jsdom/i.test(navigator.userAgent);

interface Shown {
  design: LabelDesign;
  number: number;
  table: ProofTable | null;
  vision: VisionSim | null;
  proof: boolean;
  gamut: boolean;
  warning: string;
}

/**
 * The label as it prints, drawn over the live label: the design rasterised
 * as the canvas shows it, with every pixel put through the print condition
 * and/or the colour vision being simulated.
 * The live label is HTML and can't be proofed in place, so the proof follows
 * it: an edit shows at once in working colours and is proofed again as soon
 * as the design holds still. `onCurrent` says whether the proof on show is
 * of the design as it is now.
 */
const ProofOverlay = ({
  design,
  number,
  scale,
  view,
  paused,
  filter,
  onCurrent,
}: {
  design: LabelDesign;
  number: number;
  /** The canvas zoom: the proof is drawn at the pixels the label covers. */
  scale: number;
  view: CanvasProof;
  /** Something is being painted or cropped on the label itself: the proof stands aside. */
  paused: boolean;
  /** The Channels panel's view filter, which the proof is seen through as the label is. */
  filter?: string;
  onCurrent: (current: boolean) => void;
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const { table, proof, gamut, warning } = view;
  const vision = view.vision ?? null;
  // The print condition's table is needed for the print; a colour vision alone needs none.
  const needsTable = proof || gamut;

  useEffect(() => {
    if (paused || (needsTable && !table) || (!needsTable && !vision) || !canRaster()) return;
    let gone = false;
    const timer = window.setTimeout(async () => {
      const dpr = window.devicePixelRatio || 1;
      let width = design.width * PX_PER_MM * scale * dpr;
      let height = design.height * PX_PER_MM * scale * dpr;
      const fit = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)));
      width = Math.max(1, Math.round(width * fit));
      height = Math.max(1, Math.round(height * fit));
      try {
        await ensureSmartRenders(design, number);
        const px = await rasterizeDesign(design, { width, height, number });
        const canvas = ref.current;
        if (gone || !px || !canvas) return;
        const rgb = parseHex(warning) ?? [0.5, 0.5, 0.5];
        const data = new Uint8ClampedArray(px.data);
        proofPixels(data, needsTable ? table : null, { proof, gamut, vision, warning: [Math.round(rgb[0] * 255), Math.round(rgb[1] * 255), Math.round(rgb[2] * 255)] });
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d")?.putImageData(new ImageData(data, width, height), 0, 0);
        setShown({ design, number, table, vision, proof, gamut, warning });
      } catch {
        // A design that can't be drawn as a picture stays in working colours.
      }
    }, SETTLE_MS);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [design, number, scale, table, vision, needsTable, proof, gamut, warning, paused]);

  // Zooming keeps the proof on show (stretched) until the sharper one is drawn; anything else changing retires it.
  const current =
    !paused &&
    !!shown &&
    shown.design === design &&
    shown.number === number &&
    shown.table === table &&
    shown.vision === vision &&
    shown.proof === proof &&
    shown.gamut === gamut &&
    shown.warning === warning;
  useEffect(() => onCurrent(current), [current, onCurrent]);
  useEffect(() => () => onCurrent(false), [onCurrent]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      data-proof-overlay={current ? "current" : "pending"}
      className="pointer-events-none absolute inset-0 h-full w-full select-none"
      style={{ visibility: current ? "visible" : "hidden", filter }}
    />
  );
};

export default memo(ProofOverlay);
