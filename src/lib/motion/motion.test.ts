import { describe, expect, it } from "vitest";
import type { DesignMotion, LabelDesign, LabelElement } from "../../types";
import {
  clipOf,
  frameCount,
  hasMotion,
  keyTimes,
  motionOf,
  normalizeMotion,
  patchAt,
  poseAt,
  remapTracks,
  setDuration,
  shiftTrack,
  snapTime,
  timecode,
  toggleAnimated,
  toggleKey,
  trimTrack,
  valueAt,
} from "./motion";

const layer = (id: string, over: Partial<LabelElement> = {}): LabelElement =>
  ({ id, type: "shape", name: id, x: 10, y: 20, width: 30, height: 40, rotation: 0, opacity: 100, visible: true, locked: false, ...over }) as unknown as LabelElement;
const design = (motion?: DesignMotion, elements: LabelElement[] = [layer("a"), layer("b")]): LabelDesign => ({ id: "d", name: "D", width: 100, height: 60, elements, ...(motion ? { motion } : {}) }) as unknown as LabelDesign;
const find = (d: LabelDesign, id: string) => d.elements.find((e) => e.id === id)!;
const M: DesignMotion = { duration: 4000, fps: 20, tracks: {} };

describe("time", () => {
  it("counts frames, snaps to them and writes a timecode", () => {
    expect(frameCount(M)).toBe(80);
    expect(snapTime(1234, M)).toBe(1250);
    expect(snapTime(-5, M)).toBe(0);
    expect(snapTime(99999, M)).toBe(4000);
    expect(timecode(1250, 20)).toBe("0:01.05");
    expect(timecode(61000, 30)).toBe("1:01.00");
  });
});

describe("keyframes", () => {
  const keys = [
    { id: "1", t: 1000, v: [0, 0] },
    { id: "2", t: 2000, v: [10, 20] },
    { id: "3", t: 3000, v: [10, 40], ease: "hold" as const },
    { id: "4", t: 4000, v: [0, 0] },
  ];
  it("holds the first value before, the last after, and eases in between", () => {
    expect(valueAt([], 0)).toBeNull();
    expect(valueAt(keys, 0)).toEqual([0, 0]);
    expect(valueAt(keys, 1500)).toEqual([5, 10]);
    expect(valueAt(keys, 2000)).toEqual([10, 20]);
    expect(valueAt(keys, 3500)).toEqual([10, 40]); // hold: stays until the next key
    expect(valueAt(keys, 9000)).toEqual([0, 0]);
  });
  it("eases slower at the start of an ease-in", () => {
    const eased = valueAt([{ id: "1", t: 0, v: [0], ease: "easeIn" }, { id: "2", t: 1000, v: [100] }], 500)!;
    expect(eased[0]).toBeCloseTo(12.5);
  });
});

describe("posing", () => {
  it("is the same design when nothing moves", () => {
    const d = design();
    expect(poseAt(d, 500)).toBe(d);
    const still = design(M);
    expect(poseAt(still, 500)).toBe(still);
    expect(hasMotion(d)).toBe(false);
  });
  it("puts animated properties where their keyframes say and hides layers outside their clip", () => {
    const d = design({
      ...M,
      tracks: {
        a: { props: { position: [{ id: "1", t: 0, v: [0, 0] }, { id: "2", t: 1000, v: [40, 20] }], opacity: [{ id: "3", t: 0, v: [50] }] } },
        b: { in: 1000, out: 2000 },
      },
    });
    const at = poseAt(d, 500);
    expect(find(at, "a")).toMatchObject({ x: 20, y: 10, opacity: 50, width: 30 });
    expect(find(at, "b").visible).toBe(false);
    expect(find(poseAt(d, 1000), "b").visible).toBe(true);
    expect(find(poseAt(d, 2000), "b").visible).toBe(false);
    expect(hasMotion(d)).toBe(true);
  });
  it("keeps a clip that runs to the end on the last frame", () => {
    const d = design({ ...M, tracks: { a: { in: 1000 } } });
    expect(find(poseAt(d, 4000), "a").visible).toBe(true);
    expect(clipOf(d.motion!, "a")).toEqual({ in: 1000, out: 4000 });
  });
});

