/**
 * Motion: a design animated over time. Every layer has a clip — when it is
 * on screen — and any of its position, size, rotation and opacity can be
 * keyframed. This file is the timing itself, pure: what a design looks like
 * at a moment (`poseAt`), and every edit the timeline makes.
 *
 * The layers hold what is not animated. A property with keyframes takes its
 * value from them instead, so an edit made on the canvas goes to the
 * keyframe at the playhead when the property is animated, and to the layer
 * itself when it is not (`patchAt`).
 */
import type { DesignMotion, LabelDesign, LabelElement, MotionEase, MotionKeyframe, MotionProp, MotionTrack } from "../../types";
import { isRecord } from "../sanitize";
import { newId } from "../units";
import { tr } from "../../i18n";

export const DEFAULT_DURATION = 5000;
export const DEFAULT_FPS = 30;
export const MIN_DURATION = 100;
export const MAX_DURATION = 10 * 60 * 1000;
export const FPS_CHOICES = [12, 15, 24, 25, 30, 50, 60];
export const MAX_KEYFRAMES = 500;

export const MOTION_PROPS: MotionProp[] = ["position", "size", "rotation", "opacity"];
export const MOTION_EASES: MotionEase[] = ["linear", "easeIn", "easeOut", "easeInOut", "hold"];

export const PROP_LABELS: Record<MotionProp, string> = {
  get position() { return tr("motion.position"); },
  get size() { return tr("motion.size"); },
  get rotation() { return tr("motion.rotation"); },
  get opacity() { return tr("motion.opacity"); },
};

export const EASE_LABELS: Record<MotionEase, string> = {
  get linear() { return tr("motion.easeLinear"); },
  get easeIn() { return tr("motion.easeIn"); },
  get easeOut() { return tr("motion.easeOut"); },
  get easeInOut() { return tr("motion.easeInOut"); },
  get hold() { return tr("motion.easeHold"); },
};

const NO_TRACKS: Record<string, MotionTrack> = {};
const DEFAULT_MOTION: DesignMotion = { duration: DEFAULT_DURATION, fps: DEFAULT_FPS, tracks: NO_TRACKS };

/** A design's motion; one that has none yet is five still seconds. */
export const motionOf = (design: Pick<LabelDesign, "motion">): DesignMotion => design.motion ?? DEFAULT_MOTION;
export const hasMotion = (design: Pick<LabelDesign, "motion">): boolean =>
  !!design.motion && Object.values(design.motion.tracks).some((t) => t.in !== undefined || t.out !== undefined || MOTION_PROPS.some((p) => t.props?.[p]?.length));

export const frameMs = (fps: number) => 1000 / Math.max(1, fps);
export const frameCount = (m: Pick<DesignMotion, "duration" | "fps">) => Math.max(1, Math.round(m.duration / frameMs(m.fps)));
/** A time on the nearest frame, within the motion. */
export const snapTime = (t: number, m: Pick<DesignMotion, "duration" | "fps">): number => {
  const f = frameMs(m.fps);
  return Math.min(m.duration, Math.max(0, Math.round(Math.round(t / f) * f * 1000) / 1000));
};

