import { useState } from "react";
import type { LabelElement } from "../types";
import type { AiApi } from "../lib/ai/useAi";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { tr } from "../i18n";

const Action = ({
  icon,
  label,
  onClick,
  disabled,
  title,
  primary,
}: {
  icon?: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  primary?: boolean;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={title ?? label}
    className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
      primary
        ? "bg-[var(--accent)] text-[var(--accent-text)] hover:brightness-110"
        : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
    }`}
  >
    {icon && <Icon name={icon} size={13} />}
    {label}
  </button>
);

export interface TaskBarProps {
  ai: AiApi;
  hasSelection: boolean;
  /** Something is computing a selection right now. */
  busy: string | null;
  selected: LabelElement | null;
  onFill: (prompt: string) => void;
  onRemove: () => void;
  onRefine: () => void;
  onInvert: () => void;
  onMask: () => void;
  onDeselect: () => void;
  onSelectSubject: () => void;
  onRemoveBackground: () => void;
  onSimilar: () => void;
  onExpand: () => void;
  /** Edit ▸ Fill… for the selection. */
  onFillDialog?: () => void;
  /** The Fill dialog on Content-Aware. */
  onContentAwareFill?: () => void;
}

/**
 * The contextual task bar under the label: the next likely steps for what
 * is selected — a pixel selection, or an image layer — one click away.
 */
const TaskBar = ({
  ai,
  hasSelection,
  busy,
  selected,
  onFill,
  onRemove,
  onRefine,
  onInvert,
  onMask,
  onDeselect,
  onSelectSubject,
  onRemoveBackground,
  onSimilar,
  onExpand,
  onFillDialog,
  onContentAwareFill,
}: TaskBarProps) => {
  const [prompt, setPrompt] = useState("");
  const [prompting, setPrompting] = useState(false);
  const job = ai.job;
  const pixelLayer = selected && (selected.type === "image" || selected.type === "raster") ? selected : null;

  let body: JSX.Element | null = null;
  if (job || busy) {
    const pct = job?.progress.fraction;
    body = (
      <div role="status" className="flex min-w-[16rem] items-center gap-2 px-2">
        <span aria-hidden="true" className="ai-spinner" />
        <span className="text-[11px] font-medium text-[var(--text)]">{job?.label ?? busy}…</span>
        {pct !== null && pct !== undefined && (
          <span className="text-[11px] tabular-nums text-[var(--text-faint)]">{Math.round(pct * 100)}%</span>
        )}
        {job?.progress.message && <span className="max-w-[14rem] truncate text-[10.5px] text-[var(--text-faint)]">{job.progress.message}</span>}
        {job && <Action label={tr("common.cancel")} onClick={ai.cancel} />}
      </div>
    );
  } else if (hasSelection && prompting) {
    body = (
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          onFill(prompt);
          setPrompting(false);
        }}
      >
        <input
          autoFocus
          aria-label={tr("taskBar.generativeFillPrompt")}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setPrompting(false))}
          placeholder={tr("taskBar.describeWhatToAddOptional")}
          className="h-7 w-64 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11.5px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
        />
        <button
          type="submit"
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-2.5 text-[11px] font-medium text-[var(--accent-text)] hover:brightness-110"
        >
          <Icon name="sparkle" size={12} /> {tr("taskBar.generate")}
        </button>
        <Action label={tr("taskBar.back")} onClick={() => setPrompting(false)} />
      </form>
    );
  } else if (hasSelection) {
    const canFill = ai.can("inpaint") || ai.can("remove");
    body = (
      <>
        <Action
          primary
          icon="sparkle"
          label={tr("common.generativeFill")}
          onClick={() => setPrompting(true)}
          disabled={!canFill}
          title={canFill ? tr("taskBar.fillTheSelectionFromAPrompt") : tr("taskBar.needsTheLocalAiServerSee")}
        />
        <Action icon="remove" label={tr("common.remove")} onClick={onRemove} disabled={!canFill} title={tr("taskBar.removeWhatIsSelectedAiNo")} />
        <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--border)]" />
        {onContentAwareFill && (
          <Action icon="paintBucket" label={tr("taskBar.contentAwareFill")} onClick={onContentAwareFill} title={tr("taskBar.rebuildTheSelectionFromItsSurroundings")} />
        )}
        {onFillDialog && <Action icon="paintBucket" label={tr("common.fill2")} onClick={onFillDialog} title={tr("taskBar.fillTheSelectionWithAColour")} />}
        {(onContentAwareFill || onFillDialog) && <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--border)]" />}
        <Action icon="refine" label={tr("common.selectAndMask2")} onClick={onRefine} />
        <Action icon="invertSelection" label={tr("common.invert")} onClick={onInvert} />
        <Action icon="mask" label={tr("taskBar.mask")} onClick={onMask} disabled={!selected} title={tr("taskBar.addALayerMaskFromThe")} />
        <Action icon="deselect" label={tr("common.deselect")} onClick={onDeselect} />
      </>
    );
  } else if (pixelLayer) {
    const can = ai.can("subject");
    body = (
      <>
        <Action icon="subject" label={tr("common.selectSubject")} onClick={onSelectSubject} disabled={!can} />
        <Action icon="mask" label={tr("common.removeBackground")} onClick={onRemoveBackground} disabled={!can} />
        <Action icon="sparkle" label={tr("common.generateSimilar")} onClick={onSimilar} disabled={!ai.can("variations")} />
        {pixelLayer.type === "image" && (
          <Action icon="expand" label={tr("common.expand")} onClick={onExpand} disabled={!ai.can("inpaint") && !ai.can("remove")} />
        )}
      </>
    );
  }

  if (!body) return null;
  return (
    <div
      role="toolbar"
      aria-label={tr("taskBar.contextualTaskBar")}
      className="pointer-events-auto absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-0.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-2xl"
    >
      {body}
    </div>
  );
};

export default TaskBar;
