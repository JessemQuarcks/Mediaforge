import { describe, expect, it } from "vitest";
import type { CurvePoint, LabelDesign, LabelElement, ShapeElement } from "../../types";
import { createBlankDesign, createElement } from "../defaults";
import { normalizeDesign } from "../storage";
import { convertColorMode, galleryAllowed } from "../colorMode";
import { BUILTIN_CONDITIONS } from "../color/press";
import { addInk, assignSpot, newInk, removeInk, usedInks } from "../spots/inks";
import { devicenTransform, mixTransform, pdfParts } from "../export/files";
import { separatedNames } from "../export/plan";
import {
  duotonePlan,
  interleave,
  inksAt,
  platesFor,
  processChannels,
  processDesign,
  processInksOf,
  separateDuotone,
  simulatePlates,
  spotDesign,
} from "../spots/plates";
import {
  DUOTONE_PRESETS,
  LINEAR_CURVE,
  activeDuotone,
  addDuotoneInk,
  applyDuotonePreset,
  curveLut,
  darknessOf,
  duotoneFilter,
  duotoneInks,
  duotoneTypeLabel,
  duotoneUsesInk,
  enterDuotone,
  isDuotone,
  matchingPreset,
  normalizeCurve,
  normalizeDuotone,
  toneColor,
  toneTable,
  withDuotoneInks,
  withInkCount,
  withoutDuotoneLook,
} from "./model";
import { liftedInkLayers } from "./lift";

const condition = BUILTIN_CONDITIONS.find((c) => c.space === "cmyk")!;
const settings = { intent: "relative" as const, blackPoint: true, paper: false };

const preset = (id: string) => DUOTONE_PRESETS.find((p) => p.id === id)!;

/** A label in Duotone mode: black and a warm red, as the first preset gives them. */
const duo = (id = "warm-red"): LabelDesign => {
  const design = applyDuotonePreset(createBlankDesign("Jar"), preset(id));
  return { ...design, ...enterDuotone(design) };
};

describe("an ink's curve", () => {
  it("is kept in order and in range, and starts at bare paper", () => {
    expect(normalizeCurve([[255, 300], [128, 90.4], [128, 10], [-5, 40], ["x", 1], null])).toEqual([[0, 0], [128, 90], [255, 255]]);
    // Ink on white paper would print where the duotone is knocked out: the first point is pinned.
    expect(normalizeCurve([[0, 80], [255, 200]])).toEqual([[0, 0], [255, 200]]);
    expect(normalizeCurve([[40, 80]])).toEqual([[0, 0], [40, 80]]);
    expect(normalizeCurve("nope")).toEqual([[0, 0], [255, 255]]);
    expect(normalizeCurve(Array.from({ length: 40 }, (_, i) => [i * 6, i * 6]))).toHaveLength(14);
  });

  it("is a table of ink for every darkness", () => {
    const straight = curveLut(LINEAR_CURVE);
    expect([straight[0], straight[64], straight[128], straight[255]]).toEqual([0, 64, 128, 255]);
    const held: CurvePoint[] = [[0, 0], [128, 40], [255, 200]];
    const lut = curveLut(held);
    expect(lut[0]).toBe(0);
    expect(lut[128]).toBe(40);
    expect(lut[255]).toBe(200);
    // Between the points it is a smooth curve, not steps.
    expect(lut[64]).toBeGreaterThan(0);
    expect(lut[64]).toBeLessThan(40);
  });

  it("reads a pixel's darkness by its luma, transparency as paper", () => {
    expect(darknessOf(255, 255, 255)).toBe(0);
    expect(darknessOf(0, 0, 0)).toBe(255);
    expect(darknessOf(0, 0, 0, 0)).toBe(0);
    expect(darknessOf(255, 0, 0)).toBe(Math.round(255 - 0.299 * 255));
    expect(darknessOf(0, 0, 0, 128)).toBe(128);
  });
});