describe("editing", () => {
  it("starts animating with a keyframe of what the layer shows, and stops leaving the value shown", () => {
    const on = toggleAnimated(design(M), "a", "position", 1000);
    expect(on.motion!.tracks.a.props!.position).toMatchObject([{ t: 1000, v: [10, 20] }]);
    const moved = patchAt(on, { a: { x: 50 } }, 3000);
    const off = toggleAnimated(moved, "a", "position", 2000);
    expect(off.motion!.tracks.a).toBeUndefined();
    expect(find(off, "a")).toMatchObject({ x: 30, y: 20 });
  });
  it("sends a change of an animated property to a keyframe at the playhead, and the rest to the layer", () => {
    const on = toggleAnimated(design(M), "a", "position", 0);
    const next = patchAt(on, { a: { x: 60, width: 77 } }, 2000);
    expect(next.motion!.tracks.a.props!.position).toMatchObject([{ t: 0, v: [10, 20] }, { t: 2000, v: [60, 20] }]);
    expect(find(next, "a")).toMatchObject({ x: 10, width: 77 });
    // Again at the same time: the keyframe is replaced, not doubled.
    const again = patchAt(next, { a: { y: 5 } }, 2000);
    expect(again.motion!.tracks.a.props!.position).toMatchObject([{ t: 0 }, { t: 2000, v: [60, 5] }]);
    // A layer that is not animated is simply patched.
    const plain = patchAt(on, { b: { x: 1 } }, 2000);
    expect(find(plain, "b").x).toBe(1);
    expect(plain.motion).toBe(on.motion);
    expect(patchAt(on, {}, 0)).toBe(on);
  });
  it("adds a keyframe holding the value shown, and removes the one at the playhead", () => {
    let d = toggleAnimated(design(M), "a", "opacity", 0);
    d = patchAt(d, { a: { opacity: 0 } }, 2000);
    d = toggleKey(d, "a", "opacity", 1000);
    expect(d.motion!.tracks.a.props!.opacity).toMatchObject([{ t: 0, v: [100] }, { t: 1000, v: [50] }, { t: 2000, v: [0] }]);
    expect(keyTimes(d.motion!.tracks.a)).toEqual([0, 1000, 2000]);
    d = toggleKey(d, "a", "opacity", 1000);
    expect(d.motion!.tracks.a.props!.opacity).toHaveLength(2);
  });
  it("slides a clip with its keyframes, inside the motion", () => {
    const track = { in: 500, out: 1500, props: { rotation: [{ id: "1", t: 500, v: [0] }, { id: "2", t: 1500, v: [90] }] } };
    const slid = shiftTrack(track, M, 1000);
    expect(slid).toMatchObject({ in: 1500, out: 2500 });
    expect(slid.props!.rotation!.map((k) => k.t)).toEqual([1500, 2500]);
    expect(shiftTrack(track, M, 99999)).toMatchObject({ in: 3000, out: 4000 });
    expect(shiftTrack(track, M, -99999)).toMatchObject({ in: 0, out: 1000 });
  });
  it("trims a clip, keeping a frame of it", () => {
    expect(trimTrack(undefined, M, "in", 1000)).toMatchObject({ in: 1000 });
    expect(trimTrack({ in: 1000 }, M, "out", 500).out).toBe(1050);
    expect(trimTrack({ out: 1000 }, M, "in", 3000).in).toBe(950);
    expect(trimTrack({ out: 1000 }, M, "out", 9000).out).toBeUndefined();
  });
  it("cuts clips and keyframes back when the motion gets shorter", () => {
    let d = toggleAnimated(design(M), "a", "rotation", 0);
    d = patchAt(d, { a: { rotation: 90 } }, 3000);
    d = setDuration(d, 2000);
    expect(motionOf(d).duration).toBe(2000);
    expect(d.motion!.tracks.a.props!.rotation).toHaveLength(1);
  });
  it("follows layers to their copies", () => {
    const m = remapTracks({ ...M, tracks: { a: { in: 100 }, gone: { in: 5 } } }, new Map([["a", "a2"]]));
    expect(Object.keys(m.tracks)).toEqual(["a2"]);
  });
});

describe("motion from a file", () => {
  it("drops what it cannot use and puts keyframes in order", () => {
    expect(normalizeMotion("x")).toBeNull();
    const m = normalizeMotion({
      duration: 2000,
      fps: 24,
      loop: false,
      tracks: {
        a: {
          in: 100,
          out: 99999,
          props: {
            position: [{ id: "k2", t: 1500, v: [1, 2] }, { id: "k1", t: 0, v: [0, 0], ease: "easeOut" }, { t: 1500, v: [9, 9] }, { t: 100, v: [1] }, { t: "x", v: [1, 1] }],
            opacity: "no",
          },
        },
        b: "junk",
        c: {},
      },
    })!;
    expect(m).toMatchObject({ duration: 2000, fps: 24, loop: false });
    expect(Object.keys(m.tracks)).toEqual(["a"]);
    expect(m.tracks.a.in).toBe(100);
    expect(m.tracks.a.out).toBeUndefined();
    expect(m.tracks.a.props!.position).toEqual([{ id: "k1", t: 0, v: [0, 0], ease: "easeOut" }, { id: "k2", t: 1500, v: [1, 2] }]);
    expect(m.tracks.a.props!.opacity).toBeUndefined();
  });
});
