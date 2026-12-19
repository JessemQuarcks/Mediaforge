import type { ShapeKind } from "../types";
import type { ToolId } from "../lib/tools";
import { familyOf, TOOLS } from "../lib/tools";
import type { ShapeToolId } from "../lib/shapes";
import { CUSTOM_SHAPE_KINDS, DEFAULT_CUSTOM_SHAPE, SHAPE_ICONS, SHAPE_TOOLS, shapeDef, shapeToolFor } from "../lib/shapes";
import { Icon } from "./icons";
import { ariaShortcuts, toolActionId, toolShortcut, useKeymap } from "../lib/shortcuts";
import type { IconName } from "./icons";
import type { EditMode } from "../lib/modes";
import { MODE_LABELS, MODE_TOOLBAR, VECTOR_FAMILIES, homeMode, toolInMode } from "../lib/modes";
import { tr } from "../i18n";

const TOOL_ICONS: Record<ToolId, IconName> = {
  move: "move",
  hand: "hand",
  zoom: "zoom",
  text: "text",
  number: "number",
  barcode: "barcode",
  shape: "shape",
  brush: "brush",
  eraser: "eraser",
  "clone-stamp": "cloneStamp",
  "spot-heal": "spotHeal",
  dodge: "dodge",
  burn: "burn",
  sponge: "sponge",
  gradient: "gradient",
  "freeform-gradient": "freeformGradient",
  "paint-bucket": "paintBucket",
  crop: "crop",
  slice: "slice",
  measure: "measure",
  count: "countMarker",
  note: "note",
  "marquee-rect": "marqueeRect",
  "marquee-ellipse": "marqueeEllipse",
  lasso: "lasso",
  "lasso-poly": "lassoPoly",
  "object-select": "objectSelect",
  "quick-select": "quickSelect",
  "magic-wand": "magicWand",
  remove: "remove",
  pen: "pen",
  "freeform-pen": "freeformPen",
  "content-aware-trace": "traceEdges",
  "curvature-pen": "curvaturePen",
  "add-anchor": "anchorAdd",
  "delete-anchor": "anchorDelete",
  "convert-point": "anchorConvert",
  "path-select": "pathSelect",
  "direct-select": "directSelect",
  extension: "extension",
  comment: "comment",
};


/** The corner triangle that marks a tool with more behind it. */
const More = () => (
  <span
    aria-hidden="true"
    className="absolute bottom-[2px] left-[2px] h-0 w-0 border-l-[4px] border-t-[4px] border-l-transparent border-t-current opacity-60"
    style={{ transform: "rotate(180deg)" }}
  />
);

/**
 * The tool strip. Each tool's key is shown in its tooltip and as a small
 * badge, so the shortcut is learnt by using the button. The tooltips are
 * `data-help` ones (see HelpTooltips): name, key, and — with the learning
 * aids on — what the tool does, all from the tool list and the keymap.
 *
 * The Vector section holds everything that draws or edits outlines rather
 * than pixels: a button for each shape tool, the Pen tools and the path
 * selection tools, two abreast under their own heading.
 */
