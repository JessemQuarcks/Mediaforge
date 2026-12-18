import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LabelDesign, MotionProp, MotionTrack } from "../../types";
import type { MenuEntry } from "../Menu";
import type { MotionClock } from "../../lib/motion/clock";
import { EASE_LABELS, MOTION_EASES, MOTION_PROPS, PROP_LABELS, clipOf, frameMs, keyAt, moveKey, shiftTrack, snapTime, timecode, trimTrack } from "../../lib/motion/motion";
import type { MotionApi } from "../../lib/motion/useMotion";
import { track as follow } from "../../lib/track";
import { Icon } from "../icons";
import { tr } from "../../i18n";

const HEADER_W = 216;
const ROW_H = 28;
const PROP_H = 22;
const RULER_H = 24;
const MIN_PPS = 20;
const MAX_PPS = 600;

/** The current time as text; redraws by itself as the clock runs. */
export const TimeReadout = ({ clock, fps, className }: { clock: MotionClock; fps: number; className?: string }) => {
  const t = useSyncExternalStore(clock.subscribe, clock.getTime);
  return (
    <span data-testid="motion-time" className={`tabular-nums ${className ?? ""}`}>
      {timecode(t, fps)}
    </span>
  );
};

/** The playhead line over the tracks; moves by itself as the clock runs. */
const Playhead = ({ clock, pps }: { clock: MotionClock; pps: number }) => {
  const t = useSyncExternalStore(clock.subscribe, clock.getTime);
  return (
    <div aria-hidden="true" data-testid="motion-playhead" className="pointer-events-none absolute bottom-0 top-0 z-[15] w-px bg-[var(--danger)]" style={{ left: HEADER_W + (t / 1000) * pps }}>
      <span className="absolute -left-[5px] top-0 h-0 w-0 border-x-[5px] border-t-[7px] border-x-transparent border-t-[var(--danger)]" />
    </div>
  );
};

export interface MotionTimelineProps {
  design: LabelDesign;
  api: MotionApi;
  selectedIds: string[];
  onSelect: (id: string, additive: boolean) => void;
  /** Open a context menu at the pointer. */
  onMenu: (event: React.MouseEvent, items: MenuEntry[], label: string) => void;
}

/**
 * The timeline: a row for every layer, topmost first, with its clip as a bar
 * to slide and trim; under it a row for each animated property, with its
 * keyframes as diamonds to drag. The ruler along the top moves the playhead.
 */
