/**
 * Customisable keyboard shortcuts.
 *
 * Every keyboard command the editor understands is an *action* with a stable
 * id and a list of default *bindings*. The user's changes are stored as
 * overrides — only the actions they changed — so a later version that adds or
 * changes a default still reaches everyone who never touched that action.
 *
 * A binding is a canonical string: modifiers in the order Mod, Alt, Shift,
 * then the key, joined by "+" — "Mod+Shift+Z", "Alt+Backspace", "[", "F".
 * "Mod" is Ctrl, or ⌘ on a Mac (either is accepted on every platform, as
 * before). Keys are named after the unshifted key on the keyboard, so
 * Shift+/ is the "?" key and Shift+= the "+" key.
 *
 * Overrides are written to localStorage synchronously on every change, so a
 * reload or a crash straight after a change keeps it; other open tabs pick
 * the change up through the `storage` event.
 */
import { useSyncExternalStore } from "react";
import { TOOL_FAMILIES, TOOLS } from "./tools";
import type { ToolId } from "./tools";
import { perLocale, tr } from "../i18n";

export const SHORTCUTS_KEY = "label-number-generator:shortcuts:v1";

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/* ---------------------------------------------------------------------
 * Actions
 * ------------------------------------------------------------------ */

/**
 * Where an action listens. "editor" actions work anywhere in the editor.
 * "selectionTool" actions only while a selection tool is active, and then
 * win over an editor action on the same keys (Ctrl+A selects pixels with the
 * marquee, layers otherwise) — that sharing is deliberate, not a conflict.
 */
export type ShortcutScope = "editor" | "selectionTool";

export interface ShortcutAction {
  id: string;
  label: string;
  category: ShortcutCategory;
  defaults: string[];
  scope?: ShortcutScope;
  /** Also works on the Home screen. */
  home?: boolean;
  /** Fires again while the key is held (zoom, brush size, undo). */
  repeat?: boolean;
  /** Extra words the search should find it by. */
  keywords?: string;
}

/** The categories, by the names the actions carry (which are not shown: `shortcutCategoryLabel` is). */
// i18n-ignore
export const SHORTCUT_CATEGORIES = ["File", "Edit", "Image", "Select", "Layer", "Filter", "View", "Brush", "Tools", "Help"] as const;
export type ShortcutCategory = (typeof SHORTCUT_CATEGORIES)[number];

/** A category's name in the language on screen. */
export const shortcutCategoryLabel = (category: ShortcutCategory): string =>
  ({
    File: tr("common.file"),
    Edit: tr("common.edit"),
    Image: tr("common.image"),
    Select: tr("common.select"),
    Layer: tr("common.layer"),
    Filter: tr("common.filter"),
    View: tr("common.view"),
    Brush: tr("common.brush"),
    Tools: tr("common.tools"),
    Help: tr("shortcuts.help"),
  })[category];

/** The tool actions: one per tool slot. A family's key picks its current tool, Shift+key cycles it. */
const toolActions = (): ShortcutAction[] => {
  const out: ShortcutAction[] = [];
  const familyDone = new Set<string>();
  for (const t of TOOLS) {
    const family = TOOL_FAMILIES.find((f) => f.tools.includes(t.id));
    if (family) {
      if (familyDone.has(family.id)) continue;
      familyDone.add(family.id);
      out.push({
        id: `tool.${family.id}`,
        get label() {
          return family.label;
        },
        category: "Tools",
        defaults: [t.shortcut],
        get keywords() {
          return family.tools.map((id) => TOOLS.find((d) => d.id === id)?.label ?? id).join(" ");
        },
      });
      out.push({
        id: `toolCycle.${family.id}`,
        get label() {
          return tr("shortcuts.labelNextInTheSlot", { label: family.label });
        },
        category: "Tools",
        defaults: [`Shift+${t.shortcut}`],
        get keywords() {
          return tr("shortcuts.cycle");
        },
      });
    } else {
      out.push({
        id: `tool.${t.id}`,
        get label() {
          return tr("shortcuts.labelTool", { label: t.label });
        },
        category: "Tools",
        defaults: [t.shortcut],
      });
    }
  }
  return out;
};

