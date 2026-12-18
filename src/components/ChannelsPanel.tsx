/**
 * The Channels panel: the composite, the red, green and blue channels, and
 * the alpha channels (saved selections). An eye on every row decides what
 * the canvas shows; clicking a row shows that channel alone and sends edits
 * to it. The footer loads a channel as a selection, saves the selection as
 * a channel, and adds or deletes alpha channels, as in Photoshop.
 */
import { memo, useEffect, useState } from "react";
import type { AlphaChannel, LabelDesign } from "../types";
import type { ChannelView, ColorChannel, EyeKey } from "../lib/channels/channels";
import { COLOR_CHANNELS, COLOR_CHANNEL_NAMES, OVERLAY_FILTER_ID, SELECTED_FILTER_ID, VIEW_FILTER_SETS, viewFilterCss, viewFilterId, viewMatrix } from "../lib/channels/channels";
import type { ChannelSource } from "../lib/channels/useChannels";
import type { SelectionMode } from "../lib/selection/mask";
import { modeFromModifiers } from "../lib/selection/mask";
import { PX_PER_MM } from "../lib/units";
import Label from "./Label";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { tr } from "../i18n";

/**
 * The SVG filters the channel views are made of, referenced by id from CSS
 * (`filter: url(#…)`). Mounted once, by the app.
 */
export const ChannelFilters = () => (
  <svg aria-hidden="true" width="0" height="0" style={{ position: "absolute", width: 0, height: 0 }}>
    <defs>
      {VIEW_FILTER_SETS.map((set) => (
        <filter key={set.join("") || "none"} id={viewFilterId(set) ?? undefined} colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values={viewMatrix(set) ?? undefined} />
        </filter>
      ))}
      {/* A grey channel picture as a 50% red film over its dark (unselected) parts. */}
      {/* Kept to the picture's own box: a filter's default region reaches past it, and the film would too. */}
      <filter id={OVERLAY_FILTER_ID} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 0  0 0 0 0 0  -0.5 0 0 0 0.5" />
      </filter>
      {/* The other way round: the film over its light (selected) parts. */}
      <filter id={SELECTED_FILTER_ID} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 0  0 0 0 0 0  0.5 0 0 0 0" />
      </filter>
    </defs>
  </svg>
);

export interface ChannelsPanelProps {
  design: LabelDesign;
  /** The serial number the canvas is previewing. */
  number: number;
  alpha: AlphaChannel[];
  /** A grey document: just "Gray" and the alpha channels. */
  gray: boolean;
  view: ChannelView;
  hasPixelSelection: boolean;
  onComposite: () => void;
  /** Click a colour channel; Shift-click adds it to (or takes it from) the ones targeted. */
  onColor: (channel: ColorChannel, extend: boolean) => void;
  onAlpha: (id: string) => void;
  /** Click an eye; Alt-click shows that channel alone. */
  onEye: (key: EyeKey, solo: boolean) => void;
  /** Load as a selection; Ctrl/⌘-click on a thumbnail does the same, with Shift / Alt to add / subtract. */
  onLoad: (source: ChannelSource, mode?: SelectionMode) => void;
  onSaveSelection: () => void;
  onNew: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onContextMenu: (event: React.MouseEvent, source: ChannelSource) => void;
}

const THUMB_W = 32;
const THUMB_H = 22;
/** Thumbnails redraw once edits have paused for this long, ms (as the Navigator's does). */
const THUMB_DELAY = 250;

/** The label drawn small, through a channel's filter. */
const LabelThumb = memo(function LabelThumb({ design, number, filter }: { design: LabelDesign; number: number; filter?: string }) {
  const [shown, setShown] = useState({ design, number });
  useEffect(() => {
    const timer = window.setTimeout(() => setShown({ design, number }), THUMB_DELAY);
    return () => window.clearTimeout(timer);
  }, [design, number]);
  const stale = shown.design.id !== design.id || shown.design.width !== design.width || shown.design.height !== design.height;
  const now = stale ? { design, number } : shown;
  const scale = Math.min(THUMB_W / (design.width * PX_PER_MM), THUMB_H / (design.height * PX_PER_MM));
  return (
    <span aria-hidden="true" className="pointer-events-none block" style={{ filter }}>
      <Label design={now.design} number={now.number} scale={scale} hidePlaceholders />
    </span>
  );
});

const ThumbFrame = ({ children, onLoad }: { children: React.ReactNode; onLoad: (mode: SelectionMode) => void }) => (
  <span
    role="presentation"
    className="flex h-[24px] w-[34px] shrink-0 items-center justify-center overflow-hidden rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface-1)]"
    onClick={(e) => {
      // Ctrl/⌘-click the thumbnail: load as a selection.
      if (!(e.ctrlKey || e.metaKey)) return;
      e.stopPropagation();
      onLoad(modeFromModifiers(e, "new"));
    }}
  >
    {children}
  </span>
);

const FooterButton = ({ label, icon, onClick, disabled }: { label: string; icon: IconName; onClick: () => void; disabled?: boolean }) => (
  <button
    type="button"
    aria-label={label}
    data-tip={label}
    disabled={disabled}
    onClick={onClick}
    className="tip flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-dim)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-30"
  >
    <Icon name={icon} size={13} />
  </button>
);

interface RowProps {
  name: string;
  title: string;
  visible: boolean;
  active: boolean;
  thumb: React.ReactNode;
  onPick: (e: { shiftKey: boolean }) => void;
  onEye: (solo: boolean) => void;
  onLoad: (mode: SelectionMode) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  /** Alpha channels rename in place on a double-click. */
  onRename?: (name: string) => void;
}

