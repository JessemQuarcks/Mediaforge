/**
 * Frame animation (the Timeline panel): the frames of a design and what is
 * done to them. Pure.
 *
 * A frame is a snapshot of the layer system — which layers and groups show,
 * and where each layer sits — and nothing else. The layers themselves are
 * the *current* frame: moving a layer or clicking an eye while a frame is
 * selected is an edit to that frame, with nothing to intercept, because the
 * stored snapshot of the current frame is refreshed from the layers whenever
 * frames are read (`framesOf`) or the current frame is left (`selectFrame`,
 * `addFrame`, …). Every other frame is its stored snapshot.
 *
 * The animation lives on the design, so it is saved with it and each change
 * to it undoes with everything else.
 */
import type { AnimationFrame, FrameAnimation, FrameLayer, LabelDesign, LabelElement, LayerGroup } from "../../types";
import { asString, isRecord } from "../sanitize";
import { newId } from "../units";

export const MAX_FRAMES = 200;
/** ms. Browsers play anything quicker than 20 ms at a tenth of a second instead. */
export const MIN_DELAY = 20;
export const MAX_DELAY = 60_000;
export const DEFAULT_DELAY = 200;
/** Most times an animation can be set to play (0 is forever). */
export const MAX_LOOPS = 1000;

/** A delay as a GIF can hold it: hundredths of a second, within the limits. */
export const clampDelay = (ms: number): number => {
  const n = Number.isFinite(ms) ? ms : DEFAULT_DELAY;
  return Math.min(MAX_DELAY, Math.max(MIN_DELAY, Math.round(n / 10) * 10));
};

export const clampLoop = (n: number): number => (Number.isFinite(n) ? Math.min(MAX_LOOPS, Math.max(0, Math.round(n))) : 0);

/* -------------------------------------------------------------------------
 * Snapshots
 * ---------------------------------------------------------------------- */

type Snapshot = Pick<AnimationFrame, "layers" | "groups">;

/** The layer system as it stands, as a frame holds it. */
export const captureFrame = (design: Pick<LabelDesign, "elements" | "groups">): Snapshot => {
  const layers: Record<string, FrameLayer> = {};
  for (const e of design.elements) layers[e.id] = { x: e.x, y: e.y, visible: e.visible };
  if (!design.groups?.length) return { layers };
  const groups: Record<string, boolean> = {};
  for (const g of design.groups) groups[g.id] = g.visible;
  return { layers, groups };
};

const sameLayers = (a: Record<string, FrameLayer>, b: Record<string, FrameLayer>): boolean => {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => {
    const p = a[k];
    const q = b[k];
    return !!q && p.x === q.x && p.y === q.y && p.visible === q.visible;
  });
};

const sameGroups = (a: Record<string, boolean> | undefined, b: Record<string, boolean> | undefined): boolean => {
  const p = a ?? {};
  const q = b ?? {};
  const keys = Object.keys(p);
  return keys.length === Object.keys(q).length && keys.every((k) => p[k] === q[k]);
};

const sameSnapshot = (a: Snapshot, b: Snapshot) => sameLayers(a.layers, b.layers) && sameGroups(a.groups, b.groups);

/**
 * The design with a frame's snapshot put on its layers. Layers and groups
 * the frame doesn't change are the same objects as before (the canvas only
 * redraws what changed), and the design itself is returned when nothing does.
 */
export const applyFrame = <D extends Pick<LabelDesign, "elements" | "groups">>(design: D, frame: Snapshot): D => {
  let moved = false;
  const elements = design.elements.map((e) => {
    const f = frame.layers[e.id];
    if (!f || (f.x === e.x && f.y === e.y && f.visible === e.visible)) return e;
    moved = true;
    return { ...e, x: f.x, y: f.y, visible: f.visible } as LabelElement;
  });
  let regrouped = false;
  const groups = design.groups?.map((g): LayerGroup => {
    const shown = frame.groups?.[g.id];
    if (shown === undefined || shown === g.visible) return g;
    regrouped = true;
    return { ...g, visible: shown };
  });
  if (!moved && !regrouped) return design;
  return { ...design, ...(moved ? { elements } : {}), ...(regrouped ? { groups } : {}) };
};

/* -------------------------------------------------------------------------
 * Reading
 * ---------------------------------------------------------------------- */

