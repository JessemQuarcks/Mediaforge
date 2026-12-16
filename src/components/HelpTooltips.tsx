import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveTip } from "../lib/help/tips";
import { useHelpPrefs } from "../lib/help/prefs";
import { useKeymap } from "../lib/shortcuts";

/** How long the pointer rests on a control before its tooltip shows, ms. */
export const TIP_DELAY = 450;
/** After a tooltip closes, the next one opens at once for this long, ms — running the eye along a strip of tools. */
const WARM = 400;
const TIP_ID = "help-tip";

type Side = "top" | "bottom" | "left" | "right";

const findHelp = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>("[data-help]") : null;

/**
 * The one tooltip for every control that has `data-help`. It shows after a
 * short rest of the pointer, or at once when the control is reached with Tab
 * or the arrow keys, and goes on any click, key, scroll or Esc. What it says is
 * worked out as it shows (`resolveTip`), from the live keymap.
 *
 * With the learning aids off it gives a control's name and keys only — what
 * a native tooltip would, but with the keys always right. With them on it
 * also says what the control does.
 */
const HelpTooltips = () => {
  const keymap = useKeymap();
  const { aids } = useHelpPrefs();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let warmUntil = 0;
    /** When Tab or an arrow key last moved the focus: only then does focus alone bring up a tooltip. */
    let navigatedAt = 0;
    let current: HTMLElement | null = null;
    let open = false;

    const show = (el: HTMLElement, now: boolean) => {
      clearTimeout(timer);
      current = el;
      const go = () => {
        open = true;
        setAnchor(el);
      };
      if (now || Date.now() < warmUntil) go();
      else timer = setTimeout(go, TIP_DELAY);
    };
    const hide = () => {
      clearTimeout(timer);
      if (open) warmUntil = Date.now() + WARM;
      open = false;
      current = null;
      setAnchor(null);
    };

    const onOver = (e: PointerEvent) => {
      const el = findHelp(e.target);
      if (el === current) return;
      if (!el || e.buttons) {
        if (current) hide();
        return;
      }
      show(el, false);
    };
    const onOut = (e: PointerEvent) => {
      if (current && !(e.relatedTarget instanceof Node && current.contains(e.relatedTarget))) hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      // Focus put back by a closing dialog, or moved by the editor, is not someone looking for the control.
      const el = Date.now() - navigatedAt < 500 ? findHelp(e.target) : null;
      if (el) show(el, true);
    };
    const onKey = (e: KeyboardEvent) => {
      navigatedAt = e.key === "Tab" || e.key.startsWith("Arrow") ? Date.now() : 0;
      // A key pressed on the control itself (Tab away, Enter) or anywhere else closes the tip; Tab onto the next opens its own.
      if (current) hide();
      if (e.key === "Escape") warmUntil = 0;
    };
    const onDown = () => {
      navigatedAt = 0;
      hide();
    };

    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("wheel", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  const tip = anchor?.isConnected ? resolveTip(anchor.dataset.help ?? "", keymap, anchor.dataset.helpTitle) : null;

  const described = tip !== null;
  // The control is described by the tooltip while it shows.
  useEffect(() => {
    if (!anchor || !described) return;
    const before = anchor.getAttribute("aria-describedby");
    anchor.setAttribute("aria-describedby", before ? `${before} ${TIP_ID}` : TIP_ID);
    return () => {
      if (before) anchor.setAttribute("aria-describedby", before);
      else anchor.removeAttribute("aria-describedby");
    };
  }, [anchor, described]);

  // Beside the control, on the side it asks for, flipped or nudged to stay in the window.
  useLayoutEffect(() => {
    if (!anchor || !tipRef.current) {
      setPos(null);
      return;
    }
    const r = anchor.getBoundingClientRect();
    const t = tipRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 6;
    const want = (anchor.closest<HTMLElement>("[data-help-side]")?.dataset.helpSide as Side | undefined) ?? "bottom";
    const at = (side: Side) => {
      switch (side) {
        case "top":
          return { left: r.left + r.width / 2 - t.width / 2, top: r.top - gap - t.height };
        case "bottom":
          return { left: r.left + r.width / 2 - t.width / 2, top: r.bottom + gap };
        case "left":
          return { left: r.left - gap - t.width, top: r.top + r.height / 2 - t.height / 2 };
        case "right":
          return { left: r.right + gap, top: r.top + r.height / 2 - t.height / 2 };
      }
    };
    const fits = (p: { left: number; top: number }) => p.left >= 4 && p.top >= 4 && p.left + t.width <= vw - 4 && p.top + t.height <= vh - 4;
    const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
    let p = at(want);
    if (!fits(p) && fits(at(opposite[want]))) p = at(opposite[want]);
    setPos({
      left: Math.max(4, Math.min(p.left, vw - t.width - 4)),
      top: Math.max(4, Math.min(p.top, vh - t.height - 4)),
    });
  }, [anchor, tip?.title, tip?.body, aids]);

  if (!anchor || !tip) return null;
  return createPortal(
    <div
      ref={tipRef}
      id={TIP_ID}
      role="tooltip"
      className="help-tip pointer-events-none fixed z-[95] max-w-[17rem] rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-3)] px-2 py-1.5 text-[11px] leading-snug text-[var(--text)] shadow-xl"
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}
    >
      <div className="flex items-center gap-2">
        <span className="font-semibold">{tip.title}</span>
        {tip.keys.length > 0 && (
          <span className="ml-auto flex shrink-0 gap-1">
            {tip.keys.map((k) => (
              <kbd key={k} className="rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface-2)] px-1 font-sans text-[10px] leading-[14px] text-[var(--text-dim)]">
                {k}
              </kbd>
            ))}
          </span>
        )}
      </div>
      {aids && tip.body && <p className="mt-0.5 text-[var(--text-dim)]">{tip.body}</p>}
      {tip.more && <p className="mt-0.5 text-[10px] text-[var(--text-faint)]">{tip.more}</p>}
    </div>,
    document.body
  );
};

export default HelpTooltips;
