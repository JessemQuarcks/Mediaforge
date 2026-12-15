import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement } from "../../types";
import {
  DEFAULT_DELAY,
  MAX_FRAMES,
  addFrame,
  animationOf,
  applyFrame,
  captureFrame,
  clearAnimation,
  deleteFrame,
  duplicateFrame,
  durationOf,
  frameLook,
  framesOf,
  moveFrame,
  normalizeAnimation,
  remapFrameLayers,
  selectFrame,
  setFrameDelay,
  setLoop,
  startAnimation,
} from "./frames";

const box = (id: string, x: number, extra: Partial<LabelElement> = {}): LabelElement =>
  ({
    id,
    type: "shape",
    name: id,
    x,
    y: 5,
    width: 10,
    height: 10,
    rotation: 0,
    visible: true,
    fill: "#ff0000",
    border: { style: "none", width: 0, color: "#000000", radius: 0 },
    ...extra,
  }) as LabelElement;

const design = (elements: LabelElement[] = [box("a", 0), box("b", 20)], extra: Partial<LabelDesign> = {}): LabelDesign => ({
  id: "d1",
  name: "Test",
  width: 100,
  height: 50,
  unit: "mm",
  background: "#ffffff",
  border: { style: "none", width: 0, color: "#000000", radius: 0 },
  elements,
  ...extra,
});

/** Edit a layer as the editor does: a new element object, everything else untouched. */
const edit = (d: LabelDesign, id: string, patch: Partial<LabelElement>): LabelDesign => ({
  ...d,
  elements: d.elements.map((e) => (e.id === id ? ({ ...e, ...patch } as LabelElement) : e)),
});

const poseOf = (d: LabelDesign) => d.elements.map((e) => [e.id, e.x, e.y, e.visible]);
const ids = (d: LabelDesign) => framesOf(d).map((f) => f.id);

describe("a frame", () => {
  it("is a snapshot of where the layers sit and which show — and nothing else about them", () => {
    const d = design([box("a", 3, { rotation: 30, opacity: 40 }), box("b", 20, { visible: false })]);
    expect(captureFrame(d)).toEqual({ layers: { a: { x: 3, y: 5, visible: true }, b: { x: 20, y: 5, visible: false } } });
  });

  it("remembers which groups show, when there are groups", () => {
    const d = design([box("a", 0, { groupId: "g" })], { groups: [{ id: "g", name: "Group", visible: false, collapsed: false }] });
    expect(captureFrame(d).groups).toEqual({ g: false });
    const shown = applyFrame(d, { layers: {}, groups: { g: true } });
    expect(shown.groups?.[0].visible).toBe(true);
    // Nothing else about the group changes, and the layers are the very same array.
    expect(shown.groups?.[0].collapsed).toBe(false);
    expect(shown.elements).toBe(d.elements);
  });

  it("put on a design, changes only position and visibility, and only of the layers that differ", () => {
    const d = design([box("a", 0, { rotation: 45 }), box("b", 20)]);
    const posed = applyFrame(d, { layers: { a: { x: 7, y: 8, visible: false }, b: { x: 20, y: 5, visible: true } } });
    expect(poseOf(posed)).toEqual([
      ["a", 7, 8, false],
      ["b", 20, 5, true],
    ]);
    expect(posed.elements[0].rotation).toBe(45);
    // The untouched layer is the same object: the canvas redraws only what changed.
    expect(posed.elements[1]).toBe(d.elements[1]);
    // And a frame that changes nothing gives the design back.
    expect(applyFrame(d, captureFrame(d))).toBe(d);
  });

  it("leaves a layer it has never seen as it stands, and ignores layers that are gone", () => {
    const d = design([box("a", 0), box("new", 50)]);
    const posed = applyFrame(d, { layers: { a: { x: 9, y: 5, visible: true }, gone: { x: 1, y: 1, visible: true } } });
    expect(poseOf(posed)).toEqual([
      ["a", 9, 5, true],
      ["new", 50, 5, true],
    ]);
  });
});

