import type { LabelElement, Unit } from "../types";
import { usePointerMm } from "../lib/pointerStore";
import { fromMm, round } from "../lib/units";
import { MAX_ZOOM, MIN_ZOOM } from "../lib/zoom";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import ZoomField from "./ZoomField";
import { tr } from "../i18n";
import { numberText } from "../i18n/format";

const fmt = (mm: number, unit: Unit) => numberText(round(fromMm(mm, unit), unit === "cm" ? 2 : 1));

const ZoomButton = ({ label, title, icon, disabled, onClick }: { label: string; title: string; icon: IconName; disabled?: boolean; onClick: () => void }) => (
  <button
    type="button"
    aria-label={label}
    title={title}
    disabled={disabled}
    onClick={onClick}
    className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-30"
  >
    <Icon name={icon} size={12} />
  </button>
);

/** Cursor position and selection size as read-outs, and the zoom: step it, type a percentage, or fit the label. */
const StatusBar = ({
  hint,
  unit,
  selected,
  selectedCount,
  zoom,
  previewNumber,
  missingFonts,
  onShowFonts,
  memory,
  onMemory,
  autosave,
  onAutosave,
  proof,
  onProof,
}: {
  hint: string;
  unit: Unit;
  selected: LabelElement | null;
  selectedCount: number;
  zoom: {
    scale: number;
    /** The zoom is following the window: the whole label, as large as it fits. */
    isFit: boolean;
    onZoom: (scale: number) => void;
    onStep: (direction: 1 | -1) => void;
    onFit: () => void;
  };
  previewNumber: number;
  missingFonts: number;
  onShowFonts: () => void;
  /** The editor's memory at the last check, if there was one. */
  memory: string | null;
  onMemory: () => void;
  /** Autosave, in a word or two ("Saved 14:32"), and whether it needs attention. */
  autosave?: { label: string; title: string; alert: boolean } | null;
  onAutosave?: () => void;
  /** Colour management while the canvas is proofing or warning: what against, and whether the design has colours that won't print. */
  proof?: { label: string; title: string; alert: boolean } | null;
  onProof?: () => void;
}) => {
  const pointer = usePointerMm();
  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 border-t border-[var(--border)] bg-[var(--surface)] px-3 text-[10.5px] text-[var(--text-faint)]">
      <span className="min-w-0 flex-1 truncate" title={hint}>
        {hint}
      </span>
      {missingFonts > 0 && (
        <button
          type="button"
          onClick={onShowFonts}
          className="shrink-0 font-medium text-[var(--danger)] hover:underline"
          title={tr("statusBar.showTheFontsPanel")}
        >
          {tr("statusBar.missingfontsFontMissingFonts", { missingFonts })}
        </button>
      )}
      <span className="shrink-0 tabular-nums">
        {selectedCount > 1
          ? tr("statusBar.selectedcountLayersSelected", { selectedCount })
          : selected
            ? `${selected.name}: ${fmt(selected.width, unit)} × ${fmt(selected.height, unit)} ${unit}`
            : tr("statusBar.noSelection")}
      </span>
      <span className="w-28 shrink-0 tabular-nums">
        {pointer ? `X ${fmt(pointer.x, unit)}  Y ${fmt(pointer.y, unit)} ${unit}` : ""}
      </span>
      <span className="shrink-0">{tr("statusBar.previewingPreviewnumber", { previewNumber })}</span>
      {proof && (
        <button
          type="button"
          onClick={onProof}
          data-testid="proof-status"
          className={`max-w-[18rem] shrink-0 truncate hover:underline ${proof.alert ? "font-medium text-[var(--danger)]" : "hover:text-[var(--text)]"}`}
          title={proof.title}
        >
          {proof.label}
        </button>
      )}
      {autosave && (
        <button
          type="button"
          onClick={onAutosave}
          data-testid="autosave-status"
          className={`shrink-0 tabular-nums hover:underline ${autosave.alert ? "font-medium text-[var(--danger)]" : "hover:text-[var(--text)]"}`}
          title={autosave.title}
        >
          {autosave.label}
        </button>
      )}
      <button
        type="button"
        onClick={onMemory}
        className="shrink-0 tabular-nums hover:text-[var(--text)] hover:underline"
        title={tr("statusBar.memoryScratchDisksCheckWhatThe")}
      >
        {memory ? tr("statusBar.memoryMemory", { memory }) : tr("statusBar.memory")}
      </button>
      <div role="group" aria-label={tr("common.zoom")} className="flex shrink-0 items-center gap-0.5">
        <ZoomButton label={tr("common.zoomOut")} title={tr("common.zoomOut2")} icon="zoomOut" disabled={zoom.scale <= MIN_ZOOM + 0.001} onClick={() => zoom.onStep(-1)} />
        <ZoomField scale={zoom.scale} onZoom={zoom.onZoom} onStep={zoom.onStep} />
        <ZoomButton label={tr("common.zoomIn")} title={tr("common.zoomIn2")} icon="zoom" disabled={zoom.scale >= MAX_ZOOM - 0.001} onClick={() => zoom.onStep(1)} />
        <button
          type="button"
          aria-pressed={zoom.isFit}
          title={tr("common.fitOnScreenCtrl0")}
          onClick={zoom.onFit}
          className={`ml-0.5 h-[18px] shrink-0 rounded-[4px] px-1.5 ${
            zoom.isFit ? "bg-[var(--accent-soft)] text-[var(--text)]" : "hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
          }`}
        >
          {tr("common.fit")}
        </button>
      </div>
    </footer>
  );
};

export default StatusBar;