export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  { id: "file.import", get label() { return tr("shortcuts.importOpenAFile"); }, category: "File", defaults: ["Mod+O"], home: true, get keywords() { return tr("shortcuts.open"); } },
  { id: "file.save", get label() { return tr("shortcuts.saveProject"); }, category: "File", defaults: ["Mod+S"] },
  { id: "file.export", get label() { return tr("shortcuts.exportImageOrPdf"); }, category: "File", defaults: ["Mod+Shift+E"] },
  { id: "file.print", get label() { return tr("shortcuts.print"); }, category: "File", defaults: ["Mod+P"] },
  { id: "file.scripts", get label() { return tr("shortcuts.scriptConsole"); }, category: "File", defaults: [], get keywords() { return tr("shortcuts.scriptingAutomateJavascriptCodeMacro"); } },
  { id: "file.batch", get label() { return tr("shortcuts.batchProcess"); }, category: "File", defaults: [], get keywords() { return tr("shortcuts.bulkImagesConvertResizeRenameAction"); } },

  { id: "edit.undo", get label() { return tr("common.undo"); }, category: "Edit", defaults: ["Mod+Z"], repeat: true },
  { id: "edit.redo", get label() { return tr("common.redo"); }, category: "Edit", defaults: ["Mod+Shift+Z", "Mod+Y"], repeat: true },
  { id: "edit.duplicate", get label() { return tr("shortcuts.duplicateLayers"); }, category: "Edit", defaults: ["Mod+D"] },
  { id: "edit.selectAllLayers", get label() { return tr("common.selectAllLayers"); }, category: "Edit", defaults: ["Mod+A"] },
  { id: "edit.delete", get label() { return tr("shortcuts.deleteLayersOrTheSelectedPixels"); }, category: "Edit", defaults: ["Delete", "Backspace"], get keywords() { return tr("shortcuts.removeClear"); } },
  { id: "edit.transform", get label() { return tr("common.freeTransform"); }, category: "Edit", defaults: ["Mod+T", "Mod+Alt+T"], get keywords() { return tr("shortcuts.scaleRotate"); } },
  { id: "edit.contentAwareScale", get label() { return tr("contentAwareScale.menuLabel"); }, category: "Edit", defaults: ["Mod+Alt+Shift+C"], get keywords() { return tr("contentAwareScale.keywords"); } },
  { id: "edit.fill", get label() { return tr("common.fill2"); }, category: "Edit", defaults: ["Shift+F5", "Shift+Backspace"] },
  { id: "edit.fillForeground", get label() { return tr("shortcuts.fillWithTheForegroundColour"); }, category: "Edit", defaults: ["Alt+Backspace"] },
  { id: "edit.fillForegroundPreserve", get label() { return tr("shortcuts.fillWithTheForegroundColourKeeping"); }, category: "Edit", defaults: ["Alt+Shift+Backspace"] },
  { id: "edit.fillBackground", get label() { return tr("shortcuts.fillWithTheBackgroundColour"); }, category: "Edit", defaults: ["Mod+Backspace"] },
  { id: "edit.fillBackgroundPreserve", get label() { return tr("shortcuts.fillWithTheBackgroundColourKeeping"); }, category: "Edit", defaults: ["Mod+Shift+Backspace"] },
  { id: "edit.findReplace", get label() { return tr("shortcuts.findAndReplace"); }, category: "Edit", defaults: ["Mod+Shift+F"], get keywords() { return tr("shortcuts.searchTextFontColour"); } },
  { id: "edit.spelling", get label() { return tr("shortcuts.checkSpelling"); }, category: "Edit", defaults: [], get keywords() { return tr("shortcuts.spellCheckDictionaryTypo"); } },
  { id: "edit.swapColors", get label() { return tr("shortcuts.swapForegroundAndBackgroundColours"); }, category: "Edit", defaults: ["X"] },
  { id: "edit.defaultColors", get label() { return tr("shortcuts.defaultColoursBlackWhite"); }, category: "Edit", defaults: ["D"] },

  { id: "select.all", get label() { return tr("shortcuts.selectAllPixelsWithASelection"); }, category: "Select", defaults: ["Mod+A"], scope: "selectionTool" },
  { id: "select.deselect", get label() { return tr("shortcuts.deselectPixelsWithASelectionTool"); }, category: "Select", defaults: ["Mod+D"], scope: "selectionTool" },
  { id: "select.reselect", get label() { return tr("common.reselect"); }, category: "Select", defaults: ["Mod+Shift+D"] },
  { id: "select.inverse", get label() { return tr("shortcuts.inverse"); }, category: "Select", defaults: ["Mod+Shift+I"], get keywords() { return tr("shortcuts.invert"); } },
  { id: "select.colorRange", get label() { return tr("shortcuts.colorRange"); }, category: "Select", defaults: [], get keywords() { return tr("shortcuts.colourEyedropperSampleFuzzinessTolerance"); } },
  { id: "select.refine", get label() { return tr("common.selectAndMask"); }, category: "Select", defaults: ["Mod+Alt+R"], get keywords() { return tr("shortcuts.refine"); } },
  { id: "select.quickMask", get label() { return tr("shortcuts.quickMaskMode"); }, category: "Select", defaults: ["Shift+Q"], get keywords() { return tr("shortcuts.paintSelectionOverlayRed"); } },
  { id: "select.feather", get label() { return tr("shortcuts.feather"); }, category: "Select", defaults: ["Shift+F6"] },
  { id: "select.fromPath", get label() { return tr("shortcuts.loadTheActivePathAsA"); }, category: "Select", defaults: ["Mod+Enter"] },
  { id: "select.addPath", get label() { return tr("shortcuts.addTheActivePathToSelection"); }, category: "Select", defaults: ["Mod+Shift+Enter"] },
  { id: "select.subtractPath", get label() { return tr("shortcuts.subtractTheActivePathFromSelection"); }, category: "Select", defaults: ["Mod+Alt+Enter"] },

  { id: "layer.viaCopy", get label() { return tr("common.layerViaCopy"); }, category: "Layer", defaults: ["Mod+J"] },
  { id: "layer.group", get label() { return tr("shortcuts.groupLayers"); }, category: "Layer", defaults: ["Mod+G"] },
  { id: "layer.ungroup", get label() { return tr("common.ungroup"); }, category: "Layer", defaults: ["Mod+Shift+G"] },
  { id: "layer.autoLayout", get label() { return tr("shortcuts.autoLayout"); }, category: "Layer", defaults: ["Mod+Alt+G"], get keywords() { return tr("shortcuts.autoLayoutKeywords"); } },
  { id: "layer.forward", get label() { return tr("common.bringForward"); }, category: "Layer", defaults: ["Mod+]"], repeat: true, get keywords() { return tr("shortcuts.arrangeOrder"); } },
  { id: "layer.backward", get label() { return tr("common.sendBackward"); }, category: "Layer", defaults: ["Mod+["], repeat: true, get keywords() { return tr("shortcuts.arrangeOrder"); } },
  { id: "layer.front", get label() { return tr("common.bringToFront"); }, category: "Layer", defaults: ["Mod+Shift+]"], get keywords() { return tr("shortcuts.arrangeOrder"); } },
  { id: "layer.back", get label() { return tr("common.sendToBack"); }, category: "Layer", defaults: ["Mod+Shift+["], get keywords() { return tr("shortcuts.arrangeOrder"); } },

  { id: "layer.nextLinked", get label() { return tr("shortcuts.nextLinkedLayerSameNextDesign"); }, category: "Layer", defaults: ["Alt+]"], repeat: true, get keywords() { return tr("shortcuts.artboardJumpLink"); } },
  { id: "layer.prevLinked", get label() { return tr("shortcuts.previousLinkedLayerSamePreviousDesign"); }, category: "Layer", defaults: ["Alt+["], repeat: true, get keywords() { return tr("shortcuts.artboardJumpLink"); } },

  { id: "image.imageSize", get label() { return tr("imageSize.imageSizeMenu"); }, category: "Image", defaults: ["Mod+Alt+I"], get keywords() { return tr("imageSize.keywordsImageSize"); } },
  { id: "image.canvasSize", get label() { return tr("imageSize.canvasSizeMenu"); }, category: "Image", defaults: ["Mod+Alt+C"], get keywords() { return tr("imageSize.keywordsCanvasSize"); } },

  { id: "filter.last", get label() { return tr("shortcuts.lastFilterAgain"); }, category: "Filter", defaults: ["Mod+Alt+F"], get keywords() { return tr("shortcuts.repeat"); } },
  { id: "filter.cameraRaw", get label() { return tr("shortcuts.cameraRawFilter"); }, category: "Filter", defaults: ["Mod+Shift+A"] },
  { id: "filter.liquify", get label() { return tr("common.liquify"); }, category: "Filter", defaults: ["Mod+Shift+X"] },
  { id: "filter.vanishingPoint", get label() { return tr("common.vanishingPoint"); }, category: "Filter", defaults: ["Mod+Alt+V"] },

  { id: "view.zoomIn", get label() { return tr("common.zoomIn"); }, category: "View", defaults: ["=", "Shift+=", "Mod+=", "Mod+Shift+="], repeat: true },
  { id: "view.zoomOut", get label() { return tr("common.zoomOut"); }, category: "View", defaults: ["-", "Mod+-"], repeat: true },
  { id: "view.fit", get label() { return tr("shortcuts.fitOnScreen"); }, category: "View", defaults: ["0", "Mod+0"] },
  { id: "view.actualSize", get label() { return tr("shortcuts.actualSize100"); }, category: "View", defaults: ["Mod+1"] },
  { id: "view.grid", get label() { return tr("common.grid"); }, category: "View", defaults: ["Mod+'"] },
  { id: "view.rulers", get label() { return tr("common.rulers"); }, category: "View", defaults: ["Mod+R"] },
  { id: "view.guides", get label() { return tr("common.guides"); }, category: "View", defaults: ["Mod+;"] },
  { id: "view.lockGuides", get label() { return tr("common.lockGuides"); }, category: "View", defaults: ["Mod+Alt+;"] },
  { id: "view.snapGuides", get label() { return tr("common.snapToGuides"); }, category: "View", defaults: ["Mod+Shift+;"] },
  { id: "view.smartGuides", get label() { return tr("common.smartGuides"); }, category: "View", defaults: [], get keywords() { return tr("shortcuts.alignSpacingSnap"); } },
  { id: "view.annotations", get label() { return tr("shortcuts.annotationsMeasurementsCountMarkersAndNotes"); }, category: "View", defaults: [], get keywords() { return tr("shortcuts.overlayRulerCountNotePinShow"); } },
  { id: "view.info", get label() { return tr("shortcuts.infoPanel"); }, category: "View", defaults: ["F8"], get keywords() { return tr("shortcuts.colourReadoutPointerPositionMeasure"); } },
  { id: "view.proofColors", get label() { return tr("shortcuts.proofColorsShowTheDesignAs"); }, category: "View", defaults: ["Mod+Alt+Y"], get keywords() { return tr("shortcuts.softProofCmykPrintPreviewColour"); } },
  { id: "view.gamutWarning", get label() { return tr("shortcuts.gamutWarningMarkColoursThatWont"); }, category: "View", defaults: ["Mod+Shift+Y"], get keywords() { return tr("shortcuts.outOfGamutCmykPrintColour"); } },
  { id: "view.colorVision", get label() { return tr("shortcuts.colorVisionNext"); }, category: "View", defaults: ["Mod+Alt+Shift+Y"], get keywords() { return tr("shortcuts.colorVisionKeywords"); } },
  { id: "mode.pixel", get label() { return tr("shortcuts.pixelMode"); }, category: "View", defaults: ["Alt+1"], get keywords() { return tr("shortcuts.modePaintCompositeSelection"); } },
  { id: "mode.vector", get label() { return tr("shortcuts.vectorMode"); }, category: "View", defaults: ["Alt+2"], get keywords() { return tr("shortcuts.modeLayoutTypeShapesPen"); } },
  { id: "mode.retouch", get label() { return tr("shortcuts.retouchMode"); }, category: "View", defaults: ["Alt+3"], get keywords() { return tr("shortcuts.modeHealCloneDodgeBurn"); } },
  { id: "mode.motion", get label() { return tr("shortcuts.motionMode"); }, category: "View", defaults: ["Alt+4"], get keywords() { return tr("shortcuts.modeVideoAnimationTimelineKeyframes"); } },
  { id: "mode.all", get label() { return tr("shortcuts.allToolsMode"); }, category: "View", defaults: ["Alt+0"], get keywords() { return tr("shortcuts.modeEverything"); } },
  { id: "view.compare", get label() { return tr("shortcuts.compareBeforeAndAfter"); }, category: "View", defaults: ["Y"], get keywords() { return tr("shortcuts.beforeAfterSplitOriginalDivider"); } },
  { id: "view.compareFlip", get label() { return tr("shortcuts.compareFlipBetweenBeforeAndAfter"); }, category: "View", defaults: ["\\"], get keywords() { return tr("shortcuts.beforeAfterToggleOriginal"); } },
  { id: "file.printAnnotations", get label() { return tr("shortcuts.printWithAnnotations"); }, category: "File", defaults: [], get keywords() { return tr("shortcuts.notesMeasurementsCountProof"); } },
  { id: "view.focus", get label() { return tr("shortcuts.distractionFreeMode"); }, category: "View", defaults: ["F"], get keywords() { return tr("shortcuts.focusFullscreen"); } },

  { id: "brush.smaller", get label() { return tr("shortcuts.smallerBrush"); }, category: "Brush", defaults: ["["], repeat: true, get keywords() { return tr("shortcuts.size"); } },
  { id: "brush.larger", get label() { return tr("shortcuts.largerBrush"); }, category: "Brush", defaults: ["]"], repeat: true, get keywords() { return tr("shortcuts.size"); } },
  { id: "brush.softer", get label() { return tr("shortcuts.softerBrush"); }, category: "Brush", defaults: ["Shift+["], repeat: true, get keywords() { return tr("shortcuts.hardness"); } },
  { id: "brush.harder", get label() { return tr("shortcuts.harderBrush"); }, category: "Brush", defaults: ["Shift+]"], repeat: true, get keywords() { return tr("shortcuts.hardness"); } },

  ...toolActions(),
  { id: "tool.nextShape", get label() { return tr("shortcuts.nextShapeForTheShapeTool"); }, category: "Tools", defaults: ["Shift+U"] },

  { id: "help.shortcuts", get label() { return tr("common.keyboardShortcuts"); }, category: "Help", defaults: ["Shift+/"], get keywords() { return tr("shortcuts.helpKeys"); } },
  { id: "help.index", get label() { return tr("help.helpIndex"); }, category: "Help", defaults: ["F1"], get keywords() { return tr("help.keywordsIndex"); } },
  { id: "help.tour", get label() { return tr("help.takeTheTour"); }, category: "Help", defaults: [], get keywords() { return tr("help.keywordsTour"); } },
];