describe("the frames of a design", () => {
  it("start with one: the design as it stands, playing forever", () => {
    const d = startAnimation(design());
    expect(framesOf(d)).toHaveLength(1);
    expect(framesOf(d)[0]).toMatchObject({ delay: DEFAULT_DELAY, layers: { a: { x: 0 }, b: { x: 20 } } });
    expect(d.animation?.loop).toBe(0);
    expect(d.animation?.current).toBe(framesOf(d)[0].id);
    // A design without one has no frames, and starting twice changes nothing.
    expect(framesOf(design())).toEqual([]);
    expect(startAnimation(d)).toBe(d);
  });

  it("the current frame follows the layers: an ordinary edit is an edit to that frame", () => {
    let d = startAnimation(design());
    d = edit(d, "a", { x: 12, visible: false });
    expect(framesOf(d)[0].layers.a).toEqual({ x: 12, y: 5, visible: false });
    // Read twice, it is the same object: nothing downstream re-renders for nothing.
    expect(animationOf(d)).toBe(animationOf(d));
  });

  it("adds a frame at the end holding the layers as they are, and makes it current", () => {
    let d = startAnimation(design());
    const first = ids(d)[0];
    d = addFrame(edit(d, "a", { x: 30 }));
    expect(ids(d)).toHaveLength(2);
    expect(ids(d)[0]).toBe(first);
    expect(d.animation?.current).toBe(ids(d)[1]);
    // The move was made on frame 1, before the new frame existed: both have it.
    expect(framesOf(d).map((f) => f.layers.a.x)).toEqual([30, 30]);
    // From here on, edits belong to the new frame only.
    d = edit(d, "a", { x: 60 });
    expect(framesOf(d).map((f) => f.layers.a.x)).toEqual([30, 60]);
    // On a design with no animation, adding a frame starts one.
    expect(framesOf(addFrame(design()))).toHaveLength(1);
  });

  it("selecting a frame stores the one being left and poses the layers as the other has them", () => {
    let d = startAnimation(design());
    d = addFrame(d);
    d = edit(d, "a", { x: 60 });
    d = edit(d, "b", { visible: false });
    const [one, two] = ids(d);
    d = selectFrame(d, one);
    expect(poseOf(d)).toEqual([
      ["a", 0, 5, true],
      ["b", 20, 5, true],
    ]);
    expect(d.animation?.current).toBe(one);
    // Frame 2 kept what was done to it.
    expect(framesOf(d)[1].layers).toEqual({ a: { x: 60, y: 5, visible: true }, b: { x: 20, y: 5, visible: false } });
    d = selectFrame(d, two);
    expect(poseOf(d)).toEqual([
      ["a", 60, 5, true],
      ["b", 20, 5, false],
    ]);
    // Selecting the frame already shown, or one that doesn't exist, changes nothing.
    expect(selectFrame(d, two)).toBe(d);
    expect(selectFrame(d, "nope")).toBe(d);
  });

  it("duplicates a frame right after it, delay and all, and shows the copy", () => {
    let d = startAnimation(design());
    d = addFrame(edit(d, "a", { x: 10 }));
    d = edit(d, "a", { x: 40 });
    const [one, two] = ids(d);
    d = setFrameDelay(d, one, 500);
    d = duplicateFrame(d, one);
    expect(ids(d)).toEqual([one, d.animation?.current, two]);
    expect(framesOf(d).map((f) => [f.delay, f.layers.a.x])).toEqual([
      [500, 10],
      [500, 10],
      [DEFAULT_DELAY, 40],
    ]);
    expect(d.elements[0].x).toBe(10);
  });

  it("reorders frames without touching what they hold or which is current", () => {
    let d = startAnimation(design());
    d = addFrame(edit(d, "a", { x: 10 }));
    d = addFrame(edit(d, "a", { x: 20 }));
    d = edit(d, "a", { x: 30 });
    const [one, two, three] = ids(d);
    d = moveFrame(d, three, 0);
    expect(ids(d)).toEqual([three, one, two]);
    expect(d.animation?.current).toBe(three);
    expect(framesOf(d).map((f) => f.layers.a.x)).toEqual([30, 10, 20]);
    d = moveFrame(d, one, 99);
    expect(ids(d)).toEqual([three, two, one]);
    // Where it already is: nothing to do.
    expect(moveFrame(d, one, 2)).toBe(d);
  });

  it("deleting the current frame shows its neighbour; deleting another leaves the layers alone; deleting the last ends the animation", () => {
    let d = startAnimation(design());
    d = addFrame(edit(d, "a", { x: 10 }));
    d = addFrame(edit(d, "a", { x: 20 }));
    d = edit(d, "a", { x: 30 });
    const [one, two, three] = ids(d);
    d = deleteFrame(d, one);
    expect(ids(d)).toEqual([two, three]);
    expect(d.elements[0].x).toBe(30);
    d = deleteFrame(d, three);
    expect(d.animation?.current).toBe(two);
    expect(d.elements[0].x).toBe(20);
    d = deleteFrame(d, two);
    expect(d.animation).toBeUndefined();
    expect("animation" in d).toBe(false);
    // The layers stay as the last frame had them.
    expect(d.elements[0].x).toBe(20);
  });

  it("sets one frame's delay or every frame's, in steps a GIF can hold", () => {
    let d = addFrame(startAnimation(design()));
    const [one] = ids(d);
    d = setFrameDelay(d, one, 1234);
    expect(framesOf(d).map((f) => f.delay)).toEqual([1230, DEFAULT_DELAY]);
    expect(durationOf(framesOf(d))).toBe(1230 + DEFAULT_DELAY);
    d = setFrameDelay(d, null, 5);
    expect(framesOf(d).map((f) => f.delay)).toEqual([20, 20]);
    expect(setFrameDelay(d, null, 20)).toBe(d);
  });

  it("sets how many times it plays", () => {
    let d = startAnimation(design());
    d = setLoop(d, 3);
    expect(d.animation?.loop).toBe(3);
    expect(setLoop(d, -4).animation?.loop).toBe(0);
    expect(setLoop(d, 3)).toBe(d);
  });

  it("stops at the most frames allowed", () => {
    let d = startAnimation(design());
    for (let i = 0; i < MAX_FRAMES + 5; i += 1) d = addFrame(d);
    expect(framesOf(d)).toHaveLength(MAX_FRAMES);
    expect(duplicateFrame(d, ids(d)[0])).toBe(d);
  });

  it("can be forgotten, leaving the layers as they are", () => {
    const d = edit(addFrame(startAnimation(design())), "a", { x: 44 });
    const plain = clearAnimation(d);
    expect(plain.animation).toBeUndefined();
    expect(plain.elements).toBe(d.elements);
  });

  it("tells frames that look the same from frames that don't", () => {
    let d = startAnimation(design());
    d = addFrame(d);
    d = addFrame(d);
    d = edit(d, "a", { x: 30 });
    const looks = framesOf(d).map((f) => frameLook(d, f));
    expect(looks[0]).toBe(looks[1]);
    expect(looks[2]).not.toBe(looks[0]);
  });

  it("follows its layers to new ids when a design is duplicated", () => {
    const d = edit(addFrame(startAnimation(design())), "a", { x: 30 });
    const anim = remapFrameLayers(animationOf(d)!, new Map([["a", "a2"], ["b", "b2"]]));
    expect(anim.frames.map((f) => Object.keys(f.layers))).toEqual([
      ["a2", "b2"],
      ["a2", "b2"],
    ]);
    expect(anim.frames.map((f) => f.layers.a2.x)).toEqual([0, 30]);
  });
});