describe("a duotone's inks", () => {
  it("come from a preset: process inks as they are, spot inks added to the design by name", () => {
    const design = applyDuotonePreset(createBlankDesign("Jar"), preset("warm-red"));
    expect(design.spotInks).toHaveLength(1);
    expect(design.spotInks![0]).toMatchObject({ name: "Warm Red", color: "#d9482b", kind: "spot" });
    expect(design.duotone!.inks).toEqual([
      { process: "black", curve: preset("warm-red").inks[0].curve },
      { inkId: design.spotInks![0].id, curve: preset("warm-red").inks[1].curve },
    ]);
    // The preset sets the duotone up; the mode is another matter.
    expect(isDuotone(design)).toBe(false);
    expect(matchingPreset(design)?.id).toBe("warm-red");

    // The design's own ink of that name is used rather than a second one made.
    const again = applyDuotonePreset(applyDuotonePreset(design, preset("sepia")), preset("warm-red"));
    expect(again.spotInks!.map((i) => i.name)).toEqual(["Warm Red", "Sepia Brown"]);
    expect(again.duotone!.inks[1].inkId).toBe(design.spotInks![0].id);
  });

  it("cover one to four inks, each preset valid and with paper left bare", () => {
    expect(DUOTONE_PRESETS.map((p) => p.inks.length).sort()).toEqual([1, 2, 2, 2, 2, 2, 2, 3, 3, 4]);
    expect(new Set(DUOTONE_PRESETS.map((p) => p.id)).size).toBe(DUOTONE_PRESETS.length);
    for (const p of DUOTONE_PRESETS) {
      const inks = duotoneInks(applyDuotonePreset(createBlankDesign("Jar"), p));
      expect(inks).toHaveLength(p.inks.length);
      for (const ink of inks) expect(ink.lut[0]).toBe(0);
      // Paper is white, and the darkest grey is dark.
      expect(toneColor(inks, 0)).toEqual([1, 1, 1]);
      const [r, g, b] = toneColor(inks, 255);
      expect(0.299 * r + 0.587 * g + 0.114 * b).toBeLessThan(0.45);
    }
    expect([1, 2, 3, 4].map(duotoneTypeLabel)).toEqual(["Monotone", "Duotone", "Tritone", "Quadtone"]);
  });

  it("are resolved with their plate's name, each ink once, four at most", () => {
    const design = duo();
    const [black, red] = duotoneInks(design);
    expect(black).toMatchObject({ process: "black", key: "process:black", name: "Black", kind: "process" });
    expect(red).toMatchObject({ key: "spot:warm red", name: "Warm Red", kind: "spot", screen: [0xd9, 0x48, 0x2b] });
    // The same ink twice, an ink that isn't the design's, and a fifth are not kept.
    const many = withDuotoneInks(design, [
      ...design.duotone!.inks,
      { process: "black", curve: LINEAR_CURVE },
      { inkId: "gone", curve: LINEAR_CURVE },
      { process: "cyan", curve: LINEAR_CURVE },
      { process: "magenta", curve: LINEAR_CURVE },
      { process: "yellow", curve: LINEAR_CURVE },
    ]);
    expect(duotoneInks(many).map((i) => i.key)).toEqual(["process:black", "spot:warm red", "process:cyan", "process:magenta"]);
    // With nothing left, there is no duotone.
    expect(withDuotoneInks(design, [{ inkId: "gone", curve: LINEAR_CURVE }]).duotone).toBeUndefined();
  });

  it("grow and shrink with the type: black first, then new spot inks of the design", () => {
    const mono = withInkCount(applyDuotonePreset(createBlankDesign("Jar"), preset("cyanotype")), 1);
    expect(duotoneInks(mono).map((i) => i.key)).toEqual(["spot:prussian blue"]);
    const two = addDuotoneInk(mono);
    expect(duotoneInks(two).map((i) => i.key)).toEqual(["process:black", "spot:prussian blue"]);
    const four = withInkCount(two, 4);
    expect(duotoneInks(four)).toHaveLength(4);
    expect(four.spotInks).toHaveLength(3);
    expect(new Set(four.spotInks!.map((i) => i.name.toLowerCase())).size).toBe(3);
    expect(addDuotoneInk(four)).toBe(four);
    expect(duotoneInks(withInkCount(four, 2)).map((i) => i.key)).toEqual(["process:black", "spot:prussian blue"]);
  });

  it("show on screen as the plates laid over each other", () => {
    const inks = duotoneInks(duo());
    expect(toneColor(inks, 0)).toEqual([1, 1, 1]);
    // Mid grey: some black and more red — warmer than a neutral grey.
    const [r, g, b] = toneColor(inks, 128);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThanOrEqual(b - 0.02);
    const table = toneTable(inks);
    expect(table).toHaveLength(768);
    expect([...table.slice(765)]).toEqual([255, 255, 255]);
    expect(table[0]).toBeLessThan(60);
    const filter = duotoneFilter("lbl:1-duotone", inks);
    expect(filter).toMatch(/^<filter id="lbl_1-duotone" [^>]*color-interpolation-filters="sRGB">/);
    expect(filter).toContain('values="0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0 0 0 1 0"');
    // Each channel's table runs from the darkest tone to paper white.
    const red = /<feFuncR type="table" tableValues="([^"]+)"/.exec(filter)![1].split(" ").map(Number);
    expect(red).toHaveLength(65);
    expect(red[64]).toBe(1);
    expect(red[0]).toBeLessThan(0.3);
  });
});

