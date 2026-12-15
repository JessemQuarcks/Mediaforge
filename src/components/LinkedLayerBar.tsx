import { Icon } from "./icons";
import { tr } from "../i18n";

const button =
  "inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] px-2 text-[11px] font-medium text-[var(--text-dim)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text)]";
const check = "flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[11px] text-[var(--text)] hover:bg-[var(--surface-3)]";

/**
 * Shown over the canvas while a linked layer is selected: which of the
 * link's layers this is, stepping to the same layer on the next or previous
 * design, and whether an edit here reaches the others.
 */
const LinkedLayerBar = ({
  index,
  total,
  designName,
  sync,
  geometry,
  onStep,
  onSync,
  onGeometry,
  onUnlink,
}: {
  /** This layer's place among the link's layers, from 0. */
  index: number;
  total: number;
  /** The design this layer is on. */
  designName: string;
  sync: boolean;
  geometry: boolean;
  onStep: (direction: 1 | -1) => void;
  onSync: (on: boolean) => void;
  onGeometry: (on: boolean) => void;
  onUnlink: () => void;
}) => (
  <div
    role="toolbar"
    aria-label={tr("linkedLayerBar.linkedLayer")}
    className="pointer-events-auto absolute left-1/2 top-3 z-30 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-2xl"
  >
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-[11px] font-medium text-[var(--text)]" title={tr("linkedLayerBar.onDesignname", { designName })}>
      <span className="text-[var(--accent)]">
        <Icon name="link" size={12} />
      </span>
      {tr("linkedLayerBar.linkedIndexOfTotal", { index: index + 1, total })}
    </span>
    <button type="button" className={button} aria-label={tr("linkedLayerBar.previousLinkedLayer")} title={tr("linkedLayerBar.theSameLayerOnThePrevious")} onClick={() => onStep(-1)}>
      <span className="rotate-180">
        <Icon name="chevron" size={11} />
      </span>
    </button>
    <button type="button" className={button} aria-label={tr("linkedLayerBar.nextLinkedLayer")} title={tr("linkedLayerBar.theSameLayerOnTheNext")} onClick={() => onStep(1)}>
      <Icon name="chevron" size={11} />
    </button>
    <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border)]" />
    <label className={check} title={sync ? tr("linkedLayerBar.anEditToThisLayerIs") : tr("linkedLayerBar.editsStayOnThisLayerTick")}>
      <input type="checkbox" checked={sync} onChange={(e) => onSync(e.target.checked)} />
      {tr("linkedLayerBar.syncEdits")}
    </label>
    <label className={`${check} ${sync ? "" : "opacity-50"}`} title={tr("linkedLayerBar.whetherMovingResizingAndRotatingAre")}>
      <input type="checkbox" checked={geometry} disabled={!sync} onChange={(e) => onGeometry(e.target.checked)} />
      {tr("linkedLayerBar.positionSize")}
    </label>
    <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border)]" />
    <button type="button" className={button} title={tr("linkedLayerBar.takeThisLayerOutOfThe")} onClick={onUnlink}>
      {tr("linkedLayerBar.unlink")}
    </button>
  </div>
);

export default LinkedLayerBar;