/** "0:03.12": minutes, seconds and the frame within the second. */
export const timecode = (t: number, fps: number): string => {
  const frame = Math.round(t / frameMs(fps));
  const perSecond = Math.max(1, Math.round(fps));
  const s = Math.floor(frame / perSecond);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}.${String(frame % perSecond).padStart(2, "0")}`;
};

/* -------------------------------------------------------------------------
 * A layer's values
 * ---------------------------------------------------------------------- */

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** A property's value as the layer itself has it. */
export const readProp = (el: LabelElement, prop: MotionProp): number[] => {
  switch (prop) {
    case "position":
      return [el.x, el.y];
    case "size":
      return [el.width, el.height];
    case "rotation":
      return [el.rotation];
    case "opacity":
      return [el.opacity ?? 100];
  }
};

/** A property's value as a patch of the layer. */
export const propPatch = (prop: MotionProp, v: number[]): Partial<LabelElement> => {
  switch (prop) {
    case "position":
      return { x: round3(v[0]), y: round3(v[1]) };
    case "size":
      return { width: Math.max(0.01, round3(v[0])), height: Math.max(0.01, round3(v[1])) };
    case "rotation":
      return { rotation: round3(v[0]) };
    case "opacity": {
      const o = Math.min(100, Math.max(0, Math.round(v[0] * 10) / 10));
      return { opacity: o === 100 ? undefined : o };
    }
  }
};

/** Which animatable properties a patch of a layer touches, and their new values (the rest read from `el`). */
const propsIn = (el: LabelElement, patch: Partial<LabelElement>): Partial<Record<MotionProp, number[]>> => {
  const out: Partial<Record<MotionProp, number[]>> = {};
  if ("x" in patch || "y" in patch) out.position = [patch.x ?? el.x, patch.y ?? el.y];
  if ("width" in patch || "height" in patch) out.size = [patch.width ?? el.width, patch.height ?? el.height];
  if ("rotation" in patch) out.rotation = [patch.rotation ?? el.rotation];
  if ("opacity" in patch) out.opacity = [patch.opacity ?? 100];
  return out;
};

const PROP_FIELDS: Record<MotionProp, (keyof LabelElement)[]> = { position: ["x", "y"], size: ["width", "height"], rotation: ["rotation"], opacity: ["opacity"] };

/* -------------------------------------------------------------------------
 * Keyframes
 * ---------------------------------------------------------------------- */

const EASE: Record<MotionEase, (u: number) => number> = {
  linear: (u) => u,
  easeIn: (u) => u * u * u,
  easeOut: (u) => 1 - (1 - u) ** 3,
  easeInOut: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  hold: () => 0,
};

/** The value keyframes give at `t`: the first one's before it, the last one's after, eased in between. Null with none. */
export const valueAt = (keys: MotionKeyframe[] | undefined, t: number): number[] | null => {
  if (!keys?.length) return null;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1].t <= t) i += 1;
  const a = keys[i];
  const b = keys[i + 1];
  const u = EASE[a.ease ?? "linear"]((t - a.t) / (b.t - a.t));
  return a.v.map((v, k) => v + ((b.v[k] ?? v) - v) * u);
};

export const keysOf = (motion: DesignMotion, id: string, prop: MotionProp): MotionKeyframe[] => motion.tracks[id]?.props?.[prop] ?? NO_KEYS;
const NO_KEYS: MotionKeyframe[] = [];
export const isAnimated = (motion: DesignMotion, id: string, prop: MotionProp) => keysOf(motion, id, prop).length > 0;
/** Keyframes count as being at the same moment within a tenth of a millisecond. */
const sameTime = (a: number, b: number) => Math.abs(a - b) < 0.1;
export const keyAt = (keys: MotionKeyframe[], t: number): MotionKeyframe | null => keys.find((k) => sameTime(k.t, t)) ?? null;

/** Every keyframe time of a layer (all properties), in order, without repeats. */
export const keyTimes = (track: MotionTrack | undefined): number[] => {
  const times: number[] = [];
  for (const p of MOTION_PROPS) for (const k of track?.props?.[p] ?? []) if (!times.some((t) => sameTime(t, k.t))) times.push(k.t);
  return times.sort((a, b) => a - b);
};

/* -------------------------------------------------------------------------
 * The design at a moment
 * ---------------------------------------------------------------------- */

export const clipOf = (motion: DesignMotion, id: string): { in: number; out: number } => {
  const t = motion.tracks[id];
  return { in: Math.max(0, t?.in ?? 0), out: Math.min(motion.duration, t?.out ?? motion.duration) };
};

/** One layer at `t`: off outside its clip, its animated properties from their keyframes. The same object when nothing differs. */
export const poseLayer = (el: LabelElement, motion: DesignMotion, t: number): LabelElement => {
  const track = motion.tracks[el.id];
  if (!track) return el;
  let patch: Partial<LabelElement> | null = null;
  const clip = clipOf(motion, el.id);
  // The last instant belongs to the clip that runs to the end, so the final frame is not empty.
  const shown = t >= clip.in && (t < clip.out || (clip.out >= motion.duration && t <= motion.duration));
  if (!shown && el.visible) patch = { visible: false };
  for (const prop of MOTION_PROPS) {
    const v = valueAt(track.props?.[prop], t);
    if (!v) continue;
    const next = propPatch(prop, v) as Record<string, unknown>;
    for (const field of PROP_FIELDS[prop]) {
      if ((el as unknown as Record<string, unknown>)[field] !== next[field]) patch = { ...patch, [field]: next[field] } as Partial<LabelElement>;
    }
  }
  return patch ? ({ ...el, ...patch } as LabelElement) : el;
};

/** The design as it looks at `t`. The same design when nothing moves. */
export const poseAt = <D extends Pick<LabelDesign, "elements" | "motion">>(design: D, t: number): D => {
  const motion = design.motion;
  if (!motion) return design;
  let changed = false;
  const elements = design.elements.map((el) => {
    const posed = poseLayer(el, motion, t);
    if (posed !== el) changed = true;
    return posed;
  });
  return changed ? { ...design, elements } : design;
};

/* -------------------------------------------------------------------------
 * Editing
 * ---------------------------------------------------------------------- */

const withMotion = (design: LabelDesign, motion: DesignMotion): LabelDesign => ({ ...design, motion });

/** A track with nothing in it is not kept. */
const tidyTrack = (track: MotionTrack): MotionTrack | null => {
  const props: Partial<Record<MotionProp, MotionKeyframe[]>> = {};
  for (const p of MOTION_PROPS) if (track.props?.[p]?.length) props[p] = track.props[p];
  const out: MotionTrack = {
    ...(track.in !== undefined && track.in > 0 ? { in: track.in } : {}),
    ...(track.out !== undefined ? { out: track.out } : {}),
    ...(Object.keys(props).length ? { props } : {}),
  };
  return Object.keys(out).length ? out : null;
};

/** Replace a layer's track (null: none). Tracks of layers that are gone are dropped on the way. */
export const setTrack = (design: LabelDesign, id: string, track: MotionTrack | null): LabelDesign => {
  const motion = motionOf(design);
  const ids = new Set(design.elements.map((e) => e.id));
  const tracks: Record<string, MotionTrack> = {};
  for (const [k, v] of Object.entries(motion.tracks)) if (k !== id && ids.has(k)) tracks[k] = v;
  const tidy = track ? tidyTrack(track) : null;
  if (tidy && ids.has(id)) tracks[id] = tidy;
  return withMotion(design, { ...motion, tracks });
};

const sortKeys = (keys: MotionKeyframe[]) => [...keys].sort((a, b) => a.t - b.t);

/** A keyframe of `prop` at `t` holding `v`: the one already there changed, or a new one. */
export const upsertKey = (track: MotionTrack | undefined, prop: MotionProp, t: number, v: number[], makeId: () => string = newId): MotionTrack => {
  const keys = track?.props?.[prop] ?? [];
  const at = keyAt(keys, t);
  const next = at ? keys.map((k) => (k === at ? { ...k, v } : k)) : keys.length >= MAX_KEYFRAMES ? keys : sortKeys([...keys, { id: makeId(), t, v }]);
  return { ...track, props: { ...track?.props, [prop]: next } };
};

export const removeKey = (track: MotionTrack | undefined, prop: MotionProp, keyId: string): MotionTrack => ({
  ...track,
  props: { ...track?.props, [prop]: (track?.props?.[prop] ?? []).filter((k) => k.id !== keyId) },
});

/** Move a keyframe in time. One already at that moment gives way to it. */
export const moveKey = (track: MotionTrack | undefined, prop: MotionProp, keyId: string, t: number): MotionTrack => {
  const keys = track?.props?.[prop] ?? [];
  const moved = keys.filter((k) => k.id === keyId || !sameTime(k.t, t)).map((k) => (k.id === keyId ? { ...k, t } : k));
  return { ...track, props: { ...track?.props, [prop]: sortKeys(moved) } };
};

export const setKeyEase = (track: MotionTrack | undefined, prop: MotionProp, keyId: string, ease: MotionEase): MotionTrack => ({
  ...track,
  props: { ...track?.props, [prop]: (track?.props?.[prop] ?? []).map((k) => (k.id === keyId ? { ...k, ease: ease === "linear" ? undefined : ease } : k)) },
});

/** Slide a whole clip — its in and out points and every keyframe — by `delta` ms, kept inside the motion. */
export const shiftTrack = (track: MotionTrack | undefined, motion: DesignMotion, delta: number): MotionTrack => {
  const start = track?.in ?? 0;
  const end = track?.out ?? motion.duration;
  const d = Math.min(motion.duration - end, Math.max(-start, delta));
  const props: Partial<Record<MotionProp, MotionKeyframe[]>> = {};
  for (const p of MOTION_PROPS) if (track?.props?.[p]) props[p] = track.props[p]!.map((k) => ({ ...k, t: k.t + d }));
  return { in: start + d, out: end + d, props };
};

/** Trim a clip's in or out point. The clip keeps at least one frame. */
export const trimTrack = (track: MotionTrack | undefined, motion: DesignMotion, edge: "in" | "out", t: number): MotionTrack => {
  const f = frameMs(motion.fps);
  const start = track?.in ?? 0;
  const end = track?.out ?? motion.duration;
  if (edge === "in") return { ...track, in: Math.min(Math.max(0, t), end - f) };
  const out = Math.max(Math.min(motion.duration, t), start + f);
  // A clip that runs to the end says so by having no out point: it follows the duration.
  return { ...track, out: out >= motion.duration ? undefined : out };
};

/**
 * Start or stop animating a property. Starting puts a first keyframe at `t`
 * with the value the layer shows; stopping removes them all, leaving the
 * layer with the value it shows at `t`.
 */
export const toggleAnimated = (design: LabelDesign, id: string, prop: MotionProp, t: number): LabelDesign => {
  const el = design.elements.find((e) => e.id === id);
  if (!el) return design;
  const motion = motionOf(design);
  const track = motion.tracks[id];
  if (!track?.props?.[prop]?.length) return setTrack(design, id, upsertKey(track, prop, t, readProp(el, prop)));
  const shown = valueAt(track.props[prop], t) ?? readProp(el, prop);
  const kept = setTrack(design, id, { ...track, props: { ...track.props, [prop]: [] } });
  return { ...kept, elements: kept.elements.map((e) => (e.id === id ? ({ ...e, ...propPatch(prop, shown) } as LabelElement) : e)) };
};

/** Add a keyframe at `t` holding what the layer shows there — or, if there is one at `t` already, remove it. */
export const toggleKey = (design: LabelDesign, id: string, prop: MotionProp, t: number): LabelDesign => {
  const el = design.elements.find((e) => e.id === id);
  if (!el) return design;
  const track = motionOf(design).tracks[id];
  const keys = track?.props?.[prop] ?? [];
  const at = keyAt(keys, t);
  if (at) return setTrack(design, id, removeKey(track, prop, at.id));
  return setTrack(design, id, upsertKey(track, prop, t, valueAt(keys, t) ?? readProp(el, prop)));
};

/**
 * Patch layers as seen at `t` (a drag on the canvas, a value typed in the
 * inspector): what is animated goes to its keyframe at `t` — a new one if
 * there is none there — and everything else to the layer itself.
 */
export const patchAt = (design: LabelDesign, patches: Record<string, Partial<LabelElement>>, t: number): LabelDesign => {
  const motion = motionOf(design);
  let tracks: Record<string, MotionTrack> | null = null;
  const elements = design.elements.map((el) => {
    const patch = patches[el.id];
    if (!patch) return el;
    const track = (tracks ?? motion.tracks)[el.id];
    const touched = propsIn(el, patch);
    let base: Record<string, unknown> = { ...patch };
    let next = track;
    for (const prop of MOTION_PROPS) {
      const v = touched[prop];
      if (!v || !track?.props?.[prop]?.length) continue;
      // The part of the value the patch left alone is what shows at `t`, not what the layer holds.
      const shown = valueAt(track.props[prop], t) ?? readProp(el, prop);
      const fields = PROP_FIELDS[prop];
      const merged = fields.map((f, i) => (f in patch ? v[i] : shown[i]));
      next = upsertKey(next, prop, t, merged);
      base = Object.fromEntries(Object.entries(base).filter(([k]) => !fields.includes(k as keyof LabelElement)));
    }
    if (next !== track && next) tracks = { ...(tracks ?? motion.tracks), [el.id]: next };
    if (!Object.keys(base).length) return el;
    for (const k of Object.keys(base)) if ((el as unknown as Record<string, unknown>)[k] !== base[k]) return { ...el, ...base } as LabelElement;
    return el;
  });
  const changedEls = elements.some((e, i) => e !== design.elements[i]);
  if (!tracks && !changedEls) return design;
  return { ...design, ...(changedEls ? { elements } : {}), ...(tracks ? { motion: { ...motion, tracks } } : {}) };
};

/** Change how long the motion runs. Clips and keyframes past the new end are cut back to it. */
export const setDuration = (design: LabelDesign, duration: number): LabelDesign => {
  const motion = motionOf(design);
  const d = Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(duration)));
  if (d === motion.duration) return design;
  const tracks: Record<string, MotionTrack> = {};
  for (const [id, track] of Object.entries(motion.tracks)) {
    const props: Partial<Record<MotionProp, MotionKeyframe[]>> = {};
    for (const p of MOTION_PROPS) if (track.props?.[p]) props[p] = track.props[p]!.filter((k) => k.t <= d);
    const tidy = tidyTrack({ ...(track.in !== undefined ? { in: Math.min(track.in, d - frameMs(motion.fps)) } : {}), ...(track.out !== undefined && track.out < d ? { out: track.out } : {}), props });
    if (tidy) tracks[id] = tidy;
  }
  return withMotion(design, { ...motion, duration: d, tracks });
};

export const setFps = (design: LabelDesign, fps: number): LabelDesign => {
  const motion = motionOf(design);
  const f = Math.min(120, Math.max(1, Math.round(fps)));
  return f === motion.fps ? design : withMotion(design, { ...motion, fps: f });
};

export const setLoop = (design: LabelDesign, loop: boolean): LabelDesign => {
  const motion = motionOf(design);
  return (motion.loop ?? true) === loop ? design : withMotion(design, { ...motion, loop: loop ? undefined : false });
};

/** The tracks under new layer ids (a duplicated design). */
export const remapTracks = (motion: DesignMotion, ids: ReadonlyMap<string, string>): DesignMotion => ({
  ...motion,
  tracks: Object.fromEntries(Object.entries(motion.tracks).flatMap(([id, t]) => (ids.has(id) ? [[ids.get(id) as string, t]] : []))),
});

/* -------------------------------------------------------------------------
 * Reading a saved motion back
 * ---------------------------------------------------------------------- */

const LENGTH: Record<MotionProp, number> = { position: 2, size: 2, rotation: 1, opacity: 1 };

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

/** A motion from a file: anything unusable dropped, keyframes in order, nothing past the end. */
export const normalizeMotion = (value: unknown): DesignMotion | null => {
  if (!isRecord(value)) return null;
  const duration = Math.round(num(value.duration, MIN_DURATION, MAX_DURATION) ?? DEFAULT_DURATION);
  const fps = Math.round(num(value.fps, 1, 120) ?? DEFAULT_FPS);
  const tracks: Record<string, MotionTrack> = {};
  if (isRecord(value.tracks)) {
    for (const [id, raw] of Object.entries(value.tracks).slice(0, 500)) {
      if (!isRecord(raw) || id.length > 100) continue;
      const props: Partial<Record<MotionProp, MotionKeyframe[]>> = {};
      if (isRecord(raw.props)) {
        for (const p of MOTION_PROPS) {
          const list = raw.props[p];
          if (!Array.isArray(list)) continue;
          const keys: MotionKeyframe[] = [];
          for (const k of list.slice(0, MAX_KEYFRAMES)) {
            if (!isRecord(k) || !Array.isArray(k.v) || k.v.length !== LENGTH[p]) continue;
            const t = num(k.t, 0, duration);
            const v = k.v.map((x) => num(x, -1e6, 1e6));
            if (t === null || v.some((x) => x === null) || keys.some((o) => sameTime(o.t, t))) continue;
            const ease = MOTION_EASES.includes(k.ease as MotionEase) && k.ease !== "linear" ? (k.ease as MotionEase) : undefined;
            keys.push({ id: typeof k.id === "string" && k.id && k.id.length <= 100 ? k.id : newId(), t, v: v as number[], ...(ease ? { ease } : {}) });
          }
          if (keys.length) props[p] = sortKeys(keys);
        }
      }
      const start = num(raw.in, 0, duration);
      const end = num(raw.out, 0, duration);
      const tidy = tidyTrack({ ...(start !== null ? { in: start } : {}), ...(end !== null && end > (start ?? 0) && end < duration ? { out: end } : {}), props });
      if (tidy) tracks[id] = tidy;
    }
  }
  return { duration, fps, ...(value.loop === false ? { loop: false } : {}), tracks };
};