describe("Duotone mode", () => {
  it("is entered with the design's duotone, or a black monotone when it has none", () => {
    const plain = createBlankDesign("Jar");
    const patch = convertColorMode(plain, { model: "duotone", depth: 8 });
    expect(patch.colorMode).toEqual({ model: "duotone", depth: 8 });
    expect(patch.duotone).toEqual({ inks: [{ process: "black", curve: [[0, 0], [255, 255]] }] });
    // Leaving the mode keeps the duotone, so going back brings it back.
    const design = duo();
    const left = { ...design, ...convertColorMode(design, { model: "rgb", depth: 8 }) };
    expect(left.colorMode).toBeUndefined();
    expect(left.duotone).toEqual(design.duotone);
    expect(activeDuotone(left)).toBeNull();
    expect({ ...left, ...convertColorMode(left, { model: "duotone", depth: 8 }) }.duotone).toEqual(design.duotone);
    // The Filter Gallery runs in it, as in Grayscale.
    expect(galleryAllowed({ model: "duotone", depth: 8 })).toBe(true);
    expect(galleryAllowed({ model: "duotone", depth: 16 })).toBe(false);
  });

  it("counts its spot inks as used, and says which it prints in", () => {
    const design = duo();
    const red = design.spotInks![0];
    expect(usedInks(design).map((i) => i.name)).toEqual(["Warm Red"]);
    expect(duotoneUsesInk(design, red.id)).toBe(true);
    // Out of the mode the ink is the design's, but nothing prints in it.
    const { colorMode: _mode, ...rgb } = design;
    void _mode;
    expect(usedInks(rgb)).toEqual([]);
    expect(duotoneUsesInk(rgb as LabelDesign, red.id)).toBe(false);
  });

  it("goes on without an ink that is removed, and is Grayscale when none is left", () => {
    const design = duo();
    const without = removeInk(design, design.spotInks![0].id);
    expect(without.duotone).toEqual({ inks: [design.duotone!.inks[0]] });
    expect(without.colorMode?.model).toBe("duotone");
    const blue = { ...applyDuotonePreset(createBlankDesign("Jar"), preset("cyanotype")), colorMode: { model: "duotone" as const, depth: 8 as const } };
    const gone = removeInk(blue, blue.spotInks![0].id);
    expect(gone.duotone).toBeUndefined();
    expect(gone.colorMode).toEqual({ model: "grayscale", depth: 8 });
  });

  it("is saved and read back, dropping what it can't print in", () => {
    const design = duo();
    const back = normalizeDesign(JSON.parse(JSON.stringify(design)))!;
    expect(back.colorMode).toEqual({ model: "duotone", depth: 8 });
    expect(back.duotone).toEqual(design.duotone);
    expect(duotoneInks(back).map((i) => i.name)).toEqual(["Black", "Warm Red"]);

    const broken = normalizeDesign({ ...JSON.parse(JSON.stringify(design)), duotone: { inks: [{ inkId: "nowhere", curve: [[0, 0], [255, 255]] }, { process: "teal" }, 7] } })!;
    expect(broken.duotone).toBeUndefined();
    expect(broken.colorMode).toEqual({ model: "grayscale", depth: 8 });
    expect(normalizeDuotone({ inks: [{ process: "black", curve: [[0, 50], [300, 9]] }] }, [])).toEqual({ inks: [{ process: "black", curve: [[0, 0], [255, 9]] }] });
    // A design without one is unchanged.
    expect(normalizeDesign(JSON.parse(JSON.stringify(createBlankDesign("Plain"))))!.duotone).toBeUndefined();
  });
});

