/**
 * What a tooltip says, worked out when it is shown.
 *
 * A control asks for a tooltip with `data-help="<kind>:<id>"` and nothing
 * else: its name, what it does and its keys all come from here, and the keys
 * from the same keymap the menus and the Keyboard shortcuts dialog use — so a
 * key the user changes is right in every tooltip at once.
 *
 *   tool:<ToolId>      a tool: its name, its status-bar hint, its key
 *   shape              a shape button (its name in `data-help-title`)
 *   action:<actionId>  anything that runs a keyboard action
 *   control:<id>       a control with no action of its own (CONTROL_TIPS)
 *
 * `data-help-title` replaces the name where the control's own reads better
 * ("Undo Move" rather than "Undo").
 */
import { tr } from "../../i18n";
import type { Keymap } from "../shortcuts";
import { actionById, formatBinding, shortcutLabel, toolActionId } from "../shortcuts";
import { familyOf, TOOLS } from "../tools";
import type { ToolId } from "../tools";

export interface Tip {
  title: string;
  /** What it does: shown with the learning aids on. */
  body?: string;
  /** Its keys, as they read on screen. */
  keys: string[];
  /** A short extra line shown to everyone (where the related tools are, say). */
  more?: string;
}

/** What the actions that sit on buttons do, for the learning aids. Actions not listed show name and keys only. */
const ACTION_BODIES: Record<string, () => string> = {
  "edit.undo": () => tr("help.tips.undo"),
  "edit.redo": () => tr("help.tips.redo"),
  "edit.swapColors": () => tr("help.tips.swapColors"),
  "edit.defaultColors": () => tr("help.tips.defaultColors"),
  "edit.delete": () => tr("help.tips.deleteLayers"),
  "layer.group": () => tr("help.tips.groupLayers"),
  "view.zoomIn": () => tr("help.tips.zoomIn"),
  "view.zoomOut": () => tr("help.tips.zoomOut"),
  "view.fit": () => tr("help.tips.fit"),
  "help.index": () => tr("help.tips.helpIndex"),
};

/** Controls that run no keyboard action, but still deserve saying what they are for. */
const CONTROL_TIPS: Record<string, { title: () => string; body: () => string }> = {
  foreground: { title: () => tr("toolbar.foregroundBrushColour"), body: () => tr("help.tips.foreground") },
  background: { title: () => tr("common.backgroundColour"), body: () => tr("help.tips.background") },
  home: { title: () => tr("common.home"), body: () => tr("app.homeRecentProjectsAndNewProject") },
  newPixelLayer: { title: () => tr("layerList.newPixelLayer"), body: () => tr("help.tips.newPixelLayer") },
  addMask: { title: () => tr("layerList.addLayerMaskFromTheSelection"), body: () => tr("help.tips.addMask") },
  zoomField: { title: () => tr("common.zoom"), body: () => tr("zoomField.zoomTypeAPercentageAndPress") },
};

const keysOf = (actionId: string, keymap: Keymap): string[] => (keymap[actionId] ?? []).slice(0, 2).map(formatBinding);

/** The tooltip for `data-help` (and an optional `data-help-title`), or null for an id nothing knows. */
export const resolveTip = (help: string, keymap: Keymap, titleOverride?: string | null): Tip | null => {
  const at = help.indexOf(":");
  const kind = at < 0 ? help : help.slice(0, at);
  const id = at < 0 ? "" : help.slice(at + 1);
  const title = (fallback: string) => titleOverride || fallback;

  if (kind === "tool") {
    const def = TOOLS.find((t) => t.id === id);
    if (!def) return null;
    const family = familyOf(def.id as ToolId);
    const cycle = family ? shortcutLabel(`toolCycle.${family.id}`, keymap) : undefined;
    return {
      title: title(tr("toolbar.labelTool", { label: def.label })),
      body: def.hint,
      keys: keysOf(toolActionId(def.id), keymap),
      more: family
        ? cycle
          ? tr("help.tips.familyCycle", { cycle, family: family.label.toLowerCase() })
          : tr("help.tips.familyMenu", { family: family.label.toLowerCase() })
        : undefined,
    };
  }

  if (kind === "shape") {
    const next = shortcutLabel("tool.nextShape", keymap);
    return {
      title: title(tr("toolbar.shapeTool")),
      body: TOOLS.find((t) => t.id === "shape")?.hint,
      keys: keysOf(toolActionId("shape"), keymap),
      more: next ? tr("help.tips.moreShapesKey", { next }) : tr("help.tips.moreShapes"),
    };
  }

  if (kind === "action") {
    const action = actionById(id);
    if (!action) return null;
    return { title: title(action.label), body: ACTION_BODIES[id]?.(), keys: keysOf(id, keymap) };
  }

  if (kind === "control") {
    const control = CONTROL_TIPS[id];
    if (!control) return null;
    return { title: title(control.title()), body: control.body(), keys: [] };
  }

  return null;
};