const ACTION_BY_ID = new Map(SHORTCUT_ACTIONS.map((a) => [a.id, a]));
export const actionById = (id: string): ShortcutAction | undefined => ACTION_BY_ID.get(id);

/** The tool action that selects a tool: its family's slot, or its own. */
export const toolActionId = (tool: ToolId): string => {
  const family = TOOL_FAMILIES.find((f) => f.tools.includes(tool));
  return family ? `tool.${family.id}` : `tool.${tool}`;
};

/**
 * Keys that are not customisable, shown in the dialog for reference. Some
 * are fixed because the editor relies on them (Esc, Enter, arrows, Space);
 * the rest are mouse gestures.
 */
export const FIXED_SHORTCUTS: [string, string][] = perLocale(() => ([
  ["Esc", tr("shortcuts.cancelDropThePixelSelectionThen")],
  ["Enter", tr("shortcuts.applyACropOrTransform")],
  [tr("shortcuts.arrows"), tr("shortcuts.nudge1PixelShift10")],
  ["0 – 9", tr("shortcuts.opacityOfTheSelectedLayers")],
  [tr("shortcuts.spaceHold"), tr("shortcuts.panWithAnyTool")],
  ["Tab", tr("shortcuts.moveBetweenFieldsAndButtons")],
  [`${isMac ? "⌘" : "Ctrl+"}C / ${isMac ? "⌘" : "Ctrl+"}V`, tr("shortcuts.copyPasteAnImageFromThe")],
  ["Alt + scroll", tr("shortcuts.zoomInOutAtTheCursor")],
  [`${isMac ? "⌘" : "Ctrl"} + scroll / pinch`, tr("shortcuts.zoomInOutAtTheCursor")],
  [tr("shortcuts.shiftDragAlt"), tr("shortcuts.addToSubtractFromASelection")],
  [tr("shortcuts.shiftClickALayer"), tr("shortcuts.selectARangeOfLayers")],
  [tr("shortcuts.clickALayerCtrl", { isMac }), tr("shortcuts.addRemoveOneLayer")],
  [tr("shortcuts.dragFromARuler"), tr("shortcuts.newGuideShiftSnapToRuler")],
  [tr("shortcuts.doubleClickAGuide"), tr("shortcuts.editGuide")],
  [tr("shortcuts.altDragTheEndOfA"), tr("shortcuts.pullOutASecondLineThe")],
  [tr("shortcuts.altClickACountMarker"), tr("shortcuts.removeItTheRestRenumber")],
  [tr("shortcuts.holdWhileDraggingALayerCtrl", { isMac }), tr("shortcuts.moveFreelyNoSnappingToThe")],
  [tr("shortcuts.rightClickTransforming"), tr("shortcuts.skewDistortPerspectiveWarpRotateFlip")],
  [tr("shortcuts.rightClickMoveTool"), tr("shortcuts.pickFromTheLayersUnderPointer")],
]));

