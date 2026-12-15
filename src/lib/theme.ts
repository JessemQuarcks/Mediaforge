/**
 * How the editor looks: light, dark or high contrast, the accent colour, how
 * tightly things are packed, the corner radius, what is behind the label on
 * the canvas, and how the standard controls (buttons, fields, checkboxes,
 * radio buttons, switches, sliders, menus) are drawn.
 *
 * All of it is one `Appearance`, applied to the page as CSS variables and
 * `data-` attributes on the root element — so a change shows at once, with
 * nothing re-rendered — and an appearance can be saved under a name as a
 * theme. Kept apart from label designs and from the workspace, so importing a
 * design or resetting the panels never alters it.
 *
 * The LABEL ITSELF is never themed: it is print artwork.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { tr } from "../i18n";

export type ThemeMode = "dark" | "light" | "contrast";
export type Density = "comfortable" | "compact";

export interface Accent {
  key: string;
  label: string;
  /** Base colour, used for highlights, rings and primary buttons. */
  value: string;
  /** Text colour that sits legibly on `value`. */
  on: string;
}

/**
 * Accent choices. Each is checked to read clearly on the dark surfaces; `on`
 * is the text colour that meets contrast when used as a button fill.
 */
export const ACCENTS: Accent[] = [
  { key: "blue", get label() { return tr("common.blue"); }, value: "#4f8ef7", on: "#06121f" },
  { key: "violet", get label() { return tr("common.violet"); }, value: "#9b7cf6", on: "#120a24" },
  { key: "teal", get label() { return tr("theme.teal"); }, value: "#2fb8a6", on: "#04201c" },
  { key: "lime", get label() { return tr("theme.lime"); }, value: "#86bf3f", on: "#0d1904" },
  { key: "amber", get label() { return tr("theme.amber"); }, value: "#e0a33a", on: "#1e1303" },
  { key: "rose", get label() { return tr("theme.rose"); }, value: "#f2708c", on: "#260810" },
];

/** What is behind the label on the canvas. */
export interface CanvasBackground {
  /** The theme's own canvas colour, a grey of the user's choosing, or a checkerboard. */
  style: "theme" | "shade" | "checker";
  /** The grey, 0 (black) – 100 (white). Kept while another style is in use. */
  shade: number;
}

/** How the standard controls are drawn. */
export interface ComponentPrefs {
  /** The main button of a dialog or bar: filled with the accent, tinted with it, or outlined in it. */
  buttonStyle: "solid" | "soft" | "outline";
  /** Buttons follow the corner radius, or are fully rounded. */
  buttonShape: "corners" | "pill";
  /** Text fields and dropdowns: a filled box, an outlined one, or a line underneath. */
  fieldStyle: "filled" | "outline" | "underline";
  /** Checkboxes and radio buttons. */
  checkSize: "small" | "medium" | "large";
  checkboxShape: "square" | "rounded" | "circle";
  /** A selected radio button: filled with the accent, or an accent dot in a ring. */
  radioStyle: "filled" | "dot";
  switchShape: "pill" | "square";
  sliderThumb: "round" | "square" | "bar";
  sliderTrack: "thin" | "thick";
  /** The row under the pointer in a menu, and the chosen option of a segmented control. */
  highlight: "solid" | "soft";
  /** The keyboard focus ring, in pixels. */
  focusRing: 1 | 2 | 3;
}

export interface Appearance {
  mode: ThemeMode;
  /** A key from ACCENTS, or "custom" to use `customAccent`. */
  accent: string;
  /** #rrggbb picked by the user; only used when `accent` is "custom". */
  customAccent?: string;
  density: Density;
  /** Corner radius of controls and panels, in pixels. */
  radius: number;
  canvas: CanvasBackground;
  components: ComponentPrefs;
}

export const DEFAULT_COMPONENTS: ComponentPrefs = {
  buttonStyle: "solid",
  buttonShape: "corners",
  fieldStyle: "filled",
  checkSize: "medium",
  checkboxShape: "rounded",
  radioStyle: "filled",
  switchShape: "pill",
  sliderThumb: "round",
  sliderTrack: "thin",
  highlight: "solid",
  focusRing: 2,
};

export const MAX_RADIUS = 16;
export const DEFAULT_RADIUS = 7;

