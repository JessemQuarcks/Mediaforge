/**
 * The help index: everything a user might look for, in one searchable list.
 *
 *  - topics: short articles on what the editor is for (written here);
 *  - tools: every tool, with its hint and key;
 *  - commands: every menu command, from the menus as they are built right
 *    now — so the keys are the ones the menus show, and a command that can't
 *    run at the moment says so;
 *  - keyboard-only actions (brush size, swap colours…) the menus don't hold;
 *  - the fixed keys and mouse gestures.
 *
 * Nothing here keeps its own copy of a key: they come from the shortcut
 * registry, through the menus or directly.
 */
import { tr } from "../../i18n";
import type { MenuDef, MenuEntry } from "../../components/Menu";
import type { Keymap } from "../shortcuts";
import { FIXED_SHORTCUTS, formatBinding, SHORTCUT_ACTIONS, shortcutCategoryLabel, shortcutLabel, toolShortcut } from "../shortcuts";
import { TOOLS } from "../tools";
import type { ToolId } from "../tools";
import type { TourStepId } from "./tour";

export type HelpKind = "topic" | "tool" | "command" | "key";

export interface HelpEntry {
  id: string;
  kind: HelpKind;
  title: string;
  body?: string;
  /** Where it lives: the menu path ("Select ▸ Modify"), or a shortcut's category. */
  path?: string;
  /** Its keys, formatted. */
  keys: string[];
  keywords?: string;
  /** A topic about an area of the editor: "Show me" lights it up. */
  show?: TourStepId;
  /** What choosing it does. Absent: it is information only. */
  run?: () => void;
  /** It can't run right now (nothing selected, say). */
  disabled?: boolean;
}

interface Topic {
  id: string;
  title: string;
  body: string;
  keywords: string;
  show?: TourStepId;
  /** A keyboard action the topic is about: its key is shown with it. */
  action?: string;
}

const topics = (): Topic[] => [
  { id: "toolbar", title: tr("help.topics.toolbarTitle"), body: tr("help.topics.toolbarBody"), keywords: tr("help.topics.toolbarKeywords"), show: "toolbar" },
  { id: "options", title: tr("help.topics.optionsTitle"), body: tr("help.topics.optionsBody"), keywords: tr("help.topics.optionsKeywords"), show: "options" },
  { id: "canvas", title: tr("help.topics.canvasTitle"), body: tr("help.topics.canvasBody"), keywords: tr("help.topics.canvasKeywords"), show: "canvas", action: "view.fit" },
  { id: "layers", title: tr("help.topics.layersTitle"), body: tr("help.topics.layersBody"), keywords: tr("help.topics.layersKeywords"), show: "layers", action: "layer.group" },
  { id: "autoLayout", title: tr("help.topics.autoLayoutTitle"), body: tr("help.topics.autoLayoutBody"), keywords: tr("help.topics.autoLayoutKeywords"), show: "layers", action: "layer.autoLayout" },
  { id: "warpText", title: tr("help.topics.warpTextTitle"), body: tr("help.topics.warpTextBody"), keywords: tr("help.topics.warpTextKeywords") },
  { id: "colorPalette", title: tr("help.topics.colorPaletteTitle"), body: tr("help.topics.colorPaletteBody"), keywords: tr("help.topics.colorPaletteKeywords") },
  { id: "print", title: tr("help.topics.printTitle"), body: tr("help.topics.printBody"), keywords: tr("help.topics.printKeywords"), show: "print", action: "file.print" },
  { id: "serial", title: tr("help.topics.serialTitle"), body: tr("help.topics.serialBody"), keywords: tr("help.topics.serialKeywords") },
  { id: "csv", title: tr("help.topics.csvTitle"), body: tr("help.topics.csvBody"), keywords: tr("help.topics.csvKeywords") },
  { id: "panorama", title: tr("help.topics.panoramaTitle"), body: tr("help.topics.panoramaBody"), keywords: tr("help.topics.panoramaKeywords") },
  { id: "focusStack", title: tr("help.topics.focusStackTitle"), body: tr("help.topics.focusStackBody"), keywords: tr("help.topics.focusStackKeywords") },
  { id: "patternMaker", title: tr("help.topics.patternMakerTitle"), body: tr("help.topics.patternMakerBody"), keywords: tr("help.topics.patternMakerKeywords") },
  { id: "colorVision", title: tr("help.topics.colorVisionTitle"), body: tr("help.topics.colorVisionBody"), keywords: tr("help.topics.colorVisionKeywords"), action: "view.colorVision" },
  { id: "styleTransfer", title: tr("help.topics.styleTransferTitle"), body: tr("help.topics.styleTransferBody"), keywords: tr("help.topics.styleTransferKeywords") },
  { id: "skyReplacement", title: tr("help.topics.skyReplacementTitle"), body: tr("help.topics.skyReplacementBody"), keywords: tr("help.topics.skyReplacementKeywords") },
  { id: "artboards", title: tr("help.topics.artboardsTitle"), body: tr("help.topics.artboardsBody"), keywords: tr("help.topics.artboardsKeywords") },
  { id: "extensions", title: tr("help.topics.extensionsTitle"), body: tr("help.topics.extensionsBody"), keywords: tr("help.topics.extensionsKeywords") },
  { id: "collab", title: tr("help.topics.collabTitle"), body: tr("help.topics.collabBody"), keywords: tr("help.topics.collabKeywords") },
  { id: "barcodes", title: tr("help.topics.barcodesTitle"), body: tr("help.topics.barcodesBody"), keywords: tr("help.topics.barcodesKeywords") },
  { id: "gradients", title: tr("help.topics.gradientsTitle"), body: tr("help.topics.gradientsBody"), keywords: tr("help.topics.gradientsKeywords") },
  { id: "selections", title: tr("help.topics.selectionsTitle"), body: tr("help.topics.selectionsBody"), keywords: tr("help.topics.selectionsKeywords") },
  { id: "export", title: tr("help.topics.exportTitle"), body: tr("help.topics.exportBody"), keywords: tr("help.topics.exportKeywords"), action: "file.export" },
  { id: "shortcuts", title: tr("help.topics.shortcutsTitle"), body: tr("help.topics.shortcutsBody"), keywords: tr("help.topics.shortcutsKeywords"), action: "help.shortcuts" },
  { id: "workspace", title: tr("help.topics.workspaceTitle"), body: tr("help.topics.workspaceBody"), keywords: tr("help.topics.workspaceKeywords") },
];