/* ---------------------------------------------------------------------
 * Bindings
 * ------------------------------------------------------------------ */

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "OS", "AltGraph", "CapsLock", "Fn", "Hyper", "Super"]);

const CODE_KEYS: Record<string, string> = {
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
};

/** A shifted character, back to its key (US layout) — for events that carry no `code`. */
const SHIFTED: Record<string, string> = {
  "{": "[",
  "}": "]",
  ":": ";",
  '"': "'",
  "<": ",",
  ">": ".",
  "?": "/",
  "|": "\\",
  _: "-",
  "+": "=",
  "~": "`",
  "!": "1",
  "@": "2",
  "#": "3",
  $: "4",
  "%": "5",
  "^": "6",
  "&": "7",
  "*": "8",
  "(": "9",
  ")": "0",
};

const NAMED_ALIASES: Record<string, string> = {
  " ": "Space",
  Spacebar: "Space",
  Esc: "Escape",
  Del: "Delete",
  Up: "ArrowUp",
  Down: "ArrowDown",
  Left: "ArrowLeft",
  Right: "ArrowRight",
};

interface KeyLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

const compose = (mod: boolean, alt: boolean, shift: boolean, key: string): string =>
  [mod && "Mod", alt && "Alt", shift && "Shift", key].filter(Boolean).join("+");