export const DEFAULT_APPEARANCE: Appearance = {
  mode: "dark",
  accent: "blue",
  density: "comfortable",
  radius: DEFAULT_RADIUS,
  canvas: { style: "theme", shade: 20 },
  components: DEFAULT_COMPONENTS,
};

/* -------------------------------------------------------------------------
 * Colour
 * ---------------------------------------------------------------------- */

const HEX = /^#[0-9a-f]{6}$/i;

const channels = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.trim().slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** WCAG relative luminance of a #rrggbb colour, 0–1. */
export const luminance = (hex: string): number => {
  if (!HEX.test(hex.trim())) return 0;
  const [r, g, b] = channels(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two colours, 1–21. */
export const contrast = (a: string, b: string): number => {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

/** Dark or light text, whichever reads better on `hex`. */
export const textOn = (hex: string): string => (HEX.test(hex.trim()) && luminance(hex) > 0.4 ? "#0b0f14" : "#ffffff");

const mix = (hex: string, toward: string, t: number): string => {
  const a = channels(hex);
  const b = channels(toward);
  return `#${a.map((c, i) => Math.round(c + (b[i] - c) * t).toString(16).padStart(2, "0")).join("")}`;
};

/**
 * `hex`, moved toward white or black (whichever is away from `background`)
 * just far enough to reach `ratio` against it. A colour already there comes
 * back unchanged.
 */
export const readableOn = (hex: string, background: string, ratio: number): string => {
  if (!HEX.test(hex.trim()) || contrast(hex, background) >= ratio) return hex;
  const toward = luminance(background) > 0.4 ? "#000000" : "#ffffff";
  for (let t = 0.05; t < 1; t += 0.05) {
    const moved = mix(hex, toward, t);
    if (contrast(moved, background) >= ratio) return moved;
  }
  return toward;
};

export const findAccent = (key: string, custom?: string): Accent => {
  if (key === "custom" && custom && HEX.test(custom)) {
    return { key: "custom", label: tr("common.custom"), value: custom, on: textOn(custom) };
  }
  return ACCENTS.find((a) => a.key === key) ?? ACCENTS[0];
};

/** Each mode's panel surface, as index.css has it: what the accent has to be seen against. */
export const MODE_SURFACE: Record<ThemeMode, string> = { dark: "#151a21", light: "#ffffff", contrast: "#000000" };
/** Each mode's own canvas colour (index.css's --canvas-bg). */
const MODE_CANVAS: Record<ThemeMode, string> = { dark: "#0a0d11", light: "#d7dbe2", contrast: "#000000" };

/** A grey from black (0) to white (100), as #rrggbb. */
export const shadeHex = (shade: number): string => {
  const v = Math.round((Math.min(100, Math.max(0, shade)) / 100) * 255)
    .toString(16)
    .padStart(2, "0");
  return `#${v}${v}${v}`;
};

/** The accent as it is used: in high contrast it is brought up to 4.5 : 1 against black. */
export const accentOf = (a: Pick<Appearance, "mode" | "accent" | "customAccent">): Accent => {
  const picked = findAccent(a.accent, a.customAccent);
  if (a.mode !== "contrast") return picked;
  const value = readableOn(picked.value, MODE_SURFACE.contrast, 4.5);
  return value === picked.value ? picked : { ...picked, value, on: textOn(value) };
};

/** Below this against the panels, an accent is hard to pick out (WCAG's floor for controls). */
export const ACCENT_MIN_CONTRAST = 3;

/** How well the chosen accent shows against this appearance's panels. */
export const accentContrast = (a: Appearance): number => contrast(accentOf(a).value, MODE_SURFACE[a.mode]);

/** Two colours that stand for an appearance in a list: its panels and its accent. */
export const themeSwatch = (a: Appearance): { surface: string; accent: string; canvas: string } => ({
  surface: MODE_SURFACE[a.mode],
  accent: accentOf(a).value,
  canvas: a.canvas.style === "shade" ? shadeHex(a.canvas.shade) : a.canvas.style === "checker" ? "#d9dce1" : MODE_CANVAS[a.mode],
});

/* -------------------------------------------------------------------------
 * Onto the page
 * ---------------------------------------------------------------------- */

const rgbOf = (hex: string) => channels(hex).join(", ");

const CHECK_SIZE: Record<ComponentPrefs["checkSize"], string> = { small: "12px", medium: "14px", large: "17px" };
const CHECK_RADIUS: Record<ComponentPrefs["checkboxShape"], string> = { square: "1px", rounded: "4px", circle: "50%" };

export interface ThemeCss {
  /** `data-` attributes for the root element (without the prefix). */
  attrs: Record<string, string>;
  /** CSS variables for the root element; null removes one, leaving the stylesheet's value. */
  vars: Record<string, string | null>;
}

/** An appearance as the stylesheet reads it (index.css). */
export const themeCss = (a: Appearance): ThemeCss => {
  const accent = accentOf(a);
  const surface = MODE_SURFACE[a.mode];
  const c = a.components;
  return {
    attrs: {
      // High contrast is the dark theme taken further: anything that only knows light from dark sees dark.
      theme: a.mode === "light" ? "light" : "dark",
      contrast: a.mode === "contrast" ? "more" : "normal",
      density: a.density,
      canvas: a.canvas.style,
      button: c.buttonStyle,
      field: c.fieldStyle,
      radio: c.radioStyle,
      slider: c.sliderThumb,
      highlight: c.highlight,
    },
    vars: {
      "--accent": accent.value,
      "--accent-soft": `rgba(${rgbOf(accent.value)}, ${a.mode === "contrast" ? 0.32 : 0.16})`,
      "--accent-text": accent.on,
      // The accent as text or a thin line on a panel: readable there whatever was picked.
      "--accent-ink": readableOn(accent.value, surface, 4.5),
      "--radius": `${a.radius}px`,
      "--canvas-bg": a.canvas.style === "shade" ? shadeHex(a.canvas.shade) : null,
      "--btn-radius": c.buttonShape === "pill" ? "999px" : null,
      "--check-size": CHECK_SIZE[c.checkSize],
      "--check-radius": CHECK_RADIUS[c.checkboxShape],
      "--switch-radius": c.switchShape === "pill" ? "999px" : "4px",
      "--slider-track": c.sliderTrack === "thick" ? "6px" : "3px",
      // High contrast never has a hairline focus ring.
      "--focus-width": `${a.mode === "contrast" ? Math.max(c.focusRing, 3) : c.focusRing}px`,
    },
  };
};

export const applyTheme = (a: Appearance): void => {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const { attrs, vars } = themeCss(a);
  for (const [key, value] of Object.entries(attrs)) root.dataset[key] = value;
  for (const [key, value] of Object.entries(vars)) {
    if (value === null) root.style.removeProperty(key);
    else root.style.setProperty(key, value);
  }
};

/* -------------------------------------------------------------------------
 * Reading it back
 * ---------------------------------------------------------------------- */

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const oneOf = <T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

const clampNumber = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : fallback;

export const normalizeComponents = (value: unknown): ComponentPrefs => {
  const v = isRecord(value) ? value : {};
  const d = DEFAULT_COMPONENTS;
  return {
    buttonStyle: oneOf(v.buttonStyle, ["solid", "soft", "outline"] as const, d.buttonStyle),
    buttonShape: oneOf(v.buttonShape, ["corners", "pill"] as const, d.buttonShape),
    fieldStyle: oneOf(v.fieldStyle, ["filled", "outline", "underline"] as const, d.fieldStyle),
    checkSize: oneOf(v.checkSize, ["small", "medium", "large"] as const, d.checkSize),
    checkboxShape: oneOf(v.checkboxShape, ["square", "rounded", "circle"] as const, d.checkboxShape),
    radioStyle: oneOf(v.radioStyle, ["filled", "dot"] as const, d.radioStyle),
    switchShape: oneOf(v.switchShape, ["pill", "square"] as const, d.switchShape),
    sliderThumb: oneOf(v.sliderThumb, ["round", "square", "bar"] as const, d.sliderThumb),
    sliderTrack: oneOf(v.sliderTrack, ["thin", "thick"] as const, d.sliderTrack),
    highlight: oneOf(v.highlight, ["solid", "soft"] as const, d.highlight),
    focusRing: oneOf(v.focusRing, [1, 2, 3] as const, d.focusRing),
  };
};

/**
 * An appearance read from storage: anything unusable falls back to
 * `fallback`'s value. Always the same keys in the same order, so two equal
 * appearances have the same JSON.
 */
export const normalizeAppearance = (value: unknown, fallback: Appearance = DEFAULT_APPEARANCE): Appearance => {
  const v = isRecord(value) ? value : {};
  const customAccent = typeof v.customAccent === "string" && HEX.test(v.customAccent) ? v.customAccent.toLowerCase() : undefined;
  const accent = ACCENTS.some((a) => a.key === v.accent) || (v.accent === "custom" && customAccent) ? (v.accent as string) : fallback.accent;
  const canvas = isRecord(v.canvas) ? v.canvas : {};
  return {
    mode: oneOf(v.mode, ["dark", "light", "contrast"] as const, fallback.mode),
    accent,
    // A custom colour is kept while a preset is in use, so going back to "Custom" finds it.
    ...(customAccent ?? fallback.customAccent ? { customAccent: customAccent ?? fallback.customAccent } : {}),
    density: oneOf(v.density, ["comfortable", "compact"] as const, fallback.density),
    radius: clampNumber(v.radius, 0, MAX_RADIUS, fallback.radius),
    canvas: {
      style: oneOf(canvas.style, ["theme", "shade", "checker"] as const, fallback.canvas.style),
      shade: clampNumber(canvas.shade, 0, 100, fallback.canvas.shade),
    },
    components: v.components === undefined ? fallback.components : normalizeComponents(v.components),
  };
};

/** A custom colour that isn't in use is not part of the look. */
const canonical = (a: Appearance): string => {
  const { customAccent, ...rest } = normalizeAppearance(a);
  return JSON.stringify(rest.accent === "custom" ? { ...rest, customAccent } : rest);
};

export const sameAppearance = (a: Appearance, b: Appearance): boolean => canonical(a) === canonical(b);

/* -------------------------------------------------------------------------
 * Themes: appearances saved under a name
 * ---------------------------------------------------------------------- */

export interface Theme {
  id: string;
  name: string;
  appearance: Appearance;
  /** Comes with the editor: can be switched to, not renamed, changed or deleted. */
  builtin?: boolean;
}

export const BUILTIN_THEMES: Theme[] = [
  { id: "dark", get name() { return tr("theme.dark"); }, builtin: true, appearance: DEFAULT_APPEARANCE },
  { id: "light", get name() { return tr("common.light"); }, builtin: true, appearance: { ...DEFAULT_APPEARANCE, mode: "light" } },
  // (Its heavier focus ring comes with the mode, so choosing the mode alone lands on this theme.)
  { id: "contrast", get name() { return tr("theme.highContrast"); }, builtin: true, appearance: { ...DEFAULT_APPEARANCE, mode: "contrast" } },
];

export const MAX_THEMES = 50;
export const MAX_THEME_NAME = 40;

export interface ThemeStore {
  /** How the editor looks now. */
  appearance: Appearance;
  /** The user's saved themes, oldest first. */
  themes: Theme[];
  /** The theme last switched to or saved; `appearance` may have been changed since. */
  activeTheme: string;
}

export const allThemes = (store: Pick<ThemeStore, "themes">): Theme[] => [...BUILTIN_THEMES, ...store.themes];

export const activeThemeOf = (store: ThemeStore): Theme => allThemes(store).find((t) => t.id === store.activeTheme) ?? BUILTIN_THEMES[0];

/** The look has been changed since the active theme was switched to or saved. */
export const themeModified = (store: ThemeStore): boolean => !sameAppearance(store.appearance, activeThemeOf(store).appearance);

/** The active theme stays put unless the look now is exactly another theme's — then that one is it. */
const settle = (store: ThemeStore): ThemeStore => {
  if (!themeModified(store) && activeThemeOf(store).id === store.activeTheme) return store;
  const match = allThemes(store).find((t) => sameAppearance(t.appearance, store.appearance));
  return { ...store, activeTheme: match ? match.id : activeThemeOf(store).id };
};

/** Change some of the look. */
export const patchAppearance = (store: ThemeStore, patch: Partial<Appearance>): ThemeStore =>
  settle({ ...store, appearance: normalizeAppearance({ ...store.appearance, ...patch }, store.appearance) });

/** Switch to a theme. An id that isn't one changes nothing. */
export const switchTheme = (store: ThemeStore, id: string): ThemeStore => {
  const theme = allThemes(store).find((t) => t.id === id);
  // A theme's own custom accent comes with it; one it doesn't have, the user keeps.
  return theme ? { ...store, appearance: normalizeAppearance(theme.appearance, { ...theme.appearance, customAccent: store.appearance.customAccent }), activeTheme: id } : store;
};

/** Why a name can't be used, said for the user; null when it can. `except` is the theme being renamed. */
export const themeNameProblem = (store: ThemeStore, name: string, except?: string): string | null => {
  const trimmed = name.trim();
  if (!trimmed) return tr("theme.giveTheThemeAName");
  if (trimmed.length > MAX_THEME_NAME) return tr("theme.themeNamesCanBeUpTo", { maxThemeName: MAX_THEME_NAME });
  const taken = allThemes(store).find((t) => t.id !== except && t.name.toLowerCase() === trimmed.toLowerCase());
  if (taken) return taken.builtin ? tr("theme.nameIsABuiltInTheme", { name: taken.name }) : tr("theme.thereIsAlreadyAThemeCalled", { name: taken.name });
  return null;
};

const newThemeId = () => `user:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Save the look as it is now under a name, and make that the active theme. */
export const saveThemeAs = (store: ThemeStore, name: string, id = newThemeId()): { store: ThemeStore; error: string | null } => {
  const error = store.themes.length >= MAX_THEMES ? tr("theme.thereCanBeUpToMaxthemes", { maxThemes: MAX_THEMES }) : themeNameProblem(store, name);
  if (error) return { store, error };
  return { store: { ...store, themes: [...store.themes, { id, name: name.trim(), appearance: store.appearance }], activeTheme: id }, error: null };
};

/** Overwrite the active saved theme with the look as it is now. */
export const updateActiveTheme = (store: ThemeStore): ThemeStore =>
  activeThemeOf(store).builtin ? store : { ...store, themes: store.themes.map((t) => (t.id === store.activeTheme ? { ...t, appearance: store.appearance } : t)) };

export const renameTheme = (store: ThemeStore, id: string, name: string): { store: ThemeStore; error: string | null } => {
  if (!store.themes.some((t) => t.id === id)) return { store, error: tr("theme.thatThemeIsNoLongerThere") };
  const error = themeNameProblem(store, name, id);
  if (error) return { store, error };
  return { store: { ...store, themes: store.themes.map((t) => (t.id === id ? { ...t, name: name.trim() } : t)) }, error: null };
};

/** Delete a saved theme. The look stays as it is; if it was the active theme, the nearest built-in one becomes it. */
export const deleteTheme = (store: ThemeStore, id: string): ThemeStore => {
  if (!store.themes.some((t) => t.id === id)) return store;
  const themes = store.themes.filter((t) => t.id !== id);
  return settle({ ...store, themes, activeTheme: store.activeTheme === id ? store.appearance.mode : store.activeTheme });
};

/* -------------------------------------------------------------------------
 * Storage
 * ---------------------------------------------------------------------- */

export const THEME_KEY = "label-number-generator:theme:v1";
/** Where the corner radius and canvas backdrop used to be kept (the workspace). Read once, to carry them over. */
const LEGACY_WORKSPACE_KEY = "label-number-generator:workspace:v1";

const LEGACY_RADIUS: Record<string, number> = { sharp: 2, default: DEFAULT_RADIUS, round: 12 };
const LEGACY_CANVAS: Record<string, CanvasBackground> = {
  default: { style: "theme", shade: 20 },
  light: { style: "shade", shade: 91 },
  dark: { style: "shade", shade: 5 },
  checker: { style: "checker", shade: 20 },
};

/**
 * The store as it was last saved. Earlier versions kept only the mode and
 * accent here, flat, with the corners and canvas backdrop in the workspace:
 * `legacyWorkspace` is that, and fills in what an old save lacks.
 */
export const normalizeThemeStore = (value: unknown, legacyWorkspace?: unknown): ThemeStore => {
  const v = isRecord(value) ? value : {};
  const old = isRecord(legacyWorkspace) ? legacyWorkspace : {};
  // An old save is the appearance's first fields, flat.
  const raw = isRecord(v.appearance) ? v.appearance : v;
  const carried: Appearance = {
    ...DEFAULT_APPEARANCE,
    radius: LEGACY_RADIUS[String(old.corners)] ?? DEFAULT_APPEARANCE.radius,
    canvas: LEGACY_CANVAS[String(old.canvasBackdrop)] ?? DEFAULT_APPEARANCE.canvas,
  };
  const appearance = normalizeAppearance(raw, carried);
  const seen = new Set(BUILTIN_THEMES.map((t) => t.id));
  const themes: Theme[] = [];
  for (const t of Array.isArray(v.themes) ? v.themes : []) {
    if (!isRecord(t) || typeof t.id !== "string" || !/^user:[\w-]{1,40}$/.test(t.id) || seen.has(t.id)) continue;
    const name = typeof t.name === "string" ? t.name.trim().slice(0, MAX_THEME_NAME) : "";
    if (!name || themes.length >= MAX_THEMES) continue;
    seen.add(t.id);
    themes.push({ id: t.id, name, appearance: normalizeAppearance(t.appearance) });
  }
  const activeTheme = typeof v.activeTheme === "string" && seen.has(v.activeTheme) ? v.activeTheme : appearance.mode;
  return settle({ appearance, themes, activeTheme });
};

const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};

export const loadThemeStore = (): ThemeStore => normalizeThemeStore(read(THEME_KEY), read(LEGACY_WORKSPACE_KEY));

/* -------------------------------------------------------------------------
 * The hook
 * ---------------------------------------------------------------------- */

export interface ThemeControls {
  store: ThemeStore;
  appearance: Appearance;
  /** Built-in themes, then the saved ones. */
  themes: Theme[];
  active: Theme;
  /** The look differs from the active theme. */
  modified: boolean;
  set: (patch: Partial<Appearance>) => void;
  setComponents: (patch: Partial<ComponentPrefs>) => void;
  switchTo: (id: string) => void;
  /** Put the active theme's look back. */
  revert: () => void;
  /** Resolves to what is wrong with the name, or null once saved. */
  saveAs: (name: string) => string | null;
  /** Save the look now into the active saved theme. */
  saveChanges: () => void;
  rename: (id: string, name: string) => string | null;
  remove: (id: string) => void;
  /** Light ↔ dark (from high contrast: to light). */
  toggleMode: () => void;
}

/** The editor's appearance: applied to the page as it changes, and kept across sessions. */
export const useTheme = (): ThemeControls => {
  const [store, setStore] = useState<ThemeStore>(() => {
    const loaded = loadThemeStore();
    // Before the first paint, so the editor never flashes the default look.
    applyTheme(loaded.appearance);
    return loaded;
  });

  useEffect(() => {
    applyTheme(store.appearance);
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(store));
    } catch {
      // Storage blocked: the theme still applies for this session.
    }
  }, [store]);

  const set = useCallback((patch: Partial<Appearance>) => setStore((s) => patchAppearance(s, patch)), []);
  const setComponents = useCallback(
    (patch: Partial<ComponentPrefs>) => setStore((s) => patchAppearance(s, { components: { ...s.appearance.components, ...patch } })),
    []
  );
  const switchTo = useCallback((id: string) => setStore((s) => switchTheme(s, id)), []);
  const revert = useCallback(() => setStore((s) => switchTheme(s, s.activeTheme)), []);
  const saveChanges = useCallback(() => setStore(updateActiveTheme), []);
  const remove = useCallback((id: string) => setStore((s) => deleteTheme(s, id)), []);
  const toggleMode = useCallback(() => setStore((s) => patchAppearance(s, { mode: s.appearance.mode === "light" ? "dark" : "light" })), []);
  // These two answer at once, so they work from the store as rendered.
  const saveAs = useCallback(
    (name: string) => {
      const result = saveThemeAs(store, name);
      if (!result.error) setStore(result.store);
      return result.error;
    },
    [store]
  );
  const rename = useCallback(
    (id: string, name: string) => {
      const result = renameTheme(store, id, name);
      if (!result.error) setStore(result.store);
      return result.error;
    },
    [store]
  );

  const themes = useMemo(() => allThemes(store), [store]);
  return {
    store,
    appearance: store.appearance,
    themes,
    active: activeThemeOf(store),
    modified: themeModified(store),
    set,
    setComponents,
    switchTo,
    revert,
    saveAs,
    saveChanges,
    rename,
    remove,
    toggleMode,
  };
};