describe("an animation read back from a file", () => {
  it("is kept when it is sound", () => {
    const d = edit(addFrame(startAnimation(design())), "a", { x: 30 });
    const stored = JSON.parse(JSON.stringify(animationOf(d)));
    expect(normalizeAnimation(stored)).toEqual(animationOf(d));
  });

  it("is repaired where it isn't: bad frames dropped, delays and loops brought into range, ids made unique", () => {
    const anim = normalizeAnimation({
      current: "missing",
      loop: -3,
      frames: [
        { id: "f", delay: 1, layers: { a: { x: 1, y: 2, visible: true }, bad: { x: "no", y: 0 }, c: { x: 3, y: 4 } } },
        { id: "f", delay: 9e9, layers: {}, groups: { g: false, h: "yes" } },
        { id: "x", delay: 100 },
        "nonsense",
      ],
    });
    expect(anim?.frames).toHaveLength(2);
    expect(anim?.frames[0]).toEqual({ id: "f", delay: 20, layers: { a: { x: 1, y: 2, visible: true }, c: { x: 3, y: 4, visible: true } } });
    expect(anim?.frames[1].id).not.toBe("f");
    expect(anim?.frames[1].delay).toBe(60_000);
    expect(anim?.frames[1].groups).toEqual({ g: false });
    expect(anim?.current).toBe("f");
    expect(anim?.loop).toBe(0);
  });

  it("is nothing at all without frames", () => {
    expect(normalizeAnimation(undefined)).toBeNull();
    expect(normalizeAnimation({ frames: [] })).toBeNull();
    expect(normalizeAnimation({ frames: [{}] })).toBeNull();
  });
});