describe("a duotone's plates", () => {
  const shape = (design: LabelDesign, patch: Partial<ShapeElement> = {}): ShapeElement => ({ ...(createElement("shape", design) as ShapeElement), fill: "#336699", ...patch });

  it("are its own inks' and no others: black and one spot ink make two", () => {
    const design = duo();
    expect(processInksOf([design])).toEqual(["black"]);
    const plates = platesFor(usedInks(design), condition, settings, processInksOf([design]));
    expect(plates.map((p) => p.name)).toEqual(["Black", "Warm Red"]);
    expect(plates[0].alternate).toEqual([0, 0, 0, 1]);
    expect(processChannels(plates)).toEqual([3]);
    // Two spot inks and no black: no process plate at all.
    const spotOnly = duo("navy-orange");
    expect(processInksOf([spotOnly])).toEqual([]);
    expect(platesFor(usedInks(spotOnly), condition, settings, processInksOf([spotOnly])).map((p) => p.name)).toEqual(["Navy", "Orange"]);
    // Beside a design in process colour, all four are needed; and nothing changes for designs that are not duotones.
    expect(processInksOf([design, createBlankDesign("Other")])).toEqual(["cyan", "magenta", "yellow", "black"]);
    expect(platesFor([], condition, settings).map((p) => p.name)).toEqual(["Cyan", "Magenta", "Yellow", "Black"]);
    // A separated export is a file for each of them.
    expect(separatedNames({ file: "jar.png", pages: ["jar.png"] }, plates.map((p) => p.name), "png").pages).toEqual(["jar-Black.png", "jar-Warm Red.png"]);
  });

  it("are drawn from the design in its own colours, not from the look of the inks", () => {
    const design = duo();
    expect(processDesign(design).colorMode).toBeUndefined();
    expect(spotDesign(design, "warm red").colorMode).toBeUndefined();
    expect(withoutDuotoneLook(design).duotone).toEqual(design.duotone);
    const grey = { ...createBlankDesign("Grey"), colorMode: { model: "grayscale" as const, depth: 8 as const } };
    expect(processDesign(grey)).toBe(grey);
  });

  it("take each pixel's darkness through each ink's curve", () => {
    const design = duo();
    const plates = platesFor(usedInks(design), condition, settings, processInksOf([design]));
    const plan = duotonePlan(design, plates)!;
    expect(plan.process.map((p) => p.channel)).toEqual([3]);
    expect(plan.spots.map((s) => s.plate)).toEqual([0]);
    expect(duotonePlan(createBlankDesign("Plain"), plates)).toBeNull();

    // White, mid grey, black, and a see-through black: paper shows through.
    const rgba = new Uint8ClampedArray([255, 255, 255, 255, 128, 128, 128, 255, 0, 0, 0, 255, 0, 0, 0, 0]);
    const cmyk = new Uint8Array(16);
    const spots = [new Uint8Array(4)];
    separateDuotone(rgba, plan, cmyk, spots);
    const [black, red] = duotoneInks(design);
    const mid = darknessOf(128, 128, 128);
    expect([...cmyk]).toEqual([0, 0, 0, 0, 0, 0, 0, black.lut[mid], 0, 0, 0, 255, 0, 0, 0, 0]);
    expect([...spots[0]]).toEqual([0, red.lut[mid], red.lut[255], 0]);
    // The red carries the midtones, the black the shadows.
    expect(red.lut[mid]).toBeGreaterThan(black.lut[mid]);
    // Not a drop of cyan, magenta or yellow anywhere.
    for (let p = 0; p < 4; p += 1) expect(cmyk[p * 4] + cmyk[p * 4 + 1] + cmyk[p * 4 + 2]).toBe(0);
    expect(inksAt({ cmyk, spots }, plates, 2)).toEqual([100, Math.round((red.lut[255] / 255) * 100)]);
  });

  it("share a plate with a layer put in one of their inks: the plate keeps whichever is more", () => {
    let design = duo();
    const box = shape(design, { name: "Logo" });
    design = assignSpot({ ...design, elements: [box] }, [box.id], "layer", design.spotInks![0].id);
    const plates = platesFor(usedInks(design), condition, settings, processInksOf([design]));
    const plan = duotonePlan(design, plates)!;
    // The layer is knocked out of the picture the duotone is made from (white there), and solid on the ink's own plate.
    expect((processDesign(design).elements[0] as LabelElement).layerStyle?.colorOverlay?.color).toBe("#ffffff");
    const rgba = new Uint8ClampedArray([255, 255, 255, 255, 128, 128, 128, 255]);
    const cmyk = new Uint8Array(8);
    const spots = [new Uint8Array([255, 10])];
    separateDuotone(rgba, plan, cmyk, spots);
    expect(spots[0][0]).toBe(255);
    expect(spots[0][1]).toBe(duotoneInks(design)[1].lut[darknessOf(128, 128, 128)]);
  });

  it("are interleaved and shown by ink, whichever process plates there are", () => {
    const cmyk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const spot = new Uint8Array([9, 10]);
    expect([...interleave(cmyk, [spot])]).toEqual([1, 2, 3, 4, 9, 5, 6, 7, 8, 10]);
    expect([...interleave(cmyk, [spot], [3])]).toEqual([4, 9, 8, 10]);
    expect([...interleave(cmyk, [spot], [])]).toEqual([9, 10]);

    const design = duo();
    const plates = platesFor(usedInks(design), condition, settings, processInksOf([design]));
    const px = { cmyk: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]), spots: [new Uint8Array([0, 255])] };
    const all = simulatePlates(px, plates, new Set(plates.map((p) => p.id)), null);
    // Solid black is black; solid red is the ink's colour.
    expect([...all.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    expect([...all.slice(4, 8)]).toEqual([0xd9, 0x48, 0x2b, 255]);
    // The black plate switched off: found by its ink, though it is the first of two plates and not the fourth of six.
    const noBlack = simulatePlates(px, plates, new Set(["spot:warm red"]), null);
    expect([...noBlack.slice(0, 4)]).toEqual([255, 255, 255, 255]);
  });
});

