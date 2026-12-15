/**
 * The Timeline panel: a frame animation made from the layers. Each frame
 * remembers which layers show and where they sit; the frame selected is the
 * one the canvas shows, and moving a layer or clicking an eye there changes
 * that frame. Under the frames: play the loop on the canvas, how many times
 * it repeats, add / duplicate / reorder / delete, and Export GIF.
 */
import { memo, useEffect, useMemo, useState } from "react";
import type { AnimationFrame, LabelDesign } from "../types";
import { MAX_DELAY, MAX_LOOPS, MIN_DELAY, applyFrame, durationOf } from "../lib/animation/frames";
import { PX_PER_MM } from "../lib/units";
import Label from "./Label";
import { Button } from "./controls";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { tr } from "../i18n";

export interface TimelinePanelProps {
  design: LabelDesign;
  /** The serial number the canvas is previewing. */
  number: number;
  frames: AnimationFrame[];
  currentId: string | null;
  /** The frame a running preview is showing. */
  playingId: string | null;
  /** How many times the animation plays; 0 is forever. */
  loop: number;
  canAdd: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  /** Move a frame so it plays at this position (0 is first). */
  onMove: (id: string, to: number) => void;
  /** ms. */
  onDelay: (id: string, delay: number) => void;
  onLoop: (loop: number) => void;
  onPlay: () => void;
  onStop: () => void;
  onExport: () => void;
  onContextMenu: (event: React.MouseEvent, id: string) => void;
}

const THUMB_W = 64;
const THUMB_H = 44;
/** Thumbnails redraw once edits have paused for this long, ms (as the Navigator's does). */
const THUMB_DELAY = 250;

/** The label as a frame has it, small. */
const FrameThumb = memo(function FrameThumb({ design, frame, number }: { design: LabelDesign; frame: AnimationFrame; number: number }) {
  const posed = useMemo(() => applyFrame(design, frame), [design, frame]);
  const [shown, setShown] = useState({ posed, number });
  useEffect(() => {
    const timer = window.setTimeout(() => setShown({ posed, number }), THUMB_DELAY);
    return () => window.clearTimeout(timer);
  }, [posed, number]);
  const stale = shown.posed.id !== design.id || shown.posed.width !== design.width || shown.posed.height !== design.height;
  const now = stale ? { posed, number } : shown;
  const scale = Math.min(THUMB_W / (design.width * PX_PER_MM), THUMB_H / (design.height * PX_PER_MM));
  return (
    <span aria-hidden="true" className="pointer-events-none block">
      <Label design={now.posed} number={now.number} scale={scale} hidePlaceholders />
    </span>
  );
});

/** A delay as it is typed: seconds, without trailing zeros. */
const seconds = (ms: number) => String(Math.round(ms / 10) / 100);

/** How long a frame shows, in seconds. Enter or leaving the field sets it; anything that isn't a time puts the old one back. */
const DelayField = ({ label, delay, onChange }: { label: string; delay: number; onChange: (ms: number) => void }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const value = Number(draft.trim().replace(",", "."));
    setDraft(null);
    if (!draft.trim() || !Number.isFinite(value)) return;
    const ms = Math.min(MAX_DELAY, Math.max(MIN_DELAY, Math.round(value * 100) * 10));
    if (ms !== delay) onChange(ms);
  };
  return (
    <span className="flex items-center gap-0.5 text-[10.5px] text-[var(--text-faint)]">
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        title={tr("timelinePanel.howLongThisFrameShowsIn", { minDelay: MIN_DELAY / 1000, maxDelay: MAX_DELAY / 1000 })}
        value={draft ?? seconds(delay)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
        className="h-[18px] w-9 rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1 text-center text-[10.5px] tabular-nums text-[var(--text)] outline-none focus:border-[var(--accent)]"
      />
      s
    </span>
  );
};

const FooterButton = ({ label, icon, onClick, disabled, turn }: { label: string; icon: IconName; onClick: () => void; disabled?: boolean; turn?: boolean }) => (
  <button
    type="button"
    aria-label={label}
    data-tip={label}
    disabled={disabled}
    onClick={onClick}
    className="tip flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-dim)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-30"
  >
    {/* The arrows are drawn pointing up and down: frames run left to right. */}
    <span className={turn ? "flex -rotate-90" : "flex"}>
      <Icon name={icon} size={13} />
    </span>
  </button>
);

const fieldClass =
  "h-6 rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] px-1 text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]";

type LoopKind = "forever" | "once" | "count";

/** How many times it plays: forever, once, or a number of times. */
const LoopControl = ({ loop, onLoop }: { loop: number; onLoop: (loop: number) => void }) => {
  const kind: LoopKind = loop === 0 ? "forever" : loop === 1 ? "once" : "count";
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Math.round(Number(draft));
    setDraft(null);
    if (draft.trim() && Number.isFinite(n) && n >= 1) onLoop(Math.min(MAX_LOOPS, n));
  };
  return (
    <span className="flex items-center gap-1">
      <select
        aria-label={tr("timelinePanel.looping")}
        title={tr("timelinePanel.howManyTimesTheAnimationPlays")}
        value={kind}
        onChange={(e) => {
          const next = e.target.value as LoopKind;
          onLoop(next === "forever" ? 0 : next === "once" ? 1 : Math.max(2, loop || 3));
        }}
        className={`${fieldClass} cursor-pointer`}
      >
        <option value="forever">{tr("timelinePanel.forever")}</option>
        <option value="once">{tr("timelinePanel.once")}</option>
        <option value="count">{tr("timelinePanel.times")}</option>
      </select>
      {kind === "count" && (
        <input
          type="text"
          inputMode="numeric"
          aria-label={tr("timelinePanel.loopCount")}
          title={tr("timelinePanel.howManyTimesItPlays2", { maxLoops: MAX_LOOPS })}
          value={draft ?? String(loop)}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(null);
              e.currentTarget.blur();
            }
          }}
          className={`${fieldClass} w-10 text-center tabular-nums`}
        />
      )}
    </span>
  );
};