const Row = ({ name, title, visible, active, thumb, onPick, onEye, onLoad, onContextMenu, onRename }: RowProps) => {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = () => {
    if (draft?.trim() && draft.trim() !== name) onRename?.(draft.trim());
    setDraft(null);
  };
  return (
    <li
      role="option"
      aria-selected={active}
      aria-label={name}
      title={title}
      tabIndex={0}
      onClick={(e) => onPick(e)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick(e);
        }
      }}
      onDoubleClick={() => onRename && setDraft(name)}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e);
      }}
      className={`flex cursor-default items-center gap-2 rounded-[5px] px-1 py-1 ${
        active ? "bg-[var(--accent-soft)] text-[var(--text)]" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)]"
      }`}
    >
      <button
        type="button"
        aria-label={visible ? tr("channelsPanel.hideNameChannel", { name }) : tr("channelsPanel.showNameChannel", { name })}
        aria-pressed={visible}
        onClick={(e) => {
          e.stopPropagation();
          onEye(e.altKey);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] hover:bg-[var(--surface-3)] ${
          visible ? "text-[var(--text)]" : "text-[var(--text-faint)]"
        }`}
      >
        <Icon name={visible ? "eye" : "eyeOff"} size={13} />
      </button>
      <ThumbFrame onLoad={onLoad}>{thumb}</ThumbFrame>
      {draft !== null ? (
        <input
          autoFocus
          aria-label={tr("channelsPanel.channelName")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onBlur={finish}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") finish();
            if (e.key === "Escape") setDraft(null);
          }}
          className="h-5 min-w-0 flex-1 rounded-[4px] border border-[var(--accent)] bg-[var(--surface-2)] px-1 text-[11.5px] text-[var(--text)] outline-none"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate text-[11.5px]">{name}</span>
      )}
    </li>
  );
};

const ChannelsPanel = ({
  design,
  number,
  alpha,
  gray,
  view,
  hasPixelSelection,
  onComposite,
  onColor,
  onAlpha,
  onEye,
  onLoad,
  onSaveSelection,
  onNew,
  onRename,
  onDelete,
  onContextMenu,
}: ChannelsPanelProps) => {
  const target = view.target;
  const targeted = (c: ColorChannel) => target.kind === "color" && target.channels.includes(c);
  const allColor = target.kind === "color" && target.channels.length === 3;
  const compositeName = gray ? tr("common.gray") : "RGB";

  // The footer acts on one channel: the one targeted (the composite, when all colour channels are).
  const current: ChannelSource =
    target.kind === "alpha"
      ? { kind: "alpha", id: target.id }
      : target.channels.length === 1
        ? { kind: "color", channel: target.channels[0] }
        : { kind: "composite" };
  const currentAlpha = target.kind === "alpha" ? target.id : null;

  return (
    <div className="flex flex-col">
      <ul role="listbox" aria-label={tr("common.channels")} aria-multiselectable="true" className="flex flex-col gap-px p-1.5">
        <Row
          name={compositeName}
          title={gray ? tr("channelsPanel.thePicturesOneGreyChannel") : tr("channelsPanel.theCompositeAllThreeColourChannels")}
          visible={view.shown.length === 3}
          active={allColor}
          thumb={<LabelThumb design={design} number={number} />}
          onPick={onComposite}
          onEye={(solo) => onEye({ kind: "composite" }, solo)}
          onLoad={(mode) => onLoad({ kind: "composite" }, mode)}
          onContextMenu={(e) => onContextMenu(e, { kind: "composite" })}
        />
        {!gray &&
          COLOR_CHANNELS.map((c) => (
            <Row
              key={c}
              name={COLOR_CHANNEL_NAMES[c]}
              title={tr("channelsPanel.theColorchannelnamesChannelClickToSee", { colorChannelNames: COLOR_CHANNEL_NAMES[c].toLowerCase() })}
              visible={view.shown.includes(c)}
              active={targeted(c)}
              thumb={<LabelThumb design={design} number={number} filter={viewFilterCss([c])} />}
              onPick={(e) => onColor(c, e.shiftKey)}
              onEye={(solo) => onEye({ kind: "color", channel: c }, solo)}
              onLoad={(mode) => onLoad({ kind: "color", channel: c }, mode)}
              onContextMenu={(e) => onContextMenu(e, { kind: "color", channel: c })}
            />
          ))}
        {alpha.map((ch) => (
          <Row
            key={ch.id}
            name={ch.name}
            title={tr("channelsPanel.anAlphaChannelASavedSelection")}
            visible={view.alphaShown.includes(ch.id)}
            active={currentAlpha === ch.id}
            thumb={<img src={ch.src} alt="" draggable={false} className="h-full w-full object-contain" />}
            onPick={() => onAlpha(ch.id)}
            onEye={(solo) => onEye({ kind: "alpha", id: ch.id }, solo)}
            onLoad={(mode) => onLoad({ kind: "alpha", id: ch.id }, mode)}
            onContextMenu={(e) => onContextMenu(e, { kind: "alpha", id: ch.id })}
            onRename={(name) => onRename(ch.id, name)}
          />
        ))}
      </ul>
      <div className="flex items-center justify-end gap-0.5 border-t border-[var(--border)] px-1.5 py-1">
        <FooterButton label={tr("channelsPanel.loadChannelAsASelection")} icon="pathToSelection" onClick={() => onLoad(current)} />
        <FooterButton label={tr("channelsPanel.saveSelectionAsAChannel")} icon="mask" disabled={!hasPixelSelection} onClick={onSaveSelection} />
        <FooterButton label={tr("channelsPanel.createNewChannel")} icon="plus" onClick={onNew} />
        <FooterButton label={tr("channelsPanel.deleteChannel")} icon="trash" disabled={!currentAlpha} onClick={() => currentAlpha && onDelete(currentAlpha)} />
      </div>
    </div>
  );
};

export default ChannelsPanel;