describe("a duotone in a PDF of pictures", () => {
  const red = { name: "Warm Red", alternate: [0, 0.8, 0.9, 0.05] as [number, number, number, number] };
  const text = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  const join = (parts: Uint8Array[]) => parts.reduce((all, p) => new Uint8Array([...all, ...p]), new Uint8Array());
  const page = { width: 2, height: 1, widthMm: 20, heightMm: 10 };

  /** Runs a PostScript calculator function (FunctionType 4) the way a PDF reader does: what it leaves on the stack. */
  const run = (code: string, inputs: number[]): number[] => {
    const tokens = code.match(/[{}]|[^\s{}]+/g)!;
    const parse = (at: number): [unknown[], number] => {
      const out: unknown[] = [];
      while (at < tokens.length) {
        const t = tokens[at++];
        if (t === "{") {
          const [inner, next] = parse(at);
          out.push(inner);
          at = next;
        } else if (t === "}") return [out, at];
        else out.push(t);
      }
      return [out, at];
    };
    const stack: unknown[] = [...inputs];
    const num = () => stack.pop() as number;
    const exec = (proc: unknown[]) => {
      for (const op of proc) {
        if (Array.isArray(op)) stack.push(op);
        else if (/^-?[\d.]+$/.test(op as string)) stack.push(Number(op));
        else if (op === "index") {
          const depth = num();
          stack.push(stack[stack.length - 1 - depth]);
        }
        else if (op === "mul") stack.push(num() * num());
        else if (op === "add") stack.push(num() + num());
        else if (op === "dup") stack.push(stack[stack.length - 1]);
        else if (op === "pop") stack.pop();
        else if (op === "gt") {
          const b = num();
          stack.push(num() > b);
        } else if (op === "if") {
          const body = stack.pop() as unknown[];
          if (stack.pop()) exec(body);
        } else if (op === "roll") {
          const by = num();
          const n = num();
          const top = stack.splice(stack.length - n);
          for (let k = 0; k < by; k += 1) top.unshift(top.pop());
          stack.push(...top);
        } else throw new Error(`unknown operator ${String(op)}`);
      }
    };
    exec(parse(0)[0][0] as unknown[]);
    return stack as number[];
  };

  it("mixes any set of inks into the process colour that stands in for them", () => {
    const code = mixTransform([[0, 0, 0, 1], red.alternate]);
    // Black and half red: K from the black and the red's own share, M and Y from the red.
    const out = run(code, [0.5, 0.5]);
    expect(out).toHaveLength(4);
    expect(out[0]).toBe(0);
    expect(out[1]).toBeCloseTo(0.4, 6);
    expect(out[2]).toBeCloseTo(0.45, 6);
    expect(out[3]).toBeCloseTo(0.525, 6);
    // No ink is no colour; more than full is full.
    expect(run(code, [0, 0])).toEqual([0, 0, 0, 0]);
    expect(run(code, [1, 1])[3]).toBe(1);
    expect(run(mixTransform([]), [])).toEqual([0, 0, 0, 0]);
    expect(run(mixTransform([red.alternate, [1, 0, 0, 0], [0, 0, 0, 1]]), [1, 0.25, 0.5])).toEqual([0.25, 0.8, 0.9, 0.55]);
    // With all four process inks the transform is the one it always was.
    expect(devicenTransform([red], [0, 1, 2, 3])).toBe(devicenTransform([red]));
    expect(devicenTransform([red], [3])).toBe(code);
  });

  it("is a DeviceN picture of its inks alone: black and the spot, two bytes a pixel", () => {
    const body = text(join(pdfParts([{ ...page, devicen: new Uint8Array(4).fill(0x44), inks: [red], process: [3] }], { condition: { identifier: "FOGRA39", info: "x", registered: true } }) as Uint8Array[]));
    expect(body.startsWith("%PDF-1.6\n")).toBe(true);
    expect(body).toContain(
      "/ColorSpace [/DeviceN [/Black /Warm#20Red] /DeviceCMYK 6 0 R << /Subtype /NChannel /Colorants << /Warm#20Red [/Separation /Warm#20Red /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.8 0.9 0.05] /N 1 >>] >> " +
        "/Process << /ColorSpace /DeviceCMYK /Components [/Cyan /Magenta /Yellow /Black] >> >>]"
    );
    // The tint transform takes the two inks.
    expect(body).toMatch(/6 0 obj\n<< \/FunctionType 4 \/Domain \[0 1 0 1\] \/Range \[0 1 0 1 0 1 0 1\] \/Length \d+ >>/);
    expect(body).not.toMatch(/\/DeviceN \[[^\]]*\/Cyan/);

    // Spot inks alone: no process space to name.
    const spots = text(join(pdfParts([{ ...page, devicen: new Uint8Array(2), inks: [red], process: [] }]) as Uint8Array[]));
    expect(spots).toContain("/ColorSpace [/DeviceN [/Warm#20Red] /DeviceCMYK 6 0 R << /Subtype /NChannel /Colorants << /Warm#20Red");
    expect(spots).not.toContain("/Process");
    // A picture in all four is written as before.
    const full = text(join(pdfParts([{ ...page, devicen: new Uint8Array(10), inks: [red] }]) as Uint8Array[]));
    expect(full).toContain("/DeviceN [/Cyan /Magenta /Yellow /Black /Warm#20Red]");
    expect(full).toMatch(/\/Domain \[0 1 0 1 0 1 0 1 0 1\]/);
  });
});