/**
 * The binding a key event stands for, or null for a lone modifier. Letters
 * follow the keyboard layout (the key marked Z is Z); punctuation and digits
 * follow the physical key, so Shift and Alt don't change what was pressed.
 */
export const eventToBinding = (e: KeyLike): string | null => {
  const raw = e.key ?? "";
  if (!raw || MODIFIER_KEYS.has(raw) || raw === "Unidentified" || raw === "Dead") {
    // A dead key (Alt+letter on a Mac) still has a physical key to go by.
    if (!(raw === "Dead" && e.code && /^Key[A-Z]$/.test(e.code))) return null;
  }
  const code = e.code ?? "";
  let shift = !!e.shiftKey;
  let key: string;
  if (NAMED_ALIASES[raw]) key = NAMED_ALIASES[raw];
  else if (/^[a-z]$/i.test(raw)) key = raw.toUpperCase();
  else if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (CODE_KEYS[code]) key = CODE_KEYS[code];
  else if (SHIFTED[raw]) {
    key = SHIFTED[raw];
    shift = true;
  } else if (raw.length === 1) key = raw;
  else key = raw.charAt(0).toUpperCase() + raw.slice(1);
  return compose(!!(e.ctrlKey || e.metaKey), !!e.altKey, shift, key);
};

/** A binding string in canonical form, or null when it isn't one. */
export const normalizeBinding = (value: unknown): string | null => {
  if (typeof value !== "string" || !value || value.length > 40) return null;
  const parts = value.split("+");
  const key = parts.pop() ?? "";
  if (!key || MODIFIER_KEYS.has(key)) return null;
  const mods = new Set(parts.map((p) => p.trim()));
  for (const m of mods) if (m !== "Mod" && m !== "Alt" && m !== "Shift") return null;
  if (mods.size !== parts.length) return null;
  return compose(mods.has("Mod"), mods.has("Alt"), mods.has("Shift"), key.length === 1 ? key.toUpperCase() : key);
};

