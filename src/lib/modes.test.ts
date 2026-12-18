import { describe, expect, it } from "vitest";
import type { MenuEntry } from "../components/Menu";
import { TOOLS } from "./tools";
import type { EditMode } from "./modes";
import { EDIT_MODES, MAIN_MODES, MODE_WORKSPACE, forMode, homeMode, modeTools, toolInMode } from "./modes";
import { defaultWorkspace, layoutOf, normalizeWorkspace } from "./workspace";
import { presetById, switchMode, workspaceLayout } from "./workspaces";

const item = (label: string, modes?: EditMode[]): MenuEntry => ({ label, onSelect: () => {}, ...(modes ? { modes } : {}) });
const sep: MenuEntry = { kind: "separator" };
const labels = (entries: MenuEntry[]): string[] =>
  entries.map((e) => (e.kind === "separator" ? "—" : e.kind === "heading" ? `#${e.label}` : e.kind === "submenu" ? `${e.label}>[${labels(e.items).join(",")}]` : e.label));

describe("the tools of each mode", () => {
  it("gives each mode its own tools, and All tools every one of them", () => {
    expect([...modeTools("pixel")]).toEqual(expect.arrayContaining(["move", "marquee-rect", "lasso-poly", "magic-wand", "brush", "eraser", "gradient", "paint-bucket", "crop"]));
    expect(toolInMode("pen", "pixel")).toBe(false);
    expect(toolInMode("text", "pixel")).toBe(false);
    expect(toolInMode("clone-stamp", "pixel")).toBe(false);

    expect([...modeTools("vector")]).toEqual(expect.arrayContaining(["text", "number", "barcode", "shape", "pen", "curvature-pen", "add-anchor", "path-select", "direct-select", "measure", "note"]));
    expect(toolInMode("brush", "vector")).toBe(false);
    expect(toolInMode("marquee-rect", "vector")).toBe(false);

    expect([...modeTools("retouch")]).toEqual(expect.arrayContaining(["spot-heal", "remove", "clone-stamp", "dodge", "burn", "sponge", "brush", "eraser", "quick-select"]));
    expect(toolInMode("pen", "retouch")).toBe(false);
    expect(toolInMode("gradient", "retouch")).toBe(false);

    for (const t of TOOLS) expect(toolInMode(t.id, "all")).toBe(true);
    // Every tool has a main mode of its own: nothing is left to All tools alone.
    for (const t of TOOLS) expect(MAIN_MODES.some((m) => toolInMode(t.id, m))).toBe(true);
  });

  it("knows a tool's own mode, for the borrowed tool's way back", () => {
    expect(homeMode("brush")).toBe("pixel");
    expect(homeMode("pen")).toBe("vector");
    expect(homeMode("clone-stamp")).toBe("retouch");
    expect(homeMode("move")).toBe("pixel");
  });
});

describe("menus by mode", () => {
  const menu: MenuEntry[] = [
    item("Undo"),
    sep,
    item("Fill", ["pixel", "retouch"]),
    item("Define pattern", ["pixel"]),
    sep,
    { kind: "heading", label: "Generative" },
    item("Generative fill", ["pixel", "retouch"]),
    sep,
    item("Find", ["vector"]),
    { kind: "submenu", label: "New", items: [item("Text", ["vector"]), item("Pixel layer", ["pixel"])] },
    { kind: "submenu", label: "Shapes", items: [item("Combine", ["vector"])] },
  ];

  it("keeps a mode's entries and those of every mode, and tidies what is left", () => {
    expect(labels(forMode(menu, "vector"))).toEqual(["Undo", "—", "Find", "New>[Text]", "Shapes>[Combine]"]);
    expect(labels(forMode(menu, "pixel"))).toEqual(["Undo", "—", "Fill", "Define pattern", "—", "#Generative", "Generative fill", "—", "New>[Pixel layer]"]);
    expect(labels(forMode(menu, "retouch"))).toEqual(["Undo", "—", "Fill", "—", "#Generative", "Generative fill"]);
    expect(forMode(menu, "all")).toBe(menu);
  });
});

describe("panels by mode", () => {
  it("lays a mode out by its own workspace the first time, and remembers each mode's arrangement", () => {
    const start = { ...defaultWorkspace(), mode: "vector" as const };
    const pixel = switchMode(start, "pixel");
    expect(pixel.mode).toBe("pixel");
    expect(pixel.activeWorkspace).toBe(MODE_WORKSPACE.pixel);
    expect(layoutOf(pixel)).toEqual(layoutOf({ ...defaultWorkspace(), ...workspaceLayout(pixel, MODE_WORKSPACE.pixel)! }));
    // Where Vector's panels were is kept.
    expect(pixel.modeLayouts.vector?.layout).toEqual(layoutOf(start));

    // Change Pixel's arrangement, go to Retouch and back: Pixel comes back as it was left.
    const changed = { ...pixel, panels: { ...pixel.panels, navigator: { ...pixel.panels.navigator, visible: false } } };
    const retouch = switchMode(changed, "retouch");
    expect(retouch.activeWorkspace).toBe("retouching");
    const back = switchMode(retouch, "pixel");
    expect(back.panels.navigator.visible).toBe(false);
    expect(back.activeWorkspace).toBe(MODE_WORKSPACE.pixel);
    // Choosing the mode already in use changes nothing.
    expect(switchMode(back, "pixel")).toBe(back);
  });

  it("has a workspace preset for every mode", () => {
    for (const m of EDIT_MODES) expect(presetById(MODE_WORKSPACE[m])).not.toBeNull();
  });

  it("reads the mode and each mode's arrangement back, falling back on anything broken", () => {
    const stored = switchMode({ ...defaultWorkspace(), mode: "vector" }, "retouch");
    const read = normalizeWorkspace(JSON.parse(JSON.stringify(stored)));
    expect(read.mode).toBe("retouch");
    expect(read.modeLayouts.vector?.layout).toEqual(stored.modeLayouts.vector?.layout);
    const broken = normalizeWorkspace({ mode: "sculpt", modeLayouts: { pixel: "x", vector: { layout: 3, workspace: "../../etc" } } });
    // A workspace from before modes is arranged for everything; the editor moves it into its first mode on opening.
    expect(broken.mode).toBe("all");
    expect(broken.modeLayouts.pixel).toBeUndefined();
    expect(broken.modeLayouts.vector?.workspace).toBe("essentials");
  });
});
