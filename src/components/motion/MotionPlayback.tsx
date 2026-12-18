import { memo, useMemo, useSyncExternalStore } from "react";
import type { LabelDesign } from "../../types";
import type { MotionClock } from "../../lib/motion/clock";
import { poseAt } from "../../lib/motion/motion";
import { PX_PER_MM } from "../../lib/units";
import Label from "../Label";

/** What the canvas needs to show the motion while it plays or is scrubbed. */
export interface CanvasPlayback {
  clock: MotionClock;
  /** The design itself (not posed): the picture poses it at the clock's time. */
  design: LabelDesign;
  /** A press on the canvas: playback stops there. */
  onPress: () => void;
}

/**
 * The motion playing: the design drawn over the label at the clock's time,
 * by the same code that draws the label. It follows the clock by itself, so
 * a playing preview redraws this picture and nothing else of the editor.
 */
const MotionPlayback = memo(function MotionPlayback({ clock, design, number, scale, filter }: { clock: MotionClock; design: LabelDesign; number: number; scale: number; filter?: string }) {
  const t = useSyncExternalStore(clock.subscribe, clock.getTime);
  const posed = useMemo(() => poseAt(design, t), [design, t]);
  return (
    <div aria-hidden="true" data-testid="motion-playback" className="compare-backdrop pointer-events-none absolute inset-0 overflow-hidden">
      <div style={{ width: design.width * PX_PER_MM, height: design.height * PX_PER_MM, transform: `scale(${scale})`, transformOrigin: "top left", filter }}>
        <Label design={posed} number={number} />
      </div>
    </div>
  );
});

export default MotionPlayback;
