import { describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, PrintData } from "../../types";
import type { Vec3 } from "./spaces";
import { parseHex, srgbToLab } from "./spaces";
import { DEFICIENCIES, contrastRatio, deltaE2000, simulate, visionSim } from "./cvd";
import type { VisionIssue } from "./visionCheck";
import { LIMITS, READABLE_CONTRAST, checkVision, normalizeColorVision, replaceDataColor } from "./visionCheck";
import { BUILTIN_CONDITIONS } from "./press";
import { proofColor } from "./proof";
import { toHex } from "./spaces";
import { normalizeDesign } from "../storage";

/* ---------- a label to check ---------- */

const NO_BORDER = { style: "none", width: 0, color: "#000000", radius: 0 } as const;
let n = 0;
const shape = (name: string, fill: string, patch: Partial<Record<string, unknown>> = {}): LabelElement =>
  ({ id: `${name}-${(n += 1)}`, type: "shape", name, x: 5 + n * 12, y: 10, width: 10, height: 10, rotation: 0, visible: true, shape: "ellipse", fill, border: { ...NO_BORDER }, ...patch }) as LabelElement;
const text = (name: string, color: string, patch: Partial<Record<string, unknown>> = {}, size = 10): LabelElement =>
  ({
    id: `${name}-${(n += 1)}`,
    type: "text",
    name,
    x: 5,
    y: 5,
    width: 30,
    height: 8,
    rotation: 0,
    visible: true,
    text: name,
    typography: { fontFamily: "Arial", fontSize: size, fontWeight: 400, italic: false, underline: false, color, align: "left", verticalAlign: "top", letterSpacing: 0, lineHeight: 1.2, textTransform: "none" },
    ...patch,
  }) as LabelElement;
const panel = (name: string, fill: string, patch: Partial<Record<string, unknown>> = {}) => shape(name, fill, { shape: "rectangle", x: 0, y: 0, width: 60, height: 30, ...patch });
const design = (elements: LabelElement[], patch: Partial<LabelDesign> = {}): LabelDesign =>
  ({ id: "d", name: "D", width: 100, height: 60, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, fonts: [], elements, ...patch }) as LabelDesign;
const check = (d: LabelDesign, patch: Partial<Parameters<typeof checkVision>[1]> = {}) => checkVision(d, { severity: 1, ...patch });

const seen = (d: (typeof DEFICIENCIES)[number], hex: string) => {
  const c = simulate(visionSim(d), parseHex(hex) as Vec3);
  return { lab: srgbToLab(c[0], c[1], c[2]), rgb: c };
};
const dE = (a: string, b: string) => deltaE2000(srgbToLab(...(parseHex(a) as Vec3)), srgbToLab(...(parseHex(b) as Vec3)));

/** A fix's colour told apart from `others` by every viewer, by the kind's margin. */
const separates = (issue: VisionIssue, others: string[]) => {
  const fix = issue.fix!;
  for (const d of DEFICIENCIES) {
    for (const o of others) {
      expect(deltaE2000(seen(d, fix.to).lab, seen(d, o).lab)).toBeGreaterThanOrEqual(LIMITS[issue.kind].fixed - 1e-9);
      if (issue.kind === "text") expect(contrastRatio(seen(d, fix.to).rgb, seen(d, o).rgb)).toBeGreaterThanOrEqual(READABLE_CONTRAST - 1e-9);
    }
  }
};

