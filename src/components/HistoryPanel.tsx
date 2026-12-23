/**
 * The History panel: every undo step, oldest first, as in Photoshop. The
 * highlighted row is the state on screen; rows below it are steps that have
 * been undone (dimmed) and come back with Redo or a click. Clicking any row
 * goes straight to that state; making an edit there drops the dimmed rows.
 */
import { useEffect, useRef } from "react";
import type { HistoryItem } from "../lib/history";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { tr } from "../i18n";
import { formatTime } from "../i18n/format";

export interface HistoryPanelProps {
  items: HistoryItem[];
  /** Index into `items` of the state showing. */
  cursor: number;
  /** The design being edited, and every design's name, to mark steps made in another tab. */
  activeId: string | null;
  designNames: Record<string, string>;
  canUndo: boolean;
  canRedo: boolean;
  onJump: (id: number) => void;
  /** Compare the label as it is now with the label as this step left it. */
  onCompare?: (id: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
}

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

const time = (at: number) => formatTime(at, { seconds: true });

const HistoryPanel = ({ items, cursor, activeId, designNames, canUndo, canRedo, onJump, onCompare, onUndo, onRedo, onClear }: HistoryPanelProps) => {
  const listRef = useRef<HTMLOListElement>(null);

  // Keep the state on screen in view as steps are added, undone and redone.
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>('[aria-current="step"]');
    row?.scrollIntoView?.({ block: "nearest" });
  }, [cursor, items.length]);

  const steps = items.length - 1;
  const undone = items.length - 1 - cursor;

  return (
    <div className="flex flex-col">
      <ol
        ref={listRef}
        aria-label={tr("historyPanel.history")}
        className="flex max-h-72 min-h-[3.5rem] flex-col gap-px overflow-y-auto p-1.5"
        onKeyDown={(e) => {
          // Up and Down step through history, as in Photoshop's panel — and stay the panel's at either end
          // (where there is nowhere to step to), rather than nudging the layer instead.
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          if (e.key === "ArrowUp" && cursor > 0) onJump(items[cursor - 1].id);
          else if (e.key === "ArrowDown" && cursor < items.length - 1) onJump(items[cursor + 1].id);
        }}
      >
        {items.map((item, i) => {
          const isCurrent = i === cursor;
          const isUndone = i > cursor;
          const elsewhere = item.designId && item.designId !== activeId ? designNames[item.designId] : undefined;
          const label = item.label;
          return (
            <li key={item.id} className="group flex items-center gap-px">
              <button
                type="button"
                aria-current={isCurrent ? "step" : undefined}
                title={tr("historyPanel.labelInElsewhereAtUndoneClick", { label, elsewhere: elsewhere ? elsewhere : "", elsewhere2: !!(elsewhere), at: time(item.at), isUndone })}
                onClick={() => !isCurrent && onJump(item.id)}
                className={`flex min-w-0 flex-1 cursor-default items-center gap-2 rounded-[5px] px-1.5 py-1 text-left text-[11.5px] ${
                  isCurrent
                    ? "bg-[var(--accent-soft)] text-[var(--text)]"
                    : isUndone
                      ? "text-[var(--text-faint)] italic hover:bg-[var(--surface-3)]"
                      : "text-[var(--text-dim)] hover:bg-[var(--surface-3)]"
                }`}
              >
                <span aria-hidden="true" className="flex w-3.5 shrink-0 justify-center">
                  {i === 0 ? <Icon name="image" size={12} /> : isCurrent ? <Icon name="chevron" size={10} /> : null}
                </span>
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {elsewhere && <span className="max-w-[40%] shrink-0 truncate text-[10px] text-[var(--text-faint)]">{elsewhere}</span>}
              </button>
              {onCompare && !isCurrent && !elsewhere && (
                <button
                  type="button"
                  aria-label={tr("historyPanel.compareWithLabel", { label })}
                  title={tr("historyPanel.compareTheLabelNowWithThis")}
                  onClick={() => onCompare(item.id)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--text-faint)] opacity-0 hover:bg-[var(--surface-3)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <span aria-hidden="true" className="text-[12px] leading-none">◫</span>
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <div className="flex items-center gap-0.5 border-t border-[var(--border)] px-1.5 py-1">
        <span className="min-w-0 flex-1 truncate text-[10.5px] text-[var(--text-faint)]" aria-live="polite">
          {steps === 0 ? tr("historyPanel.noStepsYet") : tr("historyPanel.stepsStepUndone", { steps, undone: undone ? undone : "", undone2: !!(undone) })}
        </span>
        <FooterButton label={tr("common.undo")} icon="undo" disabled={!canUndo} onClick={onUndo} />
        <FooterButton label={tr("common.redo")} icon="redo" disabled={!canRedo} onClick={onRedo} />
        <FooterButton label={tr("historyPanel.clearHistory")} icon="trash" disabled={steps === 0} onClick={onClear} />
      </div>
    </div>
  );
};

export default HistoryPanel;
