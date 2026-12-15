import { afterEach, describe, expect, it } from "vitest";
import type { Appearance, ThemeStore } from "./theme";
import {
  ACCENTS,
  BUILTIN_THEMES,
  DEFAULT_APPEARANCE,
  DEFAULT_COMPONENTS,
  MAX_THEMES,
  THEME_KEY,
  accentContrast,
  accentOf,
  activeThemeOf,
  applyTheme,
  contrast,
  deleteTheme,
  loadThemeStore,
  normalizeAppearance,
  normalizeThemeStore,
  patchAppearance,
  readableOn,
  renameTheme,
  sameAppearance,
  saveThemeAs,
  shadeHex,
  switchTheme,
  textOn,
  themeCss,
  themeModified,
  updateActiveTheme,
} from "./theme";

const fresh = (): ThemeStore => normalizeThemeStore(null);
const saved = (store: ThemeStore, name: string, id: string) => {
  const result = saveThemeAs(store, name, id);
  expect(result.error).toBeNull();
  return result.store;
};

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  for (const key of Object.keys(document.documentElement.dataset)) delete document.documentElement.dataset[key];
});

describe("colour", () => {
  it("measures contrast as WCAG does", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 1);
    expect(textOn("#ffe600")).toBe("#0b0f14");
    expect(textOn("#1d2b8f")).toBe("#ffffff");
    expect(textOn("nonsense")).toBe("#ffffff");
  });

  it("moves a colour only as far as it takes to be read", () => {
    expect(readableOn("#4f8ef7", "#000000", 4.5)).toBe("#4f8ef7");
    const lifted = readableOn("#1d2b8f", "#000000", 4.5);
    expect(lifted).not.toBe("#1d2b8f");
    expect(contrast(lifted, "#000000")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lifted, "#000000")).toBeLessThan(6);
    const darkened = readableOn("#ffe600", "#ffffff", 4.5);
    expect(contrast(darkened, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(shadeHex(0)).toBe("#000000");
    expect(shadeHex(50)).toBe("#808080");
    expect(shadeHex(140)).toBe("#ffffff");
  });

  it("keeps every built-in accent clear in every mode it is used as a fill, and lifts a dark one in high contrast", () => {
    for (const accent of ACCENTS) {
      expect(contrast(accent.on, accent.value)).toBeGreaterThanOrEqual(4.5);
      expect(accentContrast({ ...DEFAULT_APPEARANCE, mode: "contrast", accent: accent.key })).toBeGreaterThanOrEqual(4.5);
    }
    const navy: Appearance = { ...DEFAULT_APPEARANCE, mode: "contrast", accent: "custom", customAccent: "#1d2b8f" };
    expect(accentOf(navy).value).not.toBe("#1d2b8f");
    expect(accentContrast(navy)).toBeGreaterThanOrEqual(4.5);
    // In the other modes the pick is the user's: it is used as it is (and flagged where it is chosen).
    expect(accentOf({ ...navy, mode: "dark" }).value).toBe("#1d2b8f");
    expect(accentContrast({ ...navy, mode: "dark" })).toBeLessThan(3);
  });
});

