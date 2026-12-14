import { describe, expect, it } from "vitest";
import type { LabelElement } from "../../types";
import type { ActionDef, ActionStep, StepOp } from "../actions/model";
import { BUILT_IN_ACTIONS } from "../actions/model";
import { coverage } from "../selection/mask";
import { docPixels, imageDoc } from "./process";
import { playAction, PlayError, runOp } from "./player";
import type { BatchDoc } from "./player";

const PX_PER_MM = 300 / 25.4;
const doc = () => imageDoc("photo", "data:image/png;base64,AAAA", { width: 1200, height: 600 });
const step = (label: string, ...ops: StepOp[]): ActionStep => ({ id: label, label, enabled: true, ops });
const action = (...steps: ActionStep[]): ActionDef => ({ id: "a", name: "Test", steps, created: 0 });
const ok = async (d: BatchDoc, op: StepOp): Promise<BatchDoc> => {
  const out = await runOp(d, op);
  if (typeof out === "string") throw new Error(out);
  return out;
};
const layer = (d: BatchDoc, i = 0) => d.design.elements[i];

describe("the document a picture becomes", () => {
  it("is one selected image layer exactly the size of its pixels", () => {
    const d = doc();
    expect(d.design.elements).toHaveLength(1);
    expect(layer(d)).toMatchObject({ type: "image", name: "photo", x: 0, y: 0, fit: "fill" });
    expect(d.selectedIds).toEqual([layer(d).id]);
    expect(d.design.width).toBeCloseTo(1200 / PX_PER_MM);
    expect(d.design.background).toBe("transparent");
    // …and comes back out at the pixels it went in with.
    expect(docPixels(d.design)).toEqual({ width: 1200, height: 600 });
  });
});