/** A key as its keycap reads — in the language on screen, where keycaps differ ("Strg", "Entf" on a German keyboard). */
const keyLabel = (key: string): string => {
  switch (key) {
    case "ArrowUp":
      return "↑";
    case "ArrowDown":
      return "↓";
    case "ArrowLeft":
      return "←";
    case "ArrowRight":
      return "→";
    case "Escape":
      return tr("keys.esc");
    case "Delete":
      return tr("keys.del");
    case "Backspace":
      return isMac ? "⌫" : tr("keys.backspace");
    case "Enter":
      return isMac ? "↩" : tr("keys.enter");
    case "-":
      return "−";
    default:
      return key;
  }
};

/** How a binding reads in menus and tooltips: "Ctrl+Shift+Z", or "⇧⌘Z" on a Mac. */
export const formatBinding = (binding: string): string => {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  const mods = new Set(parts);
  // Shift+/ and Shift+= are the "?" and "+" keys: show what's printed on them.
  if (mods.size === 1 && mods.has("Shift") && (key === "/" || key === "=")) return key === "/" ? "?" : "+";
  const label = keyLabel(key);
  if (isMac) {
    return `${mods.has("Alt") ? "⌥" : ""}${mods.has("Shift") ? "⇧" : ""}${mods.has("Mod") ? "⌘" : ""}${label}`;
  }
  return [mods.has("Mod") && tr("keys.ctrl"), mods.has("Alt") && tr("keys.alt"), mods.has("Shift") && tr("keys.shift"), label].filter(Boolean).join("+");
};