describe("an appearance on the page", () => {
  it("is the default as the stylesheet has it", () => {
    expect(themeCss(DEFAULT_APPEARANCE)).toEqual({
      attrs: { theme: "dark", contrast: "normal", density: "comfortable", canvas: "theme", button: "solid", field: "filled", radio: "filled", slider: "round", highlight: "solid" },
      vars: {
        "--accent": "#4f8ef7",
        "--accent-soft": "rgba(79, 142, 247, 0.16)",
        "--accent-text": "#06121f",
        "--accent-ink": "#4f8ef7",
        "--radius": "7px",
        "--canvas-bg": null,
        "--btn-radius": null,
        "--check-size": "14px",
        "--check-radius": "4px",
        "--switch-radius": "999px",
        "--slider-track": "3px",
        "--focus-width": "2px",
      },
    });
  });

  it("carries every setting", () => {
    const css = themeCss({
      mode: "light",
      accent: "amber",
      density: "compact",
      radius: 0,
      canvas: { style: "shade", shade: 50 },
      components: {
        buttonStyle: "outline",
        buttonShape: "pill",
        fieldStyle: "underline",
        checkSize: "large",
        checkboxShape: "circle",
        radioStyle: "dot",
        switchShape: "square",
        sliderThumb: "bar",
        sliderTrack: "thick",
        highlight: "soft",
        focusRing: 3,
      },
    });
    expect(css.attrs).toEqual({ theme: "light", contrast: "normal", density: "compact", canvas: "shade", button: "outline", field: "underline", radio: "dot", slider: "bar", highlight: "soft" });
    expect(css.vars).toMatchObject({
      "--accent": "#e0a33a",
      "--radius": "0px",
      "--canvas-bg": "#808080",
      "--btn-radius": "999px",
      "--check-size": "17px",
      "--check-radius": "50%",
      "--switch-radius": "4px",
      "--slider-track": "6px",
      "--focus-width": "3px",
    });
    // Amber is too pale to read as text on white: the ink is a darker amber.
    expect(css.vars["--accent-ink"]).not.toBe("#e0a33a");
    expect(contrast(css.vars["--accent-ink"] as string, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("makes high contrast the dark theme taken further, with a heavy focus ring whatever is set", () => {
    const css = themeCss({ ...DEFAULT_APPEARANCE, mode: "contrast", components: { ...DEFAULT_COMPONENTS, focusRing: 1 } });
    expect(css.attrs).toMatchObject({ theme: "dark", contrast: "more" });
    expect(css.vars["--focus-width"]).toBe("3px");
    expect(css.vars["--accent-soft"]).toBe("rgba(79, 142, 247, 0.32)");
  });

  it("is written to the root element, and a shade taken off again", () => {
    const root = document.documentElement;
    applyTheme({ ...DEFAULT_APPEARANCE, mode: "light", density: "compact", canvas: { style: "shade", shade: 100 } });
    expect(root.dataset).toMatchObject({ theme: "light", density: "compact", canvas: "shade" });
    expect(root.style.getPropertyValue("--canvas-bg")).toBe("#ffffff");
    expect(root.style.getPropertyValue("--radius")).toBe("7px");
    applyTheme(DEFAULT_APPEARANCE);
    expect(root.dataset).toMatchObject({ theme: "dark", density: "comfortable", canvas: "theme" });
    expect(root.style.getPropertyValue("--canvas-bg")).toBe("");
  });
});

describe("reading an appearance back", () => {
  it("replaces anything unusable with the default", () => {
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(
      normalizeAppearance({ mode: "sepia", accent: "puce", customAccent: "red", density: "airy", radius: "big", canvas: { style: "stripes", shade: "dark" }, components: { buttonStyle: "3d", focusRing: 9 } })
    ).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance({ radius: 40, canvas: { style: "shade", shade: -5 } })).toMatchObject({ radius: 16, canvas: { style: "shade", shade: 0 } });
    // A custom accent needs its colour.
    expect(normalizeAppearance({ accent: "custom" }).accent).toBe("blue");
    expect(normalizeAppearance({ accent: "custom", customAccent: "#ABCDEF" })).toMatchObject({ accent: "custom", customAccent: "#abcdef" });
  });

  it("carries over what earlier versions saved: mode and accent here, corners and canvas backdrop in the workspace", () => {
    const store = normalizeThemeStore({ mode: "light", accent: "custom", customAccent: "#123456" }, { corners: "round", canvasBackdrop: "checker" });
    expect(store.appearance).toEqual({ ...DEFAULT_APPEARANCE, mode: "light", accent: "custom", customAccent: "#123456", radius: 12, canvas: { style: "checker", shade: 20 } });
    expect(store.themes).toEqual([]);
    expect(store.activeTheme).toBe("light");
    expect(themeModified(store)).toBe(true);

    expect(normalizeThemeStore(null, { corners: "sharp", canvasBackdrop: "light" }).appearance).toMatchObject({ radius: 2, canvas: { style: "shade", shade: 91 } });
    expect(normalizeThemeStore(null, { canvasBackdrop: "dark" }).appearance.canvas).toEqual({ style: "shade", shade: 5 });
    // Once the appearance holds them, the workspace's old values no longer count.
    expect(normalizeThemeStore({ appearance: { ...DEFAULT_APPEARANCE, radius: 4 } }, { corners: "round", canvasBackdrop: "checker" }).appearance).toMatchObject({
      radius: 4,
      canvas: { style: "theme" },
    });
  });

  it("drops saved themes that are damaged, and loads from storage", () => {
    const good = { id: "user:a1", name: "  Mine  ", appearance: { mode: "light", accent: "teal" } };
    const store = normalizeThemeStore({
      appearance: { mode: "light", accent: "teal" },
      activeTheme: "user:a1",
      themes: [good, { id: "dark", name: "Fake", appearance: {} }, { id: "user:a1", name: "Twice" }, { id: "user:b", name: "" }, "x", { id: "bad id", name: "Y" }],
    });
    expect(store.themes).toEqual([{ id: "user:a1", name: "Mine", appearance: { ...DEFAULT_APPEARANCE, mode: "light", accent: "teal" } }]);
    expect(store.activeTheme).toBe("user:a1");
    expect(themeModified(store)).toBe(false);

    expect(loadThemeStore()).toEqual(fresh());
    localStorage.setItem(THEME_KEY, "{not json");
    expect(loadThemeStore()).toEqual(fresh());
    localStorage.setItem(THEME_KEY, JSON.stringify(store));
    expect(loadThemeStore()).toEqual(store);
  });
});

describe("themes", () => {
  it("start as the built-in dark theme, unchanged", () => {
    const store = fresh();
    expect(BUILTIN_THEMES.map((t) => t.name)).toEqual(["Dark", "Light", "High contrast"]);
    expect(activeThemeOf(store).id).toBe("dark");
    expect(themeModified(store)).toBe(false);
  });

  it("count a change as a change, unless it lands exactly on another theme", () => {
    let store = patchAppearance(fresh(), { accent: "rose" });
    expect(store.activeTheme).toBe("dark");
    expect(themeModified(store)).toBe(true);
    // Light with a rose accent is no theme…
    store = patchAppearance(store, { mode: "light" });
    expect(store.activeTheme).toBe("dark");
    // …with the blue back, it is Light.
    store = patchAppearance(store, { accent: "blue" });
    expect(store.activeTheme).toBe("light");
    expect(themeModified(store)).toBe(false);
    // Choosing a mode from an untouched theme lands on that mode's theme.
    store = patchAppearance(store, { mode: "contrast" });
    expect(store.activeTheme).toBe("contrast");
    expect(themeModified(store)).toBe(false);
    // A custom colour that isn't in use is not part of the look.
    expect(sameAppearance(DEFAULT_APPEARANCE, { ...DEFAULT_APPEARANCE, customAccent: "#123456" })).toBe(true);
    expect(sameAppearance(DEFAULT_APPEARANCE, { ...DEFAULT_APPEARANCE, accent: "custom", customAccent: "#123456" })).toBe(false);
  });

  it("are saved under a name, switched between, kept up to date, renamed and deleted", () => {
    let store = patchAppearance(fresh(), { accent: "teal", density: "compact", canvas: { style: "shade", shade: 30 } });
    store = saved(store, "  Workshop ", "user:w");
    expect(store.themes).toEqual([{ id: "user:w", name: "Workshop", appearance: store.appearance }]);
    expect(store.activeTheme).toBe("user:w");
    expect(themeModified(store)).toBe(false);

    // Switching away and back brings every setting with it.
    store = switchTheme(store, "contrast");
    expect(store.appearance).toMatchObject({ mode: "contrast", accent: "blue", density: "comfortable", canvas: { style: "theme" } });
    expect(themeCss(store.appearance).vars["--focus-width"]).toBe("3px");
    store = switchTheme(store, "user:w");
    expect(store.appearance).toMatchObject({ mode: "dark", accent: "teal", density: "compact", canvas: { style: "shade", shade: 30 } });
    expect(switchTheme(store, "user:nope")).toBe(store);

    // A change is the look's until it is saved into the theme.
    store = patchAppearance(store, { radius: 2 });
    expect(themeModified(store)).toBe(true);
    expect(store.themes[0].appearance.radius).toBe(7);
    expect(switchTheme(store, "user:w").appearance.radius).toBe(7);
    store = updateActiveTheme(store);
    expect(store.themes[0].appearance.radius).toBe(2);
    expect(themeModified(store)).toBe(false);
    // The built-in ones can't be overwritten.
    const onDark = patchAppearance(switchTheme(store, "dark"), { radius: 9 });
    expect(updateActiveTheme(onDark)).toBe(onDark);

    expect(renameTheme(store, "user:w", "Bench").store.themes[0].name).toBe("Bench");
    expect(renameTheme(store, "user:w", "workshop").error).toBeNull();
    expect(renameTheme(store, "user:gone", "X").error).toMatch(/no longer there/);

    // Deleting leaves the look alone.
    const gone = deleteTheme(store, "user:w");
    expect(gone.themes).toEqual([]);
    expect(gone.appearance).toEqual(store.appearance);
    expect(gone.activeTheme).toBe("dark");
    expect(themeModified(gone)).toBe(true);
    expect(deleteTheme(store, "dark")).toBe(store);
  });

  it("keeps the user's custom colour when switching to a theme that has none of its own", () => {
    let store = patchAppearance(fresh(), { accent: "custom", customAccent: "#aa33cc" });
    store = saved(store, "Purple", "user:p");
    store = switchTheme(store, "light");
    expect(store.appearance).toMatchObject({ accent: "blue", customAccent: "#aa33cc" });
    expect(themeModified(store)).toBe(false);
    expect(switchTheme(store, "user:p").appearance).toMatchObject({ accent: "custom", customAccent: "#aa33cc" });
  });

  it("refuses a name that is empty, too long or taken", () => {
    const store = saved(fresh(), "Mine", "user:m");
    expect(saveThemeAs(store, "   ").error).toMatch(/Give the theme a name/);
    expect(saveThemeAs(store, "x".repeat(41)).error).toMatch(/up to 40/);
    expect(saveThemeAs(store, "mine").error).toMatch(/already a theme called “Mine”/);
    expect(saveThemeAs(store, "DARK").error).toMatch(/built-in theme/);
    expect(saveThemeAs(store, "mine").store).toBe(store);
    let full = fresh();
    for (let i = 0; i < MAX_THEMES; i += 1) full = saved(full, `Theme ${i}`, `user:t${i}`);
    expect(saveThemeAs(full, "One more").error).toMatch(/up to 50/);
  });
});
