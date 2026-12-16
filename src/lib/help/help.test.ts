import { describe, expect, it, vi } from "vitest";
import type { MenuDef } from "../../components/Menu";
import { applyOverrides, defaultKeymap } from "../shortcuts";
import { audienceOf, firstSight, getHelpPrefs, HELP_KEY, normalizeHelpPrefs, setHelpPrefs } from "./prefs";
import { resolveTip } from "./tips";
import { tourSteps } from "./tour";
import { buildHelpIndex, searchHelp } from "./helpIndex";

const store = (items: Record<string, string>) => ({ getItem: (k: string) => items[k] ?? null });

describe("who the help is for", () => {
  it("a browser with nothing of the editor's in it is a new user: aids on, the tour still to offer", () => {
    const prefs = firstSight(store({}));
    expect(prefs).toEqual({ aids: true, invited: false, toured: false, firstRun: true });
    expect(audienceOf(prefs)).toBe("new");
  });

  it("anyone who used the editor before this version is a standard user, and is offered nothing", () => {
    for (const key of ["label-number-generator:state:v1", "label-number-generator:workspace:v1", "label-number-generator:shortcuts:v1"]) {
      const prefs = firstSight(store({ [key]: "{}" }));
      expect(prefs).toEqual({ aids: false, invited: true, toured: false, firstRun: false });
      expect(audienceOf(prefs)).toBe("standard");
    }
  });

  it("blocked storage counts as a user who knows the app, so nothing pops up", () => {
    const prefs = firstSight({ getItem: () => { throw new Error("SecurityError"); } });
    expect(audienceOf(prefs)).toBe("standard");
  });

  it("someone who switches the aids on is aided; a new user is new only until the tour was offered", () => {
    expect(audienceOf({ aids: true, invited: true, toured: false, firstRun: false })).toBe("aided");
    expect(audienceOf({ aids: true, invited: true, toured: false, firstRun: true })).toBe("aided");
    expect(audienceOf({ aids: false, invited: true, toured: true, firstRun: true })).toBe("standard");
  });

  it("decides once, and keeps the answer after the editor has saved settings of its own", () => {
    localStorage.clear();
    expect(getHelpPrefs().firstRun).toBe(true);
    localStorage.setItem("label-number-generator:workspace:v1", "{}");
    expect(getHelpPrefs().firstRun).toBe(true);
    expect(JSON.parse(localStorage.getItem(HELP_KEY) ?? "null")).toMatchObject({ version: 1, firstRun: true, invited: false });
    setHelpPrefs({ invited: true });
    expect(audienceOf(getHelpPrefs())).toBe("aided");
  });

  it("keeps working for the session when storage refuses to save", () => {
    localStorage.clear();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      const first = getHelpPrefs();
      // The same object every time: a store that changed on every read would loop React.
      expect(getHelpPrefs()).toBe(first);
      setHelpPrefs({ aids: false });
      expect(getHelpPrefs().aids).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it("reads back stored preferences, ignoring what isn't one", () => {
    expect(normalizeHelpPrefs(null)).toBeNull();
    expect(normalizeHelpPrefs("x")).toBeNull();
    expect(normalizeHelpPrefs({ aids: "yes", invited: 0 })).toEqual({ aids: false, invited: true, toured: false, firstRun: false });
  });
});

describe("tooltips", () => {
  it("give a tool its name, hint and key, from the keymap in use", () => {
    const tip = resolveTip("tool:brush", defaultKeymap());
    expect(tip).toMatchObject({ title: "Brush tool", keys: ["B"] });
    expect(tip?.body).toMatch(/^Paint on a pixel layer/);
    // The user's own key, the moment it changes.
    expect(resolveTip("tool:brush", applyOverrides({ "tool.brush": ["K"] }))?.keys).toEqual(["K"]);
    expect(resolveTip("tool:brush", applyOverrides({ "tool.brush": [] }))?.keys).toEqual([]);
  });

  it("say where a tool's slot-mates are, with the key that cycles them", () => {
    expect(resolveTip("tool:marquee-rect", defaultKeymap())?.more).toBe("Shift+M or right-click: the other marquee tools");
    expect(resolveTip("tool:marquee-rect", applyOverrides({ "toolCycle.marquee": [] }))?.more).toBe("Right-click: the other marquee tools");
    expect(resolveTip("tool:move", defaultKeymap())?.more).toBeUndefined();
  });

  it("give an action's keys, under the control's own name where it has one", () => {
    expect(resolveTip("action:edit.undo", defaultKeymap())).toMatchObject({ title: "Undo", keys: ["Ctrl+Z"] });
    expect(resolveTip("action:edit.undo", defaultKeymap(), "Undo Move")?.title).toBe("Undo Move");
    expect(resolveTip("action:edit.redo", defaultKeymap())?.keys).toEqual(["Ctrl+Shift+Z", "Ctrl+Y"]);
    expect(resolveTip("action:edit.swapColors", applyOverrides({ "edit.swapColors": ["Alt+X"] }))?.keys).toEqual(["Alt+X"]);
  });

  it("know nothing of an id that isn't one", () => {
    expect(resolveTip("tool:nope", defaultKeymap())).toBeNull();
    expect(resolveTip("action:nope", defaultKeymap())).toBeNull();
    expect(resolveTip("control:nope", defaultKeymap())).toBeNull();
    expect(resolveTip("", defaultKeymap())).toBeNull();
  });
});

describe("the tour", () => {
  it("walks the main areas, in order", () => {
    expect(tourSteps(defaultKeymap()).map((s) => s.id)).toEqual(["welcome", "toolbar", "options", "canvas", "layers", "print", "help"]);
  });

  it("names the keys the user has", () => {
    const toolbar = (k = defaultKeymap()) => tourSteps(k).find((s) => s.id === "toolbar")!.body;
    expect(toolbar()).toContain("Text (T)");
    expect(toolbar(applyOverrides({ "tool.text": ["Y"] }))).toContain("Text (Y)");
    expect(toolbar(applyOverrides({ "tool.text": [] }))).toContain("Text (no key set)");
    expect(tourSteps(defaultKeymap()).find((s) => s.id === "help")!.body).toContain("(F1)");
  });
});

describe("the help index", () => {
  const onSelect = vi.fn();
  const menus: MenuDef[] = [
    {
      label: "Select",
      items: [
        { label: "All", shortcut: "Ctrl+A", onSelect },
        { kind: "separator" },
        { kind: "submenu", label: "Modify", items: [{ label: "Feather…", shortcut: "Shift+F6", onSelect }] },
        { kind: "submenu", label: "Off", disabled: true, items: [{ label: "Unreachable", onSelect }] },
      ],
    },
    { id: "help", label: "Help", items: [{ label: "Help index…", shortcut: "F1", onSelect }, { kind: "heading", label: "Tools" }, { label: "Move tool", onSelect }] },
  ];
  const index = (keymap = defaultKeymap()) => buildHelpIndex({ menus, keymap, setTool: vi.fn() });

  it("holds the topics, every tool, every menu command with its path, and the keyboard-only actions", () => {
    const all = index();
    expect(all.filter((e) => e.kind === "topic").length).toBeGreaterThan(5);
    expect(all.find((e) => e.id === "tool:brush")).toMatchObject({ title: "Brush tool", keys: ["B"] });
    expect(all.find((e) => e.title === "Feather…")).toMatchObject({ kind: "command", path: "Select ▸ Modify", keys: ["Shift+F6"] });
    // Brush size is on no menu: it is listed as a key.
    expect(all.find((e) => e.id === "action:brush.smaller")).toMatchObject({ kind: "key", keys: ["["] });
    // What a menu already lists isn't listed twice.
    expect(all.find((e) => e.id === "action:help.index")).toBeUndefined();
    // The Help menu's list of tools repeats the tools.
    expect(all.filter((e) => e.title === "Move tool").map((e) => e.kind)).toEqual(["tool"]);
    // A command in a disabled submenu can't run.
    expect(all.find((e) => e.title === "Unreachable")?.disabled).toBe(true);
  });

  it("finds by words, best first, every word counting", () => {
    expect(searchHelp(index(), "feather")[0].title).toBe("Feather…");
    expect(searchHelp(index(), "print run")[0]).toMatchObject({ kind: "topic", id: "topic:print" });
    expect(searchHelp(index(), "feather zebra")).toEqual([]);
    expect(searchHelp(index(), "   ")).toEqual([]);
  });

  it("finds what a key does, by the key", () => {
    expect(searchHelp(index(), "shift+f6")[0].title).toBe("Feather…");
    expect(searchHelp(index(), "Shift + F6")[0].title).toBe("Feather…");
  });

  it("shows the user's keys, not the defaults", () => {
    const keymap = applyOverrides({ "tool.brush": ["K"], "brush.smaller": ["Alt+9"] });
    expect(index(keymap).find((e) => e.id === "tool:brush")?.keys).toEqual(["K"]);
    expect(searchHelp(index(keymap), "alt+9")[0].id).toBe("action:brush.smaller");
  });
});