describe("steps on a picture", () => {
  it("edits the selected layer", async () => {
    const d = await ok(doc(), { op: "editLayers", target: { kind: "selected" }, layerType: "image", patch: { set: { opacity: 60 }, merge: {}, remove: [] } });
    expect(layer(d).opacity).toBe(60);
  });

  it("scales and turns it about its centre", async () => {
    const before = doc();
    const d = await ok(before, { op: "editLayers", target: { kind: "selected" }, layerType: "image", transform: { sx: 0.5, sy: 0.5, dx: 0, dy: 0, rotate: 90 } });
    expect(layer(d).width).toBeCloseTo(layer(before).width / 2, 2);
    expect(layer(d).rotation).toBe(90);
    expect(layer(d).x + layer(d).width / 2).toBeCloseTo(before.design.width / 2, 2);
  });

  it("adds an adjustment layer over the whole picture, above it, and selects it", async () => {
    const before = doc();
    const d = await playAction(before, BUILT_IN_ACTIONS.find((a) => a.id === "builtin:black-white")!);
    expect(d.design.elements.map((e) => e.type)).toEqual(["image", "adjustment"]);
    // Whatever size the design it was recorded on was.
    expect(layer(d, 1)).toMatchObject({ x: 0, y: 0, width: before.design.width, height: before.design.height });
    expect(d.selectedIds).toEqual([layer(d, 1).id]);
    // The document passed in is untouched.
    expect(before.design.elements).toHaveLength(1);
  });

  it("the built-in layer style applies to a picture", async () => {
    const d = await playAction(doc(), BUILT_IN_ACTIONS.find((a) => a.id === "builtin:soft-shadow")!);
    expect(layer(d).layerStyle?.dropShadow).toMatchObject({ opacity: 35 });
  });

  it("duplicates, selects by name, deletes and reorders", async () => {
    let d = await ok(doc(), { op: "command", command: { type: "duplicateLayers" } });
    expect(d.design.elements).toHaveLength(2);
    expect(d.selectedIds).toEqual([layer(d, 1).id]);
    d = await ok(d, { op: "command", command: { type: "arrange", to: "back" } });
    expect(d.design.elements[0].id).toBe(d.selectedIds[0]);
    d = await ok(d, { op: "selectLayers", layers: ["photo"], groups: [] });
    d = await ok(d, { op: "deleteLayers", target: { kind: "selected" } });
    expect(d.design.elements).toHaveLength(1);
    expect(d.selectedIds).toEqual([]);
  });

  it("groups and ungroups", async () => {
    let d = await ok(doc(), { op: "command", command: { type: "groupLayers" } });
    expect(d.design.groups).toHaveLength(1);
    expect(d.selectedIds).toEqual([d.design.groups![0].id]);
    d = await ok(d, { op: "command", command: { type: "ungroupLayers" } });
    expect(d.design.groups).toBeUndefined();
    expect(d.selectedIds).toEqual([layer(d).id]);
  });

  it("aligns to the picture", async () => {
    let d = await ok(doc(), { op: "editLayers", target: { kind: "selected" }, layerType: "image", transform: { sx: 0.5, sy: 0.5, dx: 10, dy: 5, rotate: 0 } });
    d = await ok(d, { op: "command", command: { type: "align", alignment: "left", target: "canvas" } });
    expect(layer(d).x).toBe(0);
    d = await ok(d, { op: "command", command: { type: "align", alignment: "center", target: "canvas" } });
    expect(layer(d).x + layer(d).width / 2).toBeCloseTo(d.design.width / 2, 2);
    expect(layer(d).y + layer(d).height / 2).toBeCloseTo(d.design.height / 2, 2);
  });

  it("changes the document, and the output follows its size", async () => {
    const d = await ok(doc(), { op: "setDocument", patch: { width: 600 / PX_PER_MM, background: "#ff0000" } });
    expect(docPixels(d.design)).toEqual({ width: 600, height: 600 });
    expect(d.design.background).toBe("#ff0000");
  });

  it("makes, combines, inverts and drops pixel selections", async () => {
    let d = await ok(doc(), { op: "command", command: { type: "selectAll" } });
    expect(coverage(d.selection!)).toBeCloseTo(1, 2);
    const half = { x: 0, y: 0, width: d.design.width / 2, height: d.design.height };
    d = await ok(d, { op: "command", command: { type: "selectShape", shape: "rect", rect: half, mode: "new" } });
    expect(coverage(d.selection!)).toBeCloseTo(0.5, 1);
    d = await ok(d, { op: "command", command: { type: "invertSelection" } });
    expect(coverage(d.selection!)).toBeCloseTo(0.5, 1);
    d = await ok(d, { op: "command", command: { type: "selectShape", shape: "rect", rect: half, mode: "add" } });
    expect(coverage(d.selection!)).toBeCloseTo(1, 1);
    d = await ok(d, { op: "command", command: { type: "deselect" } });
    expect(d.selection).toBeNull();
  });

  it("changes the colour mode", async () => {
    const d = await ok(doc(), { op: "command", command: { type: "colorMode", mode: { model: "grayscale", depth: 8 } } });
    expect(d.design.colorMode).toEqual({ model: "grayscale", depth: 8 });
  });

  it("refuses what can't apply, in words", async () => {
    const none = { ...doc(), selectedIds: [] };
    expect(await runOp(none, { op: "editLayers", target: { kind: "selected" }, layerType: "image", patch: { set: { opacity: 5 }, merge: {}, remove: [] } })).toMatch(/needs a selected layer/);
    expect(await runOp(doc(), { op: "selectLayers", layers: ["Logo"], groups: [] })).toMatch(/no layer called “Logo”/);
    expect(await runOp(doc(), { op: "command", command: { type: "modifySelection", modify: "feather", amount: 1 } })).toMatch(/pixel selection/);
    expect(await runOp(doc(), { op: "command", command: { type: "deleteMask" } })).toMatch(/no layer mask/);
    expect(await runOp(doc(), { op: "command", command: { type: "fill", settings: {} as never } })).toMatch(/batch/);
    // A step for another kind of layer.
    expect(
      await runOp(doc(), { op: "editLayers", target: { kind: "selected" }, layerType: "text", patch: { set: { text: "Hi" } as Partial<LabelElement>, merge: {}, remove: [] } })
    ).toMatch(/text layer’s settings/);
  });
});

describe("playing an action", () => {
  it("plays the steps that are switched on, in order, and reports each", async () => {
    const heard: string[] = [];
    const a = action(
      step("Opacity", { op: "editLayers", target: { kind: "selected" }, layerType: "image", patch: { set: { opacity: 40 }, merge: {}, remove: [] } }),
      { ...step("Skipped", { op: "editLayers", target: { kind: "selected" }, layerType: "image", patch: { set: { opacity: 1 }, merge: {}, remove: [] } }), enabled: false },
      step("Brush Tool", { op: "unsupported", reason: "a brush stroke can’t be replayed" }),
      step("Duplicate", { op: "command", command: { type: "duplicateLayers" } })
    );
    const d = await playAction(doc(), a, { onStep: (i, total, label) => heard.push(`${i + 1}/${total} ${label}`) });
    expect(heard).toEqual(["1/2 Opacity", "2/2 Duplicate"]);
    expect(d.design.elements.map((e) => e.opacity)).toEqual([40, 40]);
  });

  it("stops at the step that can't apply and says which", async () => {
    const a = action(
      step("Opacity", { op: "editLayers", target: { kind: "selected" }, layerType: "image", patch: { set: { opacity: 40 }, merge: {}, remove: [] } }),
      step("Select Logo", { op: "selectLayers", layers: ["Logo"], groups: [] })
    );
    const error = await playAction(doc(), a).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlayError);
    expect((error as Error).message).toBe("Step 2, “Select Logo”: there is no layer called “Logo” in “photo”.");
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(playAction(doc(), BUILT_IN_ACTIONS[0], { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});