const norm = (s: string) => s.toLowerCase().replace(/[…."“”]/g, "").trim();

/** The help menu's own list of tools repeats the tools; everything after its first heading is left out. */
const flattenMenus = (menus: MenuDef[]): { path: string; entry: Extract<MenuEntry, { label: string; onSelect: () => void }> }[] => {
  const out: { path: string; entry: Extract<MenuEntry, { label: string; onSelect: () => void }> }[] = [];
  const walk = (items: MenuEntry[], path: string[], skipAfterHeading: boolean, parentDisabled: boolean) => {
    for (const item of items) {
      if (item.kind === "separator") continue;
      if (item.kind === "heading") {
        if (skipAfterHeading) return;
        continue;
      }
      if (item.kind === "submenu") {
        walk(item.items, [...path, item.label], false, parentDisabled || !!item.disabled);
        continue;
      }
      out.push({ path: path.join(" ▸ "), entry: parentDisabled ? { ...item, disabled: true } : item });
    }
  };
  for (const menu of menus) walk(menu.items, [menu.label], menu.id === "help", false);
  return out;
};

export interface HelpIndexContext {
  menus: MenuDef[];
  keymap: Keymap;
  setTool: (tool: ToolId) => void;
}

export const buildHelpIndex = ({ menus, keymap, setTool }: HelpIndexContext): HelpEntry[] => {
  const entries: HelpEntry[] = [];

  for (const t of topics()) {
    const key = t.action ? shortcutLabel(t.action, keymap) : undefined;
    entries.push({ id: `topic:${t.id}`, kind: "topic", title: t.title, body: t.body, keywords: t.keywords, keys: key ? [key] : [], show: t.show });
  }

  for (const t of TOOLS) {
    const key = toolShortcut(t.id, keymap);
    entries.push({
      id: `tool:${t.id}`,
      kind: "tool",
      title: tr("toolbar.labelTool", { label: t.label }),
      body: t.hint,
      path: tr("common.tools"),
      keys: key ? [key] : [],
      run: () => setTool(t.id),
    });
  }

  const commands = flattenMenus(menus);
  const menuLabels = new Set<string>();
  const menuKeys = new Set<string>();
  commands.forEach(({ path, entry }, i) => {
    menuLabels.add(norm(entry.label));
    if (entry.shortcut) menuKeys.add(entry.shortcut);
    entries.push({
      id: `command:${i}:${entry.label}`,
      kind: "command",
      title: entry.label,
      path,
      keys: entry.shortcut ? [entry.shortcut] : [],
      run: entry.onSelect,
      disabled: entry.disabled,
    });
  });

  // Keyboard actions no menu holds (tools are listed above, by tool).
  for (const action of SHORTCUT_ACTIONS) {
    if (action.category === "Tools") continue;
    const keys = (keymap[action.id] ?? []).map(formatBinding);
    if (keys.length === 0 || menuLabels.has(norm(action.label)) || menuKeys.has(keys[0])) continue;
    entries.push({
      id: `action:${action.id}`,
      kind: "key",
      title: action.label,
      path: shortcutCategoryLabel(action.category),
      keys,
      keywords: action.keywords,
    });
  }

  FIXED_SHORTCUTS.forEach(([keys, what], i) => {
    entries.push({ id: `fixed:${i}`, kind: "key", title: what, keys: [keys], path: tr("help.fixedKeys") });
  });

  return entries;
};

/* ---------------------------------------------------------------------
 * Search
 * ------------------------------------------------------------------ */

const squash = (s: string) => s.toLowerCase().replace(/[\s+]/g, "");

const KIND_BONUS: Record<HelpKind, number> = { topic: 3, tool: 2, command: 1, key: 0 };

/** How well an entry matches every word of the query; 0 is no match. */
export const scoreEntry = (entry: HelpEntry, query: string): number => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const title = entry.title.toLowerCase();
  const rest = [entry.path, entry.keywords, entry.body].filter(Boolean).join(" ").toLowerCase();
  const keys = entry.keys.map(squash);
  // A query that is a key ("ctrl+s", "f1") finds what that key does.
  const asKey = squash(query);
  if (asKey.length > 0 && keys.includes(asKey)) return 100 + KIND_BONUS[entry.kind];
  let score = 0;
  for (const w of words) {
    if (title.startsWith(w)) score += 12;
    else if (new RegExp(`(^|[\\s(/-])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(title)) score += 8;
    else if (title.includes(w)) score += 5;
    else if (rest.includes(w)) score += 2;
    else return 0;
  }
  return score + KIND_BONUS[entry.kind];
};

export const searchHelp = (entries: HelpEntry[], query: string, limit = 60): HelpEntry[] =>
  entries
    .map((entry, i) => ({ entry, i, score: scoreEntry(entry, query) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.entry);