/** The same, in the form `aria-keyshortcuts` wants ("Control+Shift+Z"). */
export const ariaBinding = (binding: string): string => {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  return [...parts.map((p) => (p === "Mod" ? (isMac ? "Meta" : "Control") : p)), key === " " ? "Space" : key].join("+");
};

/**
 * Bindings that can't be assigned. Esc cancels the recording itself; the rest
 * the editor needs for itself, so taking them would break something else.
 */
export const reservedReason = (binding: string): string | null => {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  const mods = new Set(parts);
  if (key === "Escape") return tr("shortcuts.escIsKeptForCancelling");
  if (key === "Tab") return tr("shortcuts.tabIsKeptForMovingBetween");
  if (key === "Space" && !mods.has("Mod") && !mods.has("Alt")) return tr("shortcuts.spaceIsKeptForPanningWith");
  if (key.startsWith("Arrow")) return tr("shortcuts.theArrowKeysAreKeptFor");
  if (key === "Enter" && mods.size === 0) return tr("shortcuts.enterIsKeptForApplyingA");
  if (mods.size === 1 && mods.has("Mod") && (key === "C" || key === "V" || key === "X"))
    return tr("shortcuts.bindingIsKeptForCopyAnd", { binding: formatBinding(binding) });
  return null;
};

/** Bindings the browser or the system usually keeps for itself; allowed, with a warning. */
export const browserWarning = (binding: string): string | null => {
  const taken = ["Mod+W", "Mod+N", "Mod+T", "Mod+Q", "Mod+Shift+N", "Mod+Shift+T", "Mod+Shift+W", "F11", "F12", "Alt+F4"];
  return taken.includes(binding)
    ? tr("shortcuts.yourBrowserMayKeepBindingFor", { binding: formatBinding(binding) })
    : null;
};

/* ---------------------------------------------------------------------
 * Keymaps
 * ------------------------------------------------------------------ */

/** Action id → its bindings, for every action. */
export type Keymap = Record<string, string[]>;
/** The actions the user changed, and what to. */
export type Overrides = Record<string, string[]>;

export const defaultKeymap = (): Keymap =>
  Object.fromEntries(SHORTCUT_ACTIONS.map((a) => [a.id, [...a.defaults]]));

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Overrides read back from storage, checked: unknown actions and bad bindings are dropped. */
export const normalizeOverrides = (value: unknown): Overrides => {
  const src = value && typeof value === "object" ? (value as { overrides?: unknown }).overrides : null;
  if (!src || typeof src !== "object" || Array.isArray(src)) return {};
  const out: Overrides = {};
  for (const [id, list] of Object.entries(src as Record<string, unknown>)) {
    const action = ACTION_BY_ID.get(id);
    if (!action || !Array.isArray(list)) continue;
    const clean: string[] = [];
    for (const b of list) {
      const n = normalizeBinding(b);
      if (n && !reservedReason(n) && !clean.includes(n)) clean.push(n);
    }
    if (!sameList(clean, action.defaults)) out[id] = clean.slice(0, 8);
  }
  return out;
};

export const applyOverrides = (overrides: Overrides): Keymap => ({ ...defaultKeymap(), ...overrides });

export const isCustomised = (overrides: Overrides, id: string) => id in overrides;

const scopeOf = (a: ShortcutAction): ShortcutScope => a.scope ?? "editor";

/**
 * The actions that already use `binding` in a way that would clash with
 * `id`: same keys, same scope. An editor action and a selection-tool action
 * may share keys — the selection tool's wins while it's active — so those are
 * returned separately as `shared`.
 */
export const findConflicts = (
  keymap: Keymap,
  id: string,
  binding: string
): { conflicts: ShortcutAction[]; shared: ShortcutAction[] } => {
  const self = ACTION_BY_ID.get(id);
  const conflicts: ShortcutAction[] = [];
  const shared: ShortcutAction[] = [];
  for (const action of SHORTCUT_ACTIONS) {
    if (action.id === id || !keymap[action.id]?.includes(binding)) continue;
    if (self && scopeOf(self) !== scopeOf(action)) shared.push(action);
    else conflicts.push(action);
  }
  return { conflicts, shared };
};

/** Every binding used by more than one action in the same scope (after edits in another tab, say). */
export const allConflicts = (keymap: Keymap): Map<string, string[]> => {
  const seen = new Map<string, string[]>();
  for (const action of SHORTCUT_ACTIONS) {
    for (const b of keymap[action.id] ?? []) {
      const k = `${scopeOf(action)}|${b}`;
      seen.set(k, [...(seen.get(k) ?? []), action.id]);
    }
  }
  const byAction = new Map<string, string[]>();
  for (const [k, ids] of seen) {
    if (ids.length < 2) continue;
    const binding = k.slice(k.indexOf("|") + 1);
    for (const id of ids) byAction.set(id, [...(byAction.get(id) ?? []), binding]);
  }
  return byAction;
};