const MotionTimeline = ({ design, api, selectedIds, onSelect, onMenu }: MotionTimelineProps) => {
  const { motion, clock } = api;
  const [pps, setPps] = useState(120);
  const [picked, setPicked] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const seconds = motion.duration / 1000;
  const trackW = Math.max(1, seconds * pps);
  const x = (t: number) => (t / 1000) * pps;
  const layers = [...design.elements].reverse();

  const fit = () => {
    const w = (scroller.current?.clientWidth ?? 900) - HEADER_W - 24;
    setPps(Math.min(MAX_PPS, Math.max(MIN_PPS, w / Math.max(seconds, 0.1))));
  };

  // Start with the whole composition in view, and again when its length changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(fit, [motion.duration]);

  /** The time under the pointer, on a frame. */
  const timeAt = (clientX: number, el: HTMLElement) => snapTime(((clientX - el.getBoundingClientRect().left) / pps) * 1000, motion);

  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    clock.scrubStart();
    clock.seek(timeAt(e.clientX, el));
    follow(
      (ev) => clock.seek(timeAt(ev.clientX, el)),
      () => clock.scrubEnd()
    );
  };

  /** Drag a clip: its body slides it, its ends trim it. Works from the track as the drag began. */
  const dragClip = (e: React.PointerEvent, id: string, part: "body" | "in" | "out") => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(id, e.shiftKey || e.ctrlKey || e.metaKey);
    const start = motion.tracks[id];
    const clip = clipOf(motion, id);
    const x0 = e.clientX;
    const gesture = `${part}:${Date.now()}`;
    follow(
      (ev) => {
        const delta = ((ev.clientX - x0) / pps) * 1000;
        if (Math.abs(ev.clientX - x0) < 2) return;
        if (part === "body") {
          // Slid so that its in point lands on a frame.
          const d = snapTime(clip.in + delta, motion) - clip.in;
          api.setLayerTrack(id, shiftTrack(start, motion, d), gesture, tr("motion.moveClip"));
        } else {
          const t = snapTime((part === "in" ? clip.in : clip.out) + delta, motion);
          api.setLayerTrack(id, trimTrack(start, motion, part, t), gesture, part === "in" ? tr("motion.trimIn") : tr("motion.trimOut"));
        }
      },
      () => {}
    );
  };

  const dragKey = (e: React.PointerEvent, id: string, prop: MotionProp, keyId: string, t0: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const start: MotionTrack | undefined = motion.tracks[id];
    const x0 = e.clientX;
    const gesture = `key:${Date.now()}`;
    let moved = false;
    follow(
      (ev) => {
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        api.setLayerTrack(id, moveKey(start, prop, keyId, snapTime(t0 + ((ev.clientX - x0) / pps) * 1000, motion)), gesture, tr("motion.moveKeyframe"));
      },
      () => {
        // A click, not a drag: go to the keyframe.
        if (!moved) {
          clock.pause();
          clock.seek(t0);
        }
      }
    );
  };

  const keyMenu = (e: React.MouseEvent, id: string, prop: MotionProp, keyId: string, current: string) => {
    e.preventDefault();
    onMenu(
      e,
      [
        { kind: "heading", label: tr("motion.easingToTheNext") },
        ...MOTION_EASES.map((ease) => ({ label: EASE_LABELS[ease], checked: current === ease, onSelect: () => api.ease(id, prop, keyId, ease) })),
        { kind: "separator" as const },
        { label: tr("motion.deleteKeyframe"), danger: true, onSelect: () => api.deleteKey(id, prop, keyId) },
      ],
      tr("motion.keyframe")
    );
  };

  // A label every second; every five or ten once they would crowd.
  const every = pps >= 60 ? 1 : pps >= 30 ? 2 : pps >= 12 ? 5 : 10;
  const marks: number[] = [];
  for (let s = 0; s <= seconds + 1e-6; s += every) marks.push(s);
  const frameW = (frameMs(motion.fps) / 1000) * pps;

  const iconBtn = "flex h-5 w-5 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]";

  return (
    <section aria-label={tr("motion.timeline")} className="flex h-full min-h-0 flex-col bg-[var(--surface)]">
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-1">
        <h2 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("motion.timeline")}</h2>
        <TimeReadout clock={clock} fps={motion.fps} className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-[11.5px] font-semibold text-[var(--text)]" />
        <span className="text-[10.5px] tabular-nums text-[var(--text-faint)]">
          {tr("motion.durationAtFps", { duration: timecode(motion.duration, motion.fps), fps: motion.fps })}
        </span>
        <span className="ml-auto flex items-center gap-1.5 text-[10.5px] text-[var(--text-faint)]">
          <label htmlFor="motion-zoom">{tr("motion.zoom")}</label>
          <input
            id="motion-zoom"
            type="range"
            className="range-input w-28"
            min={MIN_PPS}
            max={MAX_PPS}
            step={1}
            value={Math.round(pps)}
            onChange={(e) => setPps(Number(e.target.value))}
          />
          <button type="button" onClick={fit} className="rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]">
            {tr("motion.fitTimeline")}
          </button>
        </span>
      </header>

      <div ref={scroller} data-testid="motion-tracks" className="relative min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width: HEADER_W + trackW + 24, minWidth: "100%", minHeight: "100%" }}>
          {/* ---------- ruler ---------- */}
          <div className="sticky top-0 z-20 flex border-b border-[var(--border)] bg-[var(--surface)]" style={{ height: RULER_H }}>
            <div className="sticky left-0 z-30 flex shrink-0 items-center border-r border-[var(--border)] bg-[var(--surface)] px-2 text-[10px] font-medium text-[var(--text-faint)]" style={{ width: HEADER_W }}>
              {tr("motion.layerCount", { count: layers.length })}
            </div>
            <div
              role="slider"
              tabIndex={0}
              aria-label={tr("motion.playhead")}
              aria-valuemin={0}
              aria-valuemax={Math.round(motion.duration)}
              aria-valuenow={Math.round(api.time)}
              aria-valuetext={timecode(api.time, motion.fps)}
              title={tr("motion.dragToMoveThePlayhead")}
              className="relative shrink-0 cursor-ew-resize touch-none select-none"
              style={{ width: trackW + 24 }}
              onPointerDown={scrub}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault();
                  e.stopPropagation();
                  api.step((e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1));
                }
              }}
            >
              {marks.map((s) => (
                <span key={s} className="absolute bottom-0 top-0 border-l border-[var(--border-strong)] pl-1 text-[9.5px] leading-[1.6] tabular-nums text-[var(--text-faint)]" style={{ left: s * pps }}>
                  {timecode(s * 1000, motion.fps).replace(/\.00$/, "")}
                </span>
              ))}
            </div>
          </div>

          {/* ---------- rows ---------- */}
          {layers.length === 0 && <p className="px-3 py-4 text-[11px] text-[var(--text-faint)]">{tr("motion.noLayersYet")}</p>}
          {layers.map((el) => {
            const clip = clipOf(motion, el.id);
            const sel = selectedIds.includes(el.id);
            const tr0 = motion.tracks[el.id];
            const animated = MOTION_PROPS.filter((p) => tr0?.props?.[p]?.length);
            return (
              <div key={el.id} role="group" aria-label={tr("motion.rowOfName", { name: el.name })}>
                <div className={`flex border-b border-[var(--border)] ${sel ? "bg-[var(--accent-soft)]" : ""}`} style={{ height: ROW_H }}>
                  <div className={`sticky left-0 z-10 flex shrink-0 items-center gap-1 border-r border-[var(--border)] px-2 ${sel ? "bg-[var(--surface-3)]" : "bg-[var(--surface)]"}`} style={{ width: HEADER_W }}>
                    <button
                      type="button"
                      aria-pressed={sel}
                      aria-label={tr("motion.selectName", { name: el.name })}
                      onClick={(e) => onSelect(el.id, e.shiftKey || e.ctrlKey || e.metaKey)}
                      className={`min-w-0 flex-1 truncate text-left text-[11.5px] ${el.visible ? "text-[var(--text)]" : "text-[var(--text-faint)] line-through"}`}
                    >
                      {el.name}
                    </button>
                    <button type="button" className={iconBtn} aria-label={tr("motion.previousKeyframeOfName", { name: el.name })} title={tr("motion.previousKeyframe")} onClick={() => api.jumpKey(el.id, -1)}>
                      <span aria-hidden="true" className="text-[9px]">◀</span>
                    </button>
                    <button type="button" className={iconBtn} aria-label={tr("motion.nextKeyframeOfName", { name: el.name })} title={tr("motion.nextKeyframe")} onClick={() => api.jumpKey(el.id, 1)}>
                      <span aria-hidden="true" className="text-[9px]">▶</span>
                    </button>
                  </div>
                  <div className="relative shrink-0" style={{ width: trackW + 24, backgroundImage: frameW >= 6 ? `repeating-linear-gradient(to right, var(--border) 0 1px, transparent 1px ${frameW}px)` : undefined, backgroundSize: frameW >= 6 ? `${frameW}px 100%` : undefined }}>
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={tr("motion.clipOfNameFromTo", { name: el.name, from: timecode(clip.in, motion.fps), to: timecode(clip.out, motion.fps) })}
                      data-clip={el.id}
                      title={tr("motion.dragToSlideEndsToTrim")}
                      className={`absolute top-[4px] flex cursor-grab touch-none select-none items-center overflow-hidden rounded-[5px] border text-[10px] ${
                        sel ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-text)]" : "border-[var(--border-strong)] bg-[var(--surface-3)] text-[var(--text-dim)]"
                      }`}
                      style={{ left: x(clip.in), width: Math.max(6, x(clip.out - clip.in)), height: ROW_H - 9 }}
                      onPointerDown={(e) => dragClip(e, el.id, "body")}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          onSelect(el.id, false);
                        }
                      }}
                    >
                      <span aria-hidden="true" className="absolute bottom-0 left-0 top-0 w-[6px] cursor-ew-resize bg-black/20" onPointerDown={(e) => dragClip(e, el.id, "in")} />
                      <span className="pointer-events-none truncate px-2.5">{el.name}</span>
                      <span aria-hidden="true" className="absolute bottom-0 right-0 top-0 w-[6px] cursor-ew-resize bg-black/20" onPointerDown={(e) => dragClip(e, el.id, "out")} />
                    </div>
                  </div>
                </div>

                {animated.map((prop) => {
                  const keys = tr0?.props?.[prop] ?? [];
                  const here = !!keyAt(keys, api.time);
                  return (
                    <div key={prop} className="flex border-b border-[var(--border)] bg-[var(--surface-2)]" style={{ height: PROP_H }}>
                      <div className="sticky left-0 z-10 flex shrink-0 items-center gap-1 border-r border-[var(--border)] bg-[var(--surface-2)] pl-6 pr-2" style={{ width: HEADER_W }}>
                        <span className="min-w-0 flex-1 truncate text-[10.5px] text-[var(--text-dim)]">{PROP_LABELS[prop]}</span>
                        <button
                          type="button"
                          className={iconBtn}
                          aria-pressed={here}
                          aria-label={tr("motion.keyframePropOfNameAtPlayhead", { prop: PROP_LABELS[prop], name: el.name })}
                          title={here ? tr("motion.removeTheKeyframeAtThePlayhead") : tr("motion.addAKeyframeAtThePlayhead")}
                          onClick={() => api.key(el.id, prop)}
                        >
                          <span aria-hidden="true" className={`text-[10px] ${here ? "text-[var(--accent)]" : ""}`}>◆</span>
                        </button>
                      </div>
                      <div className="relative shrink-0" style={{ width: trackW + 24 }}>
                        {keys.map((k) => {
                          const kid = `${el.id}:${prop}:${k.id}`;
                          return (
                            <button
                              key={k.id}
                              type="button"
                              aria-pressed={picked === kid}
                              aria-label={tr("motion.propKeyframeAtTimeOfName", { prop: PROP_LABELS[prop], time: timecode(k.t, motion.fps), name: el.name })}
                              title={tr("motion.keyframeHint", { ease: EASE_LABELS[k.ease ?? "linear"] })}
                              data-keyframe={prop}
                              className={`absolute top-1/2 h-[11px] w-[11px] -translate-x-1/2 -translate-y-1/2 rotate-45 touch-none border ${
                                picked === kid ? "border-[var(--accent)] bg-[var(--accent)]" : k.ease === "hold" ? "border-[var(--text-dim)] bg-[var(--surface)]" : "border-[var(--surface)] bg-[var(--text-dim)]"
                              }`}
                              style={{ left: x(k.t) }}
                              onPointerDown={(e) => {
                                setPicked(kid);
                                onSelect(el.id, false);
                                dragKey(e, el.id, prop, k.id, k.t);
                              }}
                              onContextMenu={(e) => keyMenu(e, el.id, prop, k.id, k.ease ?? "linear")}
                              onKeyDown={(e) => {
                                if (e.key === "Delete" || e.key === "Backspace") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  api.deleteKey(el.id, prop, k.id);
                                }
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}

          <Playhead clock={clock} pps={pps} />
        </div>
      </div>
      <footer className="flex shrink-0 items-center gap-1 border-t border-[var(--border)] px-3 py-0.5 text-[10.5px] text-[var(--text-faint)]">
        <Icon name="info" size={11} /> {tr("motion.timelineHelp")}
      </footer>
    </section>
  );
};

export default MotionTimeline;
