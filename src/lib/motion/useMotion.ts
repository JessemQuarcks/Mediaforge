/**
 * Motion mode's state for the design on screen: the playhead, and every
 * command of the timeline, the inspector and the preview. Edits go to the
 * design as undo steps; the playhead is a view and is never one.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LabelDesign, LabelElement, MotionEase, MotionProp, MotionTrack } from "../../types";
import { tr } from "../../i18n";
import { MotionClock } from "./clock";
import {
  PROP_LABELS,
  clipOf,
  frameMs,
  keyTimes,
  motionOf,
  patchAt,
  poseAt,
  propPatch,
  removeKey,
  setDuration,
  setFps,
  setKeyEase,
  setLoop,
  setTrack,
  toggleAnimated,
  toggleKey,
  trimTrack,
} from "./motion";
import { byCodeUnit } from "../sort";

interface Deps {
  design: LabelDesign;
  /** Change the design from its latest state, as an undo step called `label`; calls sharing `key` in one gesture are one step. */
  updateDesign: (updater: (design: LabelDesign) => LabelDesign, key: string, label?: string) => void;
}

export const useMotion = ({ design, updateDesign }: Deps) => {
  const [clock] = useState(() => new MotionClock());
  const motion = motionOf(design);
  const loop = motion.loop ?? true;

  useEffect(() => clock.configure({ duration: motion.duration, fps: motion.fps, loop }), [clock, motion.duration, motion.fps, loop]);
  useEffect(() => () => clock.dispose(), [clock]);

  /** The time the editor shows: where the playhead came to rest. While it is `live` the preview follows the clock itself. */
  const [view, setView] = useState({ time: 0, live: false, playing: false });
  useEffect(
    () =>
      clock.onState(() => {
        const next = { time: clock.getTime(), live: clock.live, playing: clock.playing };
        setView((v) => (v.time === next.time && v.live === next.live && v.playing === next.playing ? v : next));
      }),
    [clock]
  );

  const latest = useRef({ design, motion });
  latest.current = { design, motion };

  const patchLayers = useCallback(
    (patches: Record<string, Partial<LabelElement>>, key = "patch-many", label?: string) =>
      updateDesign((d) => patchAt(d, patches, clock.getTime()), `${key}:${Object.keys(patches).sort(byCodeUnit).join()}`, label),
    [clock, updateDesign]
  );

  /** Replace a layer's clip and keyframes: a drag on the timeline, which works from the track as the drag began. */
  const setLayerTrack = useCallback(
    (id: string, track: MotionTrack, key: string, label: string) => updateDesign((d) => setTrack(d, id, track), `motion:${key}:${id}`, label),
    [updateDesign]
  );

  const setValue = useCallback(
    (id: string, prop: MotionProp, v: number[]) => patchLayers({ [id]: propPatch(prop, v) }, `motion-value:${prop}`, tr("motion.changeProp", { prop: PROP_LABELS[prop] })),
    [patchLayers]
  );
  const animate = useCallback(
    (id: string, prop: MotionProp) => updateDesign((d) => toggleAnimated(d, id, prop, clock.getTime()), `motion-animate:${Date.now()}`, tr("motion.animateProp", { prop: PROP_LABELS[prop] })),
    [clock, updateDesign]
  );
  const key = useCallback(
    (id: string, prop: MotionProp) => updateDesign((d) => toggleKey(d, id, prop, clock.getTime()), `motion-key:${Date.now()}`, tr("motion.keyframe")),
    [clock, updateDesign]
  );
  const deleteKey = useCallback(
    (id: string, prop: MotionProp, keyId: string) => updateDesign((d) => setTrack(d, id, removeKey(motionOf(d).tracks[id], prop, keyId)), `motion-key-delete:${Date.now()}`, tr("motion.deleteKeyframe")),
    [updateDesign]
  );
  const ease = useCallback(
    (id: string, prop: MotionProp, keyId: string, e: MotionEase) => updateDesign((d) => setTrack(d, id, setKeyEase(motionOf(d).tracks[id], prop, keyId, e)), `motion-ease:${Date.now()}`, tr("motion.easing")),
    [updateDesign]
  );
  /** Bring the layers' in or out points to the playhead. */
  const trim = useCallback(
    (ids: string[], edge: "in" | "out") => {
      if (!ids.length) return;
      updateDesign(
        (d) => ids.reduce((acc, id) => (acc.elements.some((e) => e.id === id) ? setTrack(acc, id, trimTrack(motionOf(acc).tracks[id], motionOf(acc), edge, clock.getTime())) : acc), d),
        `motion-trim:${Date.now()}`,
        edge === "in" ? tr("motion.trimIn") : tr("motion.trimOut")
      );
    },
    [clock, updateDesign]
  );
  /** A layer's clip, typed: in and out in ms. */
  const setClip = useCallback(
    (id: string, edge: "in" | "out", t: number) =>
      updateDesign((d) => setTrack(d, id, trimTrack(motionOf(d).tracks[id], motionOf(d), edge, t)), `motion-clip:${edge}:${id}`, edge === "in" ? tr("motion.trimIn") : tr("motion.trimOut")),
    [updateDesign]
  );

  const changeDuration = useCallback((ms: number) => updateDesign((d) => setDuration(d, ms), "motion-duration", tr("motion.duration")), [updateDesign]);
  const changeFps = useCallback((fps: number) => updateDesign((d) => setFps(d, fps), "motion-fps", tr("motion.frameRate")), [updateDesign]);
  const changeLoop = useCallback((on: boolean) => updateDesign((d) => setLoop(d, on), `motion-loop:${Date.now()}`, tr("motion.loop")), [updateDesign]);

  const seek = useCallback((t: number) => clock.seek(t), [clock]);
  const step = useCallback(
    (frames: number) => {
      clock.pause();
      clock.seek(clock.getTime() + frames * frameMs(latest.current.motion.fps));
    },
    [clock]
  );
  /** To the layer's next (1) or previous (-1) keyframe, or its clip's edge when there is none that way. */
  const jumpKey = useCallback(
    (id: string, dir: 1 | -1) => {
      const m = latest.current.motion;
      const t = clock.getTime();
      const clip = clipOf(m, id);
      const times = [...new Set([clip.in, ...keyTimes(m.tracks[id]), clip.out])].sort((a, b) => a - b);
      const next = dir > 0 ? times.find((k) => k > t + 0.1) : [...times].reverse().find((k) => k < t - 0.1);
      if (next !== undefined) {
        clock.pause();
        clock.seek(next);
      }
    },
    [clock]
  );

  const time = view.time;
  /** The design as the editor shows it: at the playhead's resting place. */
  const pose = useCallback(<D extends Pick<LabelDesign, "elements" | "motion">>(d: D): D => poseAt(d, time), [time]);

  return useMemo(
    () => ({
      clock,
      motion,
      loop,
      time,
      /** Playing or scrubbing: the preview follows the clock, and the canvas waits. */
      live: view.live,
      playing: view.playing,
      pose,
      play: () => clock.play(),
      pause: () => clock.pause(),
      toggle: () => clock.toggle(),
      seek,
      step,
      jumpKey,
      patchLayers,
      setLayerTrack,
      setValue,
      animate,
      key,
      deleteKey,
      ease,
      trim,
      setClip,
      setDuration: changeDuration,
      setFps: changeFps,
      setLoop: changeLoop,
    }),
    [clock, motion, loop, time, view.live, view.playing, pose, seek, step, jumpKey, patchLayers, setLayerTrack, setValue, animate, key, deleteKey, ease, trim, setClip, changeDuration, changeFps, changeLoop]
  );
};

export type MotionApi = ReturnType<typeof useMotion>;