/**
 * The actions bound to `binding`, best first: selection-tool actions ahead of
 * editor ones while a selection tool is active, then in list order. The
 * caller tries each until one applies.
 */
export const actionsFor = (keymap: Keymap, binding: string, ctx: { selectionTool: boolean; home?: boolean }): ShortcutAction[] => {
  const hits = SHORTCUT_ACTIONS.filter((a) => keymap[a.id]?.includes(binding));
  return hits
    .filter((a) => (ctx.home ? a.home : true))
    .filter((a) => scopeOf(a) !== "selectionTool" || ctx.selectionTool)
    .sort((a, b) => (scopeOf(b) === "selectionTool" ? 1 : 0) - (scopeOf(a) === "selectionTool" ? 1 : 0));
};

/* ---------------------------------------------------------------------
 * Store
 * ------------------------------------------------------------------ */

interface Snapshot {
  raw: string | null;
  overrides: Overrides;
  keymap: Keymap;
}

let cache: Snapshot | null = null;
const listeners = new Set<() => void>();

const readRaw = (): string | null => {
  try {
    return localStorage.getItem(SHORTCUTS_KEY);
  } catch {
    return cache?.raw ?? null;
  }
};

/** In-memory overrides when storage refuses to save, so the change still works this session. */
let unsaved: string | null = null;

const snapshot = (): Snapshot => {
  const raw = unsaved ?? readRaw();
  if (cache && cache.raw === raw) return cache;
  let overrides: Overrides = {};
  try {
    overrides = raw ? normalizeOverrides(JSON.parse(raw)) : {};
  } catch {
    overrides = {};
  }
  cache = { raw, overrides, keymap: applyOverrides(overrides) };
  return cache;
};

const emit = () => listeners.forEach((l) => l());

/** The current keymap. Cheap: it is re-read only when the stored text changes. */
export const getKeymap = (): Keymap => snapshot().keymap;
export const getOverrides = (): Overrides => snapshot().overrides;

/**
 * Save the overrides now. Returns false when the browser refuses (storage full
 * or blocked); the change then applies until the editor is reloaded.
 */
export const saveOverrides = (overrides: Overrides): boolean => {
  const clean = normalizeOverrides({ overrides });
  const raw = JSON.stringify({ version: 1, overrides: clean });
  let ok = true;
  try {
    if (Object.keys(clean).length === 0) localStorage.removeItem(SHORTCUTS_KEY);
    else localStorage.setItem(SHORTCUTS_KEY, raw);
    unsaved = null;
  } catch {
    unsaved = raw;
    ok = false;
  }
  emit();
  return ok;
};

/** Give an action these bindings, taking them off any action they clashed with. */
export const setBindings = (id: string, bindings: string[], takeFrom: string[] = []): boolean => {
  const current = snapshot();
  const next: Overrides = { ...current.overrides };
  next[id] = bindings;
  for (const other of takeFrom) {
    next[other] = (current.keymap[other] ?? []).filter((b) => !bindings.includes(b));
  }
  return saveOverrides(next);
};

export const resetAction = (id: string): boolean => {
  const next = { ...snapshot().overrides };
  delete next[id];
  return saveOverrides(next);
};

export const resetAllShortcuts = (): boolean => saveOverrides({});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === SHORTCUTS_KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

/** The keymap, re-rendering when it changes (here or in another tab). */
export const useKeymap = (): Keymap => useSyncExternalStore(subscribe, getKeymap, getKeymap);
export const useShortcutOverrides = (): Overrides =>
  useSyncExternalStore(subscribe, getOverrides, getOverrides);

/** The first binding of an action, formatted for a menu or tooltip; undefined when it has none. */
export const shortcutLabel = (id: string, keymap: Keymap = getKeymap()): string | undefined => {
  const b = keymap[id]?.[0];
  return b ? formatBinding(b) : undefined;
};

/** The key that picks a tool, for tooltips: "V", "Shift+M"… */
export const toolShortcut = (tool: ToolId, keymap: Keymap = getKeymap()): string | undefined =>
  shortcutLabel(toolActionId(tool), keymap);

export const ariaShortcuts = (id: string, keymap: Keymap = getKeymap()): string | undefined => {
  const list = keymap[id] ?? [];
  return list.length ? list.map(ariaBinding).join(" ") : undefined;
};