/** The animation with its current frame brought up to date with the layers. */
const synced = (design: LabelDesign): FrameAnimation | null => {
  const anim = design.animation;
  if (!anim?.frames.length) return null;
  // A current id that names nothing (a hand-edited file): the first frame is current.
  const current = anim.frames.some((f) => f.id === anim.current) ? anim.current : anim.frames[0].id;
  const now = captureFrame(design);
  let changed = current !== anim.current;
  const frames = anim.frames.map((f) => {
    if (f.id !== current || sameSnapshot(f, now)) return f;
    changed = true;
    const { groups: _old, ...rest } = f;
    void _old;
    return { ...rest, ...now };
  });
  return changed ? { ...anim, frames, current } : anim;
};

const cache = new WeakMap<LabelDesign, FrameAnimation | null>();

/** The design's animation as it is now (the current frame as the layers stand), or null. The same object for the same design. */
export const animationOf = (design: LabelDesign): FrameAnimation | null => {
  if (!design.animation) return null;
  let hit = cache.get(design);
  if (hit === undefined) cache.set(design, (hit = synced(design)));
  return hit;
};

const NO_FRAMES: AnimationFrame[] = [];

/** Every frame as it plays, first to last. */
export const framesOf = (design: LabelDesign): AnimationFrame[] => animationOf(design)?.frames ?? NO_FRAMES;

export const hasAnimation = (design: LabelDesign): boolean => framesOf(design).length > 0;

/** How long one pass takes, ms. */
export const durationOf = (frames: AnimationFrame[]): number => frames.reduce((sum, f) => sum + f.delay, 0);

/**
 * What a frame draws, as text: equal for two frames that look the same on
 * this design, so a run of them can be drawn once. Layers the frame doesn't
 * know stand as they are on the design.
 */
export const frameLook = (design: LabelDesign, frame: AnimationFrame): string => {
  const shown = applyFrame(design, frame);
  return JSON.stringify([shown.elements.map((e) => [e.x, e.y, e.visible]), (shown.groups ?? []).map((g) => g.visible)]);
};

/* -------------------------------------------------------------------------
 * Changing
 * ---------------------------------------------------------------------- */

const withAnimation = (design: LabelDesign, animation: FrameAnimation | null): LabelDesign => {
  const { animation: _old, ...rest } = design;
  void _old;
  return animation?.frames.length ? { ...rest, animation } : rest;
};

/** Make `id` the current frame: store the frame being left, and pose the layers as `id` has them. */
const goTo = (design: LabelDesign, anim: FrameAnimation, id: string): LabelDesign => {
  const frame = anim.frames.find((f) => f.id === id);
  if (!frame) return withAnimation(design, anim);
  return withAnimation(applyFrame(design, frame), { ...anim, current: id });
};

/** Start animating: one frame, the design as it stands. */
export const startAnimation = (design: LabelDesign): LabelDesign => {
  if (hasAnimation(design)) return design;
  const frame: AnimationFrame = { id: newId(), delay: DEFAULT_DELAY, ...captureFrame(design) };
  return withAnimation(design, { frames: [frame], current: frame.id, loop: 0 });
};

/**
 * A new frame at the end, holding the layers as they stand now (the current
 * frame's look, with its delay). It becomes the current frame: pose the
 * layers for it next. On a design with no animation this is its first frame.
 */
export const addFrame = (design: LabelDesign): LabelDesign => {
  const anim = animationOf(design);
  if (!anim) return startAnimation(design);
  if (anim.frames.length >= MAX_FRAMES) return design;
  const from = anim.frames.find((f) => f.id === anim.current) ?? anim.frames[anim.frames.length - 1];
  const frame: AnimationFrame = { ...from, id: newId() };
  return withAnimation(design, { ...anim, frames: [...anim.frames, frame], current: frame.id });
};

/** A copy of frame `id` right after it, which becomes the current frame. */
export const duplicateFrame = (design: LabelDesign, id: string): LabelDesign => {
  const anim = animationOf(design);
  if (!anim || anim.frames.length >= MAX_FRAMES) return design;
  const at = anim.frames.findIndex((f) => f.id === id);
  if (at < 0) return design;
  const copy: AnimationFrame = { ...anim.frames[at], id: newId() };
  const frames = [...anim.frames.slice(0, at + 1), copy, ...anim.frames.slice(at + 1)];
  return goTo(design, { ...anim, frames }, copy.id);
};

/** Delete frame `id`. Deleting the current frame shows the one that takes its place; deleting the last frame ends the animation. */
export const deleteFrame = (design: LabelDesign, id: string): LabelDesign => {
  const anim = animationOf(design);
  if (!anim) return design;
  const at = anim.frames.findIndex((f) => f.id === id);
  if (at < 0) return design;
  const frames = anim.frames.filter((f) => f.id !== id);
  if (!frames.length) return withAnimation(design, null);
  if (anim.current !== id) return withAnimation(design, { ...anim, frames });
  return goTo(design, { ...anim, frames }, frames[Math.min(at, frames.length - 1)].id);
};

