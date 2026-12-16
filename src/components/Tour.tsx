import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { TourStep } from "../lib/help/tour";
import { Button } from "./controls";
import { tr } from "../i18n";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const PAD = 6;
const GAP = 12;

const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);

const measure = (selector: string | undefined): Rect | null => {
  if (!selector) return null;
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

const nextFrame = (fn: () => void): (() => void) => {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(fn);
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(fn, 16);
  return () => clearTimeout(id);
};

/**
 * The tour: the editor dimmed but for one area at a time, with a callout
 * beside it. Next and Back step through, Skip (or Esc) leaves at once; the
 * arrow keys step too. Nothing behind it can be clicked while it runs, and
 * no editor shortcut fires.
 *
 * A step whose area isn't on screen is first given the chance to be brought
 * into view (`onPrepare`, which shows a closed panel); one that still isn't
 * there is left out.
 *
 * With one step, it is a "show me" from the help index: no counter, and the
 * one button says Got it.
 */
const Tour = ({
  steps: allSteps,
  onPrepare,
  onEnd,
}: {
  steps: TourStep[];
  /** Bring a step's area into view; called only when it isn't. */
  onPrepare?: (step: TourStep) => void;
  /** `finished`: the last step was reached and closed with Done, not skipped. */
  onEnd: (finished: boolean) => void;
}) => {
  // Steps about a panel can be shown by bringing the panel up; any other needs its area on screen now.
  const [steps] = useState(() => allSteps.filter((s) => !s.target || s.panel || document.querySelector(s.target)));
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardPos, setCardPos] = useState<{ left: number; top: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const step = steps[index];
  /** Which way the user is stepping: an area that can't be shown is passed over in that direction. */
  const dirRef = useRef<1 | -1>(1);
  const single = steps.length === 1;
  const last = index === steps.length - 1;

  const endRef = useRef(onEnd);
  endRef.current = onEnd;
  const prepareRef = useRef(onPrepare);
  prepareRef.current = onPrepare;

  useEffect(() => {
    if (steps.length === 0) endRef.current(false);
  }, [steps.length]);

  // Bring the step's area into view, then follow it as the layout settles (a panel opening, the window resizing).
  useEffect(() => {
    if (!step) return;
    if (step.target && !document.querySelector(step.target)) prepareRef.current?.(step);
    let misses = 0;
    let cancel = () => {};
    let latest: Rect | null = null;
    const tick = () => {
      const r = measure(step.target);
      if (step.target && !r) {
        misses += 1;
        // Still not there a few frames after asking for it: leave this step out.
        if (misses > 8) {
          const to = index + dirRef.current;
          if (to < 0 || to >= steps.length) endRef.current(to >= steps.length);
          else setIndex(to);
          return;
        }
      }
      if (!sameRect(r, latest)) {
        latest = r;
        setRect(r);
      }
      cancel = nextFrame(tick);
    };
    tick();
    return () => cancel();
  }, [step, index, steps.length]);

  // The callout goes beside the lit area, on whichever side has room.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const c = card.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const clamp = (p: { left: number; top: number }) => ({
      left: Math.max(8, Math.min(p.left, vw - c.width - 8)),
      top: Math.max(8, Math.min(p.top, vh - c.height - 8)),
    });
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setCardPos(clamp({ left: vw / 2 - c.width / 2, top: vh / 2 - c.height / 2 }));
      return;
    }
    const r = { left: rect.left - PAD, top: rect.top - PAD, right: rect.left + rect.width + PAD, bottom: rect.top + rect.height + PAD };
    const midY = (r.top + r.bottom) / 2 - c.height / 2;
    const midX = (r.left + r.right) / 2 - c.width / 2;
    const options = [
      { fits: r.right + GAP + c.width <= vw - 8, pos: { left: r.right + GAP, top: midY } },
      { fits: r.left - GAP - c.width >= 8, pos: { left: r.left - GAP - c.width, top: midY } },
      { fits: r.bottom + GAP + c.height <= vh - 8, pos: { left: midX, top: r.bottom + GAP } },
      { fits: r.top - GAP - c.height >= 8, pos: { left: midX, top: r.top - GAP - c.height } },
    ];
    // A big area (the canvas) has no room beside it: the callout sits inside it, low down.
    const pick = options.find((o) => o.fits)?.pos ?? { left: midX, top: r.bottom - c.height - 24 };
    setCardPos(clamp(pick));
  }, [rect, index]);

  // Focus goes to the callout, and comes back where it was afterwards.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus?.();
  }, []);
  useEffect(() => {
    nextRef.current?.focus();
  }, [index]);

  const go = (dir: 1 | -1) => {
    if (dir === 1 && last) {
      endRef.current(true);
      return;
    }
    dirRef.current = dir;
    setIndex((i) => Math.max(0, Math.min(steps.length - 1, i + dir)));
  };
  const goRef = useRef(go);
  goRef.current = go;

  // The tour has the keyboard: Esc leaves, arrows step; nothing reaches the editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") {
        // Keep focus in the callout: the editor behind is out of reach while the tour runs.
        const items = Array.from(cardRef.current?.querySelectorAll<HTMLElement>("button") ?? []);
        const at = items.indexOf(document.activeElement as HTMLElement);
        const to = at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length;
        e.preventDefault();
        e.stopPropagation();
        items[to]?.focus();
        return;
      }
      const inCard = cardRef.current?.contains(e.target as Node);
      if (e.key === "Escape") {
        e.preventDefault();
        endRef.current(false);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goRef.current(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goRef.current(-1);
      } else if (!inCard || (e.key !== "Enter" && e.key !== " ")) {
        e.preventDefault();
      }
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  if (!step) return null;
  const lit = rect && (rect.width > 0 || rect.height > 0) ? rect : null;

  return (
    <div className="fixed inset-0 z-[85]" onPointerDown={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
      {lit ? (
        <div
          aria-hidden="true"
          className="tour-spot pointer-events-none absolute rounded-[8px] transition-[left,top,width,height] duration-200 motion-reduce:transition-none"
          style={{
            left: lit.left - PAD,
            top: lit.top - PAD,
            width: lit.width + PAD * 2,
            height: lit.height + PAD * 2,
            // The dimming is the cut-out's shadow; the ring is an outline, which a shadow can't override.
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.62)",
            outline: "2px solid var(--accent)",
          }}
        />
      ) : (
        <div aria-hidden="true" className="absolute inset-0 bg-black/[0.62]" />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="tour-card absolute w-[19rem] rounded-[calc(var(--radius)+4px)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl"
        style={cardPos ?? { left: 0, top: 0, visibility: "hidden" }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {!single && (
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">
            {tr("help.tour.stepOf", { n: index + 1, total: steps.length })}
          </p>
        )}
        <h2 id={titleId} className="text-[13px] font-semibold">
          {step.title}
        </h2>
        <p id={bodyId} className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-dim)]">
          {step.body}
        </p>
        <div className="mt-4 flex items-center gap-1.5">
          {!single && (
            <Button variant="ghost" onClick={() => endRef.current(false)}>
              {tr("help.tour.skip")}
            </Button>
          )}
          <span className="flex-1" />
          {!single && index > 0 && <Button onClick={() => go(-1)}>{tr("help.tour.back")}</Button>}
          <button ref={nextRef} type="button" onClick={() => go(1)} className="ui-btn ui-btn-primary inline-flex items-center justify-center whitespace-nowrap border px-2.5 py-1.5 text-[11px] font-medium">
            {single ? tr("help.tour.gotIt") : last ? tr("help.tour.done") : tr("help.tour.next")}
          </button>
        </div>
      </div>
    </div>
  );
};

/**
 * The first-run offer of the tour: a card in a corner, never in the way,
 * shown once. Either button puts it away for good; Help ▸ Take the tour is
 * there any time.
 */
export const TourInvite = ({ onStart, onDismiss }: { onStart: () => void; onDismiss: () => void }) => (
  <aside
    aria-label={tr("help.invite.label")}
    className="fixed bottom-9 right-3 z-[60] w-[17rem] rounded-[calc(var(--radius)+2px)] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-xl"
  >
    <p className="text-[12px] font-semibold">{tr("help.invite.title")}</p>
    <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-dim)]">{tr("help.invite.body")}</p>
    <div className="mt-2.5 flex items-center gap-1.5">
      <Button variant="primary" onClick={onStart}>
        {tr("help.invite.start")}
      </Button>
      <Button variant="ghost" onClick={onDismiss}>
        {tr("help.invite.notNow")}
      </Button>
    </div>
    <p className="mt-2 text-[10px] text-[var(--text-faint)]">{tr("help.invite.later")}</p>
  </aside>
);

export default Tour;