const Toolbar = ({
  tool,
  shapeKind,
  shapeRadius = 0,
  customShape,
  familyTools,
  colors,
  quickMask,
  onSelect,
  onShapeTool,
  onContextMenu,
  side = "left",
  onStripMenu,
  mode = "all",
  onMode,
  extensionTools,
}: {
  /**
   * The tools extensions provide (see lib/extensions): one slot for them
   * all, shown when there is at least one. It opens their list; `name` is
   * the one picked, if any.
   */
  extensionTools?: { count: number; name: string | null; onOpen: (event: React.MouseEvent) => void };
  tool: ToolId;
  /**
   * The mode the editor is arranged for: the strip shows its tools, in its
   * groups (see lib/modes). A tool of another mode in use shows at the foot
   * of the strip, borrowed, with the way to its own mode.
   */
  mode?: EditMode;
  /** Switch to another mode (the borrowed tool's own). */
  onMode?: (mode: EditMode) => void;
  /** The tool each family slot currently shows, by family id. */
  familyTools: Record<string, ToolId>;
  /** The shape the Shape tool draws; which shape button is pressed follows it. */
  shapeKind: ShapeKind;
  /** The corner radius new shapes get, mm: a rectangle with one is the Rounded rectangle tool. */
  shapeRadius?: number;
  /** The shape the Custom shape slot shows while one of the other shape tools is in use. */
  customShape?: ShapeKind;
  colors: {
    foreground: string;
    background: string;
    onForeground: (hex: string) => void;
    onBackground: (hex: string) => void;
    onSwap: () => void;
    onReset: () => void;
  };
  /** Quick Mask mode: whether the design is in it, and the way in and out. */
  quickMask?: { on: boolean; onToggle: () => void };
  onSelect: (tool: ToolId) => void;
  /** Pick a shape tool, or — with a shape kind — the Custom shape slot's shape. */
  onShapeTool?: (pick: ShapeToolId | { custom: ShapeKind }) => void;
  onContextMenu: (event: React.MouseEvent, tool: ToolId) => void;
  /** The window edge it sits on. */
  side?: "left" | "right";
  /** Right-click on the strip's background (not on a tool): where it docks. */
  onStripMenu?: (event: React.MouseEvent) => void;
}) => {
  // Tooltips and key badges follow the user's shortcuts.
  const keymap = useKeymap();
  const drawing = tool === "shape" ? shapeToolFor(shapeKind, shapeRadius) : null;
  // The custom slot shows the shape in use when it is one of its own, else the last one it drew.
  const custom: ShapeKind = CUSTOM_SHAPE_KINDS.includes(shapeKind) ? shapeKind : customShape ?? DEFAULT_CUSTOM_SHAPE;
  const customActive = tool === "shape" && drawing === null;
  /** The tool in use is not one of this mode's: it gets a slot of its own while it is. */
  const borrowed = !toolInMode(tool, mode);

  const pressed = (active: boolean) =>
    active ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]";

  /** A tool, or the family slot it stands for. `compact` is the vector section's smaller button. */
  const slotButton = (slot: ToolId, compact = false) => {
    const family = familyOf(slot);
    // A family slot shows its active member, or the one used last.
    const id: ToolId = family ? (family.tools.includes(tool) ? tool : familyTools[family.id] ?? slot) : slot;
    const def = TOOLS.find((t) => t.id === id);
    if (!def) return null;
    const active = tool === id;
    const key = toolShortcut(id, keymap);
    return (
      <button
        key={slot}
        type="button"
        data-help={`tool:${id}`}
        aria-label={tr("toolbar.labelTool", { label: def.label })}
        aria-keyshortcuts={ariaShortcuts(toolActionId(id), keymap)}
        aria-pressed={active}
        onClick={() => onSelect(id)}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(e, id);
        }}
        className={`relative flex items-center justify-center transition-colors ${compact ? "h-[22px] w-[22px] rounded-[5px]" : "h-8 w-8 rounded-[6px]"} ${pressed(active)}`}
      >
        <Icon name={TOOL_ICONS[id]} size={compact ? 13 : undefined} />
        {!!family && <More />}
        {!compact && (
          <span
            aria-hidden="true"
            className={`absolute bottom-[1px] right-[2px] text-[8px] font-semibold leading-none ${active ? "text-[var(--accent-text)] opacity-80" : "text-[var(--text-faint)]"}`}
          >
            {key}
          </span>
        )}
      </button>
    );
  };

  const vector = (
    <div role="group" aria-label={tr("toolbar.vectorTools")} className="flex shrink-0 flex-col items-center gap-0.5 rounded-[7px] bg-[var(--surface-2)] px-px pb-0.5 pt-1">
      <span aria-hidden="true" className="text-[7px] font-semibold uppercase leading-none tracking-[0.08em] text-[var(--text-faint)]">
        {tr("toolbar.vector")}
      </span>
      <div className="grid grid-cols-2 gap-0.5">
        {SHAPE_TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            data-help="shape"
            data-help-title={tr("toolbar.labelTool", { label: t.label })}
            aria-label={tr("toolbar.labelTool", { label: t.label })}
            aria-pressed={drawing === t.id}
            onClick={() => onShapeTool?.(t.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              onContextMenu(e, "shape");
            }}
            className={`relative flex h-[22px] w-[22px] items-center justify-center rounded-[5px] transition-colors ${pressed(drawing === t.id)}`}
          >
            <Icon name={t.icon} size={13} />
          </button>
        ))}
        <button
          type="button"
          data-help="shape"
          data-help-title={tr("toolbar.labelTool", { label: shapeDef(custom).label })}
          aria-label={tr("toolbar.shapeTool")}
          aria-keyshortcuts={ariaShortcuts(toolActionId("shape"), keymap)}
          aria-pressed={customActive}
          onClick={() => onShapeTool?.({ custom })}
          onContextMenu={(e) => {
            e.preventDefault();
            onContextMenu(e, "shape");
          }}
          className={`relative flex h-[22px] w-[22px] items-center justify-center rounded-[5px] transition-colors ${pressed(customActive)}`}
        >
          <Icon name={SHAPE_ICONS[custom]} size={13} />
          <More />
        </button>
        {VECTOR_FAMILIES.map((slot) => slotButton(slot, true))}
      </div>
    </div>
  );

  return (
  <nav
    aria-label={tr("common.tools")}
    data-toolbar-side={side}
    data-tour="toolbar"
    // Tooltips open towards the canvas.
    data-help-side={side === "left" ? "right" : "left"}
    onContextMenu={(e) => {
      if ((e.target as HTMLElement).closest("button, label, input") || !onStripMenu) return;
      e.preventDefault();
      onStripMenu(e);
    }}
    // A short window scrolls the strip (wheel or drag), so the colours at its foot stay reachable.
    className={`no-scrollbar flex w-12 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-[var(--border)] bg-[var(--surface)] py-2 ${
      side === "left" ? "border-r" : "border-l"
    }`}
  >
    {MODE_TOOLBAR[mode].map((group, i) => (
      <div key={i} className="flex shrink-0 flex-col items-center gap-0.5">
        {i > 0 && <span aria-hidden="true" className="my-1 h-px w-6 bg-[var(--border)]" />}
        {group === "vector" ? vector : group.map((slot) => slotButton(slot))}
      </div>
    ))}
    {extensionTools && extensionTools.count > 0 && (
      <div role="group" aria-label={tr("toolbar.extensionTools")} className="flex shrink-0 flex-col items-center gap-0.5">
        <span aria-hidden="true" className="my-1 h-px w-6 bg-[var(--border)]" />
        <button
          type="button"
          aria-label={extensionTools.name ? tr("toolbar.extensionToolName", { name: extensionTools.name }) : tr("toolbar.extensionTools")}
          aria-haspopup="menu"
          aria-pressed={tool === "extension"}
          title={extensionTools.name ? tr("toolbar.extensionToolName", { name: extensionTools.name }) : tr("toolbar.extensionTools")}
          onClick={extensionTools.onOpen}
          onContextMenu={(e) => {
            e.preventDefault();
            extensionTools.onOpen(e);
          }}
          className={`relative flex h-8 w-8 items-center justify-center rounded-[6px] transition-colors ${pressed(tool === "extension")}`}
        >
          <Icon name="extension" />
          <More />
        </button>
      </div>
    )}
    {borrowed && (
      // A tool of another mode, picked by its key (or by a command that needed it): it shows here while it is in use.
      <div role="group" aria-label={tr("toolbar.borrowedTool")} className="flex shrink-0 flex-col items-center gap-0.5">
        <span aria-hidden="true" className="my-1 h-px w-6 bg-[var(--border)]" />
        {slotButton(tool)}
        {onMode && (
          <button
            type="button"
            data-tip={tr("toolbar.switchToModeForItsTools", { mode: MODE_LABELS[homeMode(tool)] })}
            aria-label={tr("toolbar.switchToModeForItsTools", { mode: MODE_LABELS[homeMode(tool)] })}
            onClick={() => onMode(homeMode(tool))}
            className="tip tip-end rounded-[4px] px-1 text-[8px] font-semibold uppercase leading-tight tracking-[0.04em] text-[var(--accent)] hover:bg-[var(--surface-3)]"
          >
            {MODE_LABELS[homeMode(tool)]}
          </button>
        )}
      </div>
    )}

    {/* Foreground / background colours, as in Photoshop: X swaps, D resets. */}
    <div className="mt-auto flex shrink-0 flex-col items-center gap-1 pb-1 pt-3">
      <div className="relative h-9 w-9">
        <label
          data-help="control:background"
          className="absolute bottom-0 right-0 h-5 w-5 cursor-pointer rounded-[3px] border border-[var(--border-strong)] shadow"
          style={{ background: colors.background }}
        >
          <input
            type="color"
            aria-label={tr("common.backgroundColour")}
            className="sr-only"
            value={colors.background}
            onChange={(e) => colors.onBackground(e.target.value)}
          />
        </label>
        <label
          data-help="control:foreground"
          className="absolute left-0 top-0 h-5 w-5 cursor-pointer rounded-[3px] border border-[var(--border-strong)] shadow"
          style={{ background: colors.foreground }}
        >
          <input
            type="color"
            aria-label={tr("common.foregroundColour")}
            className="sr-only"
            value={colors.foreground}
            onChange={(e) => colors.onForeground(e.target.value)}
          />
        </label>
      </div>
      <div className="flex gap-0.5">
        <button
          type="button"
          data-help="action:edit.swapColors"
          aria-keyshortcuts={ariaShortcuts("edit.swapColors", keymap)}
          aria-label={tr("toolbar.swapColours")}
          onClick={colors.onSwap}
          className="flex h-4 w-4 items-center justify-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
        >
          <Icon name="swap" size={11} />
        </button>
        <button
          type="button"
          data-help="action:edit.defaultColors"
          aria-keyshortcuts={ariaShortcuts("edit.defaultColors", keymap)}
          aria-label={tr("toolbar.defaultColours")}
          onClick={colors.onReset}
          className="flex h-4 w-4 items-center justify-center rounded text-[9px] font-bold text-[var(--text-faint)] hover:text-[var(--text)]"
        >
          ◩
        </button>
      </div>
      {quickMask && (
        // As in Photoshop, under the colours: the selection as a mask to paint.
        <button
          type="button"
          data-help="action:select.quickMask"
          aria-keyshortcuts={ariaShortcuts("select.quickMask", keymap)}
          aria-label={tr("toolbar.quickMaskMode")}
          aria-pressed={quickMask.on}
          title={tr("toolbar.quickMaskMode")}
          onClick={quickMask.onToggle}
          className={`mt-1 flex h-6 w-8 items-center justify-center rounded-[5px] border ${
            quickMask.on
              ? "border-[var(--accent)] bg-[var(--accent-soft)]"
              : "border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-3)]"
          }`}
        >
          <span aria-hidden="true" className="h-3 w-4 rounded-[2px] border border-[var(--text-dim)]" style={{ background: quickMask.on ? "rgba(255,0,0,0.55)" : "transparent" }}>
            <span className="mx-auto mt-[2px] block h-1.5 w-1.5 rounded-full border border-dashed border-[var(--text-dim)]" />
          </span>
        </button>
      )}
    </div>
  </nav>
  );
};

export default Toolbar;