describe("the colour vision check", () => {
  describe("colour-coded layers", () => {
    it("flags traffic-light badges whose red and green a deuteranope can't tell apart", () => {
      const d = design([shape("Stop", "#d62728"), shape("Caution", "#ffb000"), shape("Go", "#2ca02c")]);
      const issues = check(d);
      expect(issues).toHaveLength(1);
      const [issue] = issues;
      expect(issue).toMatchObject({ kind: "coded", a: "#2ca02c", b: "#d62728", id: "coded:#2ca02c:#d62728" });
      expect(issue.layers.map((l) => l.name).sort()).toEqual(["Go", "Stop"]);
      expect(issue.normal).toBeGreaterThan(60);
      expect(issue.clashes[0].vision).toBe("deuteranopia");
      expect(issue.clashes[0].delta).toBeLessThan(LIMITS.coded.close);
      // The fix changes one of the two, a little for everyone, and separates it from both others for all three viewers.
      expect(issue.fix).not.toBeNull();
      expect(["#2ca02c", "#d62728"]).toContain(issue.fix!.from);
      expect(issue.fix!.where).toBe("design");
      expect(dE(issue.fix!.from, issue.fix!.to)).toBeLessThan(25);
      separates(issue, ["#2ca02c", "#d62728", "#ffb000"].filter((c) => c !== issue.fix!.from));
    });

    it("leaves a palette made for colour-blind viewers alone (Okabe & Ito) — and finds its one blue–yellow weakness", () => {
      expect(check(design([shape("Blue", "#0072b2"), shape("Orange", "#e69f00"), shape("Green", "#009e73"), shape("Vermilion", "#d55e00")]))).toEqual([]);
      // The palette was made for the red–green deficiencies: its reddish purple and orange come close for tritanopes.
      const issues = check(design([shape("Orange", "#e69f00"), shape("Purple", "#cc79a7")]));
      expect(issues.map((i) => [i.a, i.b, i.clashes.map((c) => c.vision)])).toEqual([["#cc79a7", "#e69f00", ["tritanopia"]]]);
    });

    it("only compares layers that are alike: shapes of one kind and size, type of one face and size", () => {
      // The same red and green, but a big circle and a small square: not a code.
      expect(check(design([shape("Big", "#d62728", { width: 30, height: 30 }), shape("Small", "#2ca02c", { shape: "rectangle", width: 8, height: 8 })]))).toEqual([]);
      // Type of different sizes: a heading and body text, not a code.
      expect(check(design([text("Heading", "#c0392b", { y: 2 }, 18), text("Body", "#5a7d2a", { y: 20 }, 9)]))).toEqual([]);
      // Type of one size in those two colours is.
      const same = check(design([text("Allergen", "#c0392b", { y: 2 }), text("Other", "#5a7d2a", { y: 20 })]));
      expect(same.map((i) => i.kind)).toEqual(["coded"]);
    });

    it("leaves out hidden layers, and a shape that is the label's background", () => {
      expect(check(design([shape("Stop", "#d62728"), shape("Go", "#2ca02c", { visible: false })]))).toEqual([]);
      expect(check(design([panel("Back", "#d62728", { width: 100, height: 60 }), panel("Back too", "#2ca02c", { width: 95, height: 58 })]))).toEqual([]);
    });

    it("says which viewers, worst first, and whether they look the same or are just hard to tell apart", () => {
      // Protanopes all but merge a bright red with a dark olive; deuteranopes tell them apart.
      const [issue] = check(design([shape("A", "#e74c3c"), shape("B", "#556b2f")]));
      expect(issue.clashes.map((c) => c.vision)).toEqual(["protanopia"]);
      expect(issue.level).toBe("same");
      expect(issue.clashes[0].a).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe("type on what is behind it", () => {
    it("flags red type on a green panel, and moves the type rather than the panel", () => {
      const d = design([panel("Panel", "#2e7d32"), text("Warning", "#d32f2f", { x: 5, y: 10 })]);
      const issues = check(d);
      expect(issues).toHaveLength(1);
      const [issue] = issues;
      expect(issue).toMatchObject({ kind: "text", a: "#d32f2f", b: "#2e7d32", id: "text:#d32f2f:#2e7d32" });
      expect(issue.layers.map((l) => l.name)).toEqual(["Warning", "Panel"]);
      expect(issue.contrast!.worst).toBeLessThan(READABLE_CONTRAST);
      expect(issue.fix!.from).toBe("#d32f2f");
      separates(issue, ["#2e7d32"]);
    });

    it("leaves type that keeps its contrast, whatever its hue", () => {
      expect(check(design([text("Body", "#111111")]))).toEqual([]);
      expect(check(design([panel("Badge", "#c62828"), text("Hot", "#ffffff", { x: 5, y: 10 })]))).toEqual([]);
    });

    it("works out what is behind the type: see-through layers mixed, the label's background last", () => {
      // A half see-through red panel on a maroon label: what the type sits on is the mix of the two.
      const d = design([panel("Tint", "#ff0000", { opacity: 50 }), text("Words", "#5a7d2a", { x: 5, y: 10 })], { background: "#800000" });
      const [issue] = check(d);
      expect(issue).toMatchObject({ kind: "text", a: "#5a7d2a", b: "#c00000" });
      expect(issue.layers.map((l) => l.name)).toEqual(["Words", "Tint"]);
      // No panel: the label's background.
      expect(check(design([text("Words", "#5a7d2a")], { background: "#c0392b" }))[0]).toMatchObject({ kind: "text", a: "#5a7d2a", b: "#c0392b" });
    });

    it("says nothing of type on a picture, a gradient, a blend mode, a mask or under an adjustment", () => {
      const red = "#d32f2f";
      const picture = { id: "pic", type: "image", name: "Photo", x: 0, y: 0, width: 60, height: 30, rotation: 0, visible: true, src: "data:image/png;base64,AA==", fit: "fill" } as LabelElement;
      const adjustment = { id: "adj", type: "adjustment", name: "Curves", x: 0, y: 0, width: 100, height: 60, rotation: 0, visible: true, adjustment: { kind: "invert" } } as LabelElement;
      for (const under of [
        [picture],
        [panel("Panel", "#2e7d32", { layerStyle: { blendMode: "multiply" } })],
        [panel("Panel", "#2e7d32", { mask: { src: "data:image/png;base64,AA==", pxWidth: 1, pxHeight: 1, enabled: true } })],
        [panel("Panel", "#2e7d32"), adjustment],
      ]) {
        expect(check(design([...under, text("Words", red, { x: 5, y: 10 })])).filter((i) => i.kind === "text")).toEqual([]);
      }
      expect(check(design([text("Words", "#5a7d2a")], { background: "linear-gradient(red, blue)" }))).toEqual([]);
    });
  });

  describe("colours the data chooses", () => {
    const data = (rules: string[], extra: Partial<PrintData> = {}, column?: number): PrintData => ({
      fileName: "f.csv",
      designId: "d",
      columns: ["kind", "colour"],
      rows: [["organic", "#c0392b"], ["regular", "#5a7d2a"]],
      mapping: {},
      bindings: [{ id: "b", layerId: "dot", property: "color", ...(column !== undefined ? { column } : {}), rules: rules.map((result, i) => ({ id: `r${i}`, column: 0, op: "is", value: `v${i}`, result })) }],
      ...extra,
    });
    const dot = () => ({ ...shape("Dot", "#999999"), id: "dot" }) as LabelElement;

    it("flags a layer coloured green for one kind of record and red for another", () => {
      const issues = check(design([dot()]), { data: data(["green", "red"]) });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ kind: "data", a: "#008000", b: "#ff0000", layers: [{ id: "dot", name: "Dot" }] });
      // A colour seen alone on each label has to be recognisable by itself: the bar is higher than side by side.
      expect(LIMITS.data.close).toBeGreaterThan(LIMITS.coded.close);
      expect(issues[0].fix!.where).toBe("data");
      separates(issues[0], [issues[0].fix!.from === "#008000" ? "#ff0000" : "#008000", "#999999"]);
    });

    it("leaves colours a colour-blind viewer can tell apart, and data meant for another design", () => {
      expect(check(design([dot()]), { data: data(["#0072b2", "#e69f00"]) })).toEqual([]);
      expect(check(design([dot()]), { data: { ...data(["green", "red"]), designId: "other" } })).toEqual([]);
    });

    it("reads colours written in the file's cells too — and offers no fix for what only the file says", () => {
      const issues = check(design([dot()]), { data: data([], {}, 1) });
      const pair = issues.find((i) => i.a === "#5a7d2a" && i.b === "#c0392b");
      expect(pair).toMatchObject({ kind: "data", fix: null, fromCells: true });
    });

    it("swaps a colour in the rules, the fallback and single-record overrides — not in the cells", () => {
      const before = data(["green", "red"], { overrides: { "0": { "dot:color": "#ff0000", "dot:text": "#ff0000" } } });
      before.bindings![0].otherwise = "RED";
      const after = replaceDataColor(before, ["dot"], "#ff0000", "#b30000");
      expect(after.bindings![0].rules.map((r) => r.result)).toEqual(["green", "#b30000"]);
      expect(after.bindings![0].otherwise).toBe("#b30000");
      expect(after.overrides!["0"]).toEqual({ "dot:color": "#b30000", "dot:text": "#ff0000" });
      expect(after.rows).toBe(before.rows);
      // Nothing to swap: the same data back.
      expect(replaceDataColor(before, ["dot"], "#123456", "#654321")).toBe(before);
      expect(replaceDataColor(before, ["elsewhere"], "#ff0000", "#b30000")).toBe(before);
    });
  });

  it("checks the milder forms at the severity asked for: fewer findings as it goes down", () => {
    const d = design([shape("Stop", "#d62728"), shape("Go", "#2ca02c"), shape("A", "#e74c3c"), shape("B", "#556b2f")]);
    const count = (severity: number) => check(d, { severity }).length;
    expect(count(1)).toBeGreaterThan(0);
    expect(count(0.3)).toBeLessThanOrEqual(count(1));
    expect(count(0)).toBe(0);
  });

  it("compares colours as printed when proofing", () => {
    const [coated] = BUILTIN_CONDITIONS;
    const printed = (hex: string) => toHex(proofColor(coated, { intent: "relative", blackPoint: true, paper: false }, parseHex(hex) as Vec3).rgb);
    // Two vivid greens a screen shows apart; coated stock prints them about the same.
    const d = design([shape("A", "#00ff00"), shape("B", "#00d26a")]);
    expect(dE("#00ff00", "#00d26a")).toBeGreaterThan(dE(printed("#00ff00"), printed("#00d26a")));
    const onScreen = check(d);
    const inPrint = check(d, { printed, printKey: "coated" });
    expect(inPrint).not.toBe(onScreen);
    for (const issue of inPrint) expect(issue.normal).toBeCloseTo(dE(printed(issue.a), printed(issue.b)), 6);
  });

  it("leaves out what was ignored, and keeps results for the same design", () => {
    const d = design([shape("Stop", "#d62728"), shape("Go", "#2ca02c")]);
    const first = check(d);
    expect(check(d)).toBe(first);
    expect(check(d, { ignored: ["coded:#2ca02c:#d62728"] })).toEqual([]);
  });

  it("keeps in a saved design only well-formed ignored findings", () => {
    expect(normalizeColorVision(null)).toBeNull();
    expect(normalizeColorVision({ ignored: [] })).toBeNull();
    expect(normalizeColorVision({ ignored: ["coded:#2ca02c:#d62728", "coded:#2ca02c:#d62728", "text:#111111:#ffffff", "<script>", 5, "data:#zzzzzz:#000000"] })).toEqual({
      ignored: ["coded:#2ca02c:#d62728", "text:#111111:#ffffff"],
    });
    const saved = normalizeDesign({ ...design([]), colorVision: { ignored: ["coded:#2ca02c:#d62728"] } });
    expect(saved?.colorVision).toEqual({ ignored: ["coded:#2ca02c:#d62728"] });
    expect(normalizeDesign(design([]))?.colorVision).toBeUndefined();
  });
});