describe("spot inks beside a duotone, on the canvas", () => {
  const box = (design: LabelDesign, id: string, x: number): ShapeElement => ({ ...(createElement("shape", design) as ShapeElement), id, name: id, x, y: 5, width: 20, height: 20, rotation: 0 });

  it("are drawn over the look, in their own ink, where nothing inside the look covers them", () => {
    let design = duo();
    const red = design.spotInks![0].id;
    design = { ...design, elements: [box(design, "photo", 0), box(design, "logo", 40), box(design, "under", 70), box(design, "over", 75)] };
    design = assignSpot(design, ["logo", "under"], "layer", red);
    // The logo is clear; the other is under a layer that the look still has to reach.
    expect([...liftedInkLayers(design)]).toEqual(["logo"]);
    // Covered only by another lifted layer, it still steps out: the two keep their order.
    const both = assignSpot(design, ["over"], "layer", red);
    expect([...liftedInkLayers(both)].sort()).toEqual(["logo", "over", "under"]);
    // Only a whole layer in an ink, only while it shows, and only in the mode.
    expect(liftedInkLayers(assignSpot(assignSpot(design, ["logo"], "layer", null), ["logo"], "fill", red)).size).toBe(0);
    expect(liftedInkLayers({ ...design, elements: design.elements.map((e) => (e.id === "logo" ? { ...e, visible: false } : e)) }).size).toBe(0);
    expect(liftedInkLayers({ ...design, elements: design.elements.map((e) => (e.id === "logo" ? { ...e, layerStyle: { blendMode: "multiply" } } : e)) as LabelElement[] }).size).toBe(0);
    const { colorMode: _mode, ...rgb } = design;
    void _mode;
    expect(liftedInkLayers(rgb as LabelDesign).size).toBe(0);
  });
});

describe("spot inks beside a duotone", () => {
  it("keep their own plates: a varnish over a duotone is a third plate", () => {
    let design = duo();
    const varnish = newInk(design, "varnish");
    design = addInk(design, varnish);
    const box = { ...(createElement("shape", design) as ShapeElement), name: "Gloss" };
    design = assignSpot({ ...design, elements: [box] }, [box.id], "layer", varnish.id);
    const plates = platesFor(usedInks(design), condition, settings, processInksOf([design]));
    expect(plates.map((p) => p.name)).toEqual(["Black", "Warm Red", "Varnish"]);
    expect(duotonePlan(design, plates)!.spots.map((s) => s.plate)).toEqual([0]);
  });
});
