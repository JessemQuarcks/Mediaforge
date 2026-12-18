import type { LabelDesign, LabelElement, MotionProp } from "../../types";
import { FPS_CHOICES, MAX_DURATION, MIN_DURATION, MOTION_PROPS, PROP_LABELS, clipOf, isAnimated, keyAt, keysOf, readProp } from "../../lib/motion/motion";
import type { MotionApi } from "../../lib/motion/useMotion";
import { Button, NumberInput, Select, Toggle } from "../controls";
import { tr } from "../../i18n";

const head = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";

/** The fields of each property, with their units. */
const FIELDS: Record<MotionProp, { label: () => string; suffix: string; min?: number; max?: number; step: number }[]> = {
  position: [
    { label: () => "X", suffix: "mm", min: -100000, step: 0.5 },
    { label: () => "Y", suffix: "mm", min: -100000, step: 0.5 },
  ],
  size: [
    { label: () => tr("motion.width"), suffix: "mm", min: 0, step: 0.5 },
    { label: () => tr("motion.height"), suffix: "mm", min: 0, step: 0.5 },
  ],
  rotation: [{ label: () => tr("motion.degrees"), suffix: "°", min: -36000, max: 36000, step: 1 }],
  opacity: [{ label: () => tr("motion.percent"), suffix: "%", min: 0, max: 100, step: 1 }],
};

/**
 * Under the layers: the selected layer's place in time and its animatable
 * properties, each with a stopwatch (animate it or not) and a keyframe
 * button for the playhead. With nothing selected: the composition's own
 * settings.
 */
const MotionInspector = ({ design, shown, api, selectedIds }: { design: LabelDesign; /** The design as it looks at the playhead. */ shown: LabelDesign; api: MotionApi; selectedIds: string[] }) => {
  const { motion } = api;
  const base = selectedIds.length === 1 ? design.elements.find((e) => e.id === selectedIds[0]) : undefined;
  const el: LabelElement | undefined = base ? shown.elements.find((e) => e.id === base.id) : undefined;

  if (!base || !el) {
    return (
      <section aria-label={tr("motion.composition")} className="flex flex-col gap-2.5 p-2.5">
        <h3 className={head}>{tr("motion.composition")}</h3>
        <div className="grid grid-cols-2 gap-2">
          <NumberInput label={tr("motion.duration")} suffix="s" value={motion.duration / 1000} min={MIN_DURATION / 1000} allowMin max={MAX_DURATION / 1000} step={0.5} noScrub onChange={(s) => api.setDuration(s * 1000)} />
          <Select label={tr("motion.frameRate")} value={motion.fps} options={[...new Set([...FPS_CHOICES, motion.fps])].sort((a, b) => a - b).map((f) => ({ label: tr("motion.fpsValue", { fps: f }), value: f }))} onChange={(fps) => api.setFps(Number(fps))} />
        </div>
        <Toggle label={tr("motion.loopPlayback")} checked={api.loop} onChange={api.setLoop} />
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {selectedIds.length > 1 ? tr("motion.selectOneLayerToAnimate") : tr("motion.compositionHelp", { width: design.width, height: design.height })}
        </p>
        {selectedIds.length > 1 && (
          <div className="flex gap-1.5">
            <Button onClick={() => api.trim(selectedIds, "in")}>{tr("motion.inToPlayhead")}</Button>
            <Button onClick={() => api.trim(selectedIds, "out")}>{tr("motion.outToPlayhead")}</Button>
          </div>
        )}
      </section>
    );
  }

  const clip = clipOf(motion, base.id);
  return (
    <section aria-label={tr("motion.motionOfName", { name: base.name })} className="flex flex-col gap-2.5 p-2.5">
      <h3 className={head}>
        {tr("motion.motion")} <span className="font-normal normal-case tracking-normal text-[var(--text-dim)]">{base.name}</span>
      </h3>
      {MOTION_PROPS.map((prop) => {
        const on = isAnimated(motion, base.id, prop);
        const here = !!keyAt(keysOf(motion, base.id, prop), api.time);
        const v = readProp(el, prop);
        return (
          <div key={prop} role="group" aria-label={PROP_LABELS[prop]} className="flex flex-col gap-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-pressed={on}
                aria-label={tr("motion.animateProp", { prop: PROP_LABELS[prop] })}
                title={on ? tr("motion.stopAnimatingItsKeyframesGo") : tr("motion.animateAddsAKeyframeHere")}
                onClick={() => api.animate(base.id, prop)}
                className={`flex h-5 w-5 items-center justify-center rounded text-[11px] ${on ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"}`}
              >
                <span aria-hidden="true">⏱</span>
              </button>
              <span className="flex-1 text-[11px] font-medium text-[var(--text-dim)]">{PROP_LABELS[prop]}</span>
              {on && (
                <button
                  type="button"
                  aria-pressed={here}
                  aria-label={tr("motion.keyframePropAtPlayhead", { prop: PROP_LABELS[prop] })}
                  title={here ? tr("motion.removeTheKeyframeAtThePlayhead") : tr("motion.addAKeyframeAtThePlayhead")}
                  onClick={() => api.key(base.id, prop)}
                  className={`flex h-5 w-5 items-center justify-center rounded text-[10px] hover:bg-[var(--surface-3)] ${here ? "text-[var(--accent)]" : "text-[var(--text-faint)]"}`}
                >
                  <span aria-hidden="true">◆</span>
                </button>
              )}
            </div>
            <div className={`grid gap-2 ${FIELDS[prop].length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
              {FIELDS[prop].map((f, i) => (
                <NumberInput
                  key={i}
                  label={`${PROP_LABELS[prop]} ${f.label()}`}
                  suffix={f.suffix}
                  value={Math.round(v[i] * 100) / 100}
                  min={f.min}
                  allowMin={prop !== "size"}
                  max={f.max}
                  step={f.step}
                  onChange={(n) => api.setValue(base.id, prop, v.map((x, k) => (k === i ? n : x)))}
                />
              ))}
            </div>
          </div>
        );
      })}

      <div role="group" aria-label={tr("motion.timing")} className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-2.5">
        <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("motion.timing")}</span>
        <div className="grid grid-cols-2 gap-2">
          <NumberInput label={tr("motion.in")} suffix="s" value={Math.round(clip.in) / 1000} min={0} allowMin max={motion.duration / 1000} step={0.1} noScrub onChange={(s) => api.setClip(base.id, "in", s * 1000)} />
          <NumberInput label={tr("motion.out")} suffix="s" value={Math.round(clip.out) / 1000} min={0} max={motion.duration / 1000} step={0.1} noScrub onChange={(s) => api.setClip(base.id, "out", s * 1000)} />
        </div>
        <div className="flex gap-1.5">
          <Button onClick={() => api.trim([base.id], "in")}>{tr("motion.inToPlayhead")}</Button>
          <Button onClick={() => api.trim([base.id], "out")}>{tr("motion.outToPlayhead")}</Button>
        </div>
      </div>
    </section>
  );
};

export default MotionInspector;