/** Move frame `id` so it plays at position `to` (0 is first). */
export const moveFrame = (design: LabelDesign, id: string, to: number): LabelDesign => {
  const anim = animationOf(design);
  if (!anim) return design;
  const from = anim.frames.findIndex((f) => f.id === id);
  const target = Math.min(anim.frames.length - 1, Math.max(0, Math.round(to)));
  if (from < 0 || from === target) return design;
  const frames = anim.frames.filter((f) => f.id !== id);
  frames.splice(target, 0, anim.frames[from]);
  return withAnimation(design, { ...anim, frames });
};

/** Show frame `id` on the layers, to look at or edit. */
export const selectFrame = (design: LabelDesign, id: string): LabelDesign => {
  const anim = animationOf(design);
  if (!anim || anim.current === id || !anim.frames.some((f) => f.id === id)) return design;
  return goTo(design, anim, id);
};

/** How long frame `id` shows, ms — or every frame, with `id` null. */
export const setFrameDelay = (design: LabelDesign, id: string | null, delay: number): LabelDesign => {
  const anim = animationOf(design);
  if (!anim) return design;
  const ms = clampDelay(delay);
  if (anim.frames.every((f) => (id !== null && f.id !== id) || f.delay === ms)) return design;
  return withAnimation(design, { ...anim, frames: anim.frames.map((f) => ((id === null || f.id === id) && f.delay !== ms ? { ...f, delay: ms } : f)) });
};

/** How many times the animation plays; 0 is forever. */
export const setLoop = (design: LabelDesign, loop: number): LabelDesign => {
  const anim = animationOf(design);
  const n = clampLoop(loop);
  if (!anim || anim.loop === n) return design;
  return withAnimation(design, { ...anim, loop: n });
};

/** Forget the animation. The layers stay as the current frame has them. */
export const clearAnimation = (design: LabelDesign): LabelDesign => (design.animation ? withAnimation(design, null) : design);

/** The animation after its layers were given new ids (a duplicated design): `ids` maps old to new. */
export const remapFrameLayers = (anim: FrameAnimation, ids: ReadonlyMap<string, string>): FrameAnimation => ({
  ...anim,
  frames: anim.frames.map((f) => ({
    ...f,
    layers: Object.fromEntries(Object.entries(f.layers).map(([id, layer]) => [ids.get(id) ?? id, layer])),
  })),
});

/* -------------------------------------------------------------------------
 * Reading a stored design
 * ---------------------------------------------------------------------- */

const MAX_FRAME_LAYERS = 5000;

const normalizeFrame = (v: unknown, seen: Set<string>): AnimationFrame | null => {
  if (!isRecord(v) || !isRecord(v.layers)) return null;
  const layers: Record<string, FrameLayer> = {};
  for (const [id, raw] of Object.entries(v.layers).slice(0, MAX_FRAME_LAYERS)) {
    if (!isRecord(raw) || id.length > 100) continue;
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    layers[id] = { x, y, visible: raw.visible !== false };
  }
  let groups: Record<string, boolean> | undefined;
  if (isRecord(v.groups)) {
    groups = {};
    for (const [id, shown] of Object.entries(v.groups).slice(0, MAX_FRAME_LAYERS)) {
      if (typeof shown === "boolean" && id.length <= 100) groups[id] = shown;
    }
  }
  let id = asString(v.id, "", 100) || newId();
  if (seen.has(id)) id = newId();
  seen.add(id);
  return { id, delay: clampDelay(Number(v.delay)), layers, ...(groups && Object.keys(groups).length ? { groups } : {}) };
};

/** A stored animation, checked field by field; null when there are no frames in it. */
export const normalizeAnimation = (v: unknown): FrameAnimation | null => {
  if (!isRecord(v) || !Array.isArray(v.frames)) return null;
  const seen = new Set<string>();
  const frames = v.frames
    .slice(0, MAX_FRAMES)
    .map((f) => normalizeFrame(f, seen))
    .filter((f): f is AnimationFrame => f !== null);
  if (!frames.length) return null;
  const current = typeof v.current === "string" && frames.some((f) => f.id === v.current) ? v.current : frames[0].id;
  return { frames, current, loop: clampLoop(Number(v.loop)) };
};