const TimelinePanel = ({
  design,
  number,
  frames,
  currentId,
  playingId,
  loop,
  canAdd,
  onSelect,
  onAdd,
  onDuplicate,
  onDelete,
  onMove,
  onDelay,
  onLoop,
  onPlay,
  onStop,
  onExport,
  onContextMenu,
}: TimelinePanelProps) => {
  /** The frame being dragged to a new place, and the one it is over. */
  const [drag, setDrag] = useState<{ id: string; over: string | null } | null>(null);

  if (!frames.length) {
    return (
      <div className="flex flex-col items-start gap-2 p-3">
        <p className="text-[11.5px] leading-snug text-[var(--text-dim)]">
          {tr("timelinePanel.animateThisDesignFrameByEach")}
        </p>
        <Button variant="primary" onClick={onAdd}>
          {tr("timelinePanel.createFrameAnimation")}
        </Button>
      </div>
    );
  }

  const at = frames.findIndex((f) => f.id === currentId);
  const current = at >= 0 ? frames[at] : null;
  const playing = playingId !== null;
  const total = durationOf(frames);

  return (
    <div className="flex flex-col">
      <ul role="listbox" aria-label={tr("timelinePanel.frames")} className="flex flex-wrap gap-1.5 p-2">
        {frames.map((frame, i) => {
          const selected = frame.id === currentId;
          const showing = frame.id === playingId;
          return (
            <li
              key={frame.id}
              role="option"
              aria-selected={selected}
              aria-current={showing ? "true" : undefined}
              aria-label={tr("timelinePanel.frameI", { i: i + 1 })}
              title={tr("timelinePanel.clickToShowThisFrameAnd")}
              tabIndex={0}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", frame.id);
                setDrag({ id: frame.id, over: null });
              }}
              onDragOver={(e) => {
                if (!drag) return;
                e.preventDefault();
                if (drag.over !== frame.id) setDrag({ ...drag, over: frame.id });
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag && drag.id !== frame.id) onMove(drag.id, i);
                setDrag(null);
              }}
              onDragEnd={() => setDrag(null)}
              onClick={() => onSelect(frame.id)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(frame.id);
                } else if (e.key === "ArrowRight" && frames[i + 1]) {
                  e.preventDefault();
                  onSelect(frames[i + 1].id);
                  (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
                } else if (e.key === "ArrowLeft" && frames[i - 1]) {
                  e.preventDefault();
                  onSelect(frames[i - 1].id);
                  (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu(e, frame.id);
              }}
              className={`flex cursor-default flex-col items-center gap-1 rounded-[6px] border p-1 ${
                showing
                  ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                  : selected
                    ? "border-[var(--accent)] bg-[var(--surface-3)]"
                    : "border-transparent hover:bg-[var(--surface-3)]"
              } ${drag?.over === frame.id && drag.id !== frame.id ? "outline outline-2 outline-[var(--accent)]" : ""} ${drag?.id === frame.id ? "opacity-50" : ""}`}
            >
              <span
                className="flex items-center justify-center overflow-hidden rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface-1)]"
                style={{ width: THUMB_W + 2, height: THUMB_H + 2 }}
              >
                <FrameThumb design={design} frame={frame} number={number} />
              </span>
              <span className="flex w-full items-center justify-between gap-1">
                <span className={`text-[10.5px] tabular-nums ${selected ? "font-semibold text-[var(--text)]" : "text-[var(--text-dim)]"}`}>{i + 1}</span>
                <DelayField label={tr("timelinePanel.frameIDelaySeconds", { i: i + 1 })} delay={frame.delay} onChange={(ms) => onDelay(frame.id, ms)} />
              </span>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[var(--border)] px-1.5 py-1">
        <FooterButton label={playing ? tr("timelinePanel.stop") : tr("timelinePanel.playOnTheCanvas")} icon={playing ? "stop" : "play"} onClick={playing ? onStop : onPlay} />
        <LoopControl loop={loop} onLoop={onLoop} />
        <span className="ml-auto text-[10.5px] tabular-nums text-[var(--text-faint)]" data-testid="timeline-summary">
          {tr("timelinePanel.countFrameTotalSFrames", { count: frames.length, total: seconds(total) })}
        </span>
      </div>
      <div className="flex items-center gap-0.5 border-t border-[var(--border)] px-1.5 py-1">
        <FooterButton label={tr("timelinePanel.newFrame")} icon="plus" disabled={!canAdd} onClick={onAdd} />
        <FooterButton label={tr("timelinePanel.duplicateFrame")} icon="copy" disabled={!current || !canAdd} onClick={() => current && onDuplicate(current.id)} />
        <FooterButton label={tr("timelinePanel.moveFrameEarlier")} icon="up" turn disabled={at <= 0} onClick={() => current && onMove(current.id, at - 1)} />
        <FooterButton
          label={tr("timelinePanel.moveFrameLater")}
          icon="down"
          turn
          disabled={at < 0 || at >= frames.length - 1}
          onClick={() => current && onMove(current.id, at + 1)}
        />
        <FooterButton label={tr("timelinePanel.deleteFrame")} icon="trash" disabled={!current} onClick={() => current && onDelete(current.id)} />
        <span className="ml-auto">
          <Button onClick={onExport} title={tr("timelinePanel.saveTheAnimationAsAnAnimated")}>
            {tr("timelinePanel.exportGif")}
          </Button>
        </span>
      </div>
    </div>
  );
};

export default TimelinePanel;
