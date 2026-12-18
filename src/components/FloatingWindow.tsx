import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "./icons";

/**
 * A small window that floats over the editor without blocking it: it opens
 * beside the canvas's top-left corner, its title bar drags it aside, and the
 * canvas behind stays live and visible. Esc cancels and Enter confirms;
 * other plain keys typed in it stay in it rather than switching tools.
 */
const FloatingWindow = ({
  title,
  subtitle,
  closeLabel,
  onOk,
  onCancel,
  footer,
  children,
  width = "20rem",
}: {
  title: string;
  /** Shown faint beside the title (the layer it is for). */
  subtitle?: string;
  /** The close button's accessible name. */
  closeLabel: string;
  onOk: () => void;
  onCancel: () => void;
  footer?: ReactNode;
  children: ReactNode;
  width?: string;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);

  // Beside the canvas's top-left corner: next to the work, not across the screen from it.
  useLayoutEffect(() => {
    const canvas = document.querySelector('[data-tour="canvas"]')?.getBoundingClientRect();
    setAt({ x: (canvas?.left ?? 64) + 12, y: (canvas?.top ?? 96) + 12 });
    ref.current?.focus();
  }, []);

  const startMove = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button") || !at) return;
    e.preventDefault();
    const start = { x: e.clientX - at.x, y: e.clientY - at.y };
    const move = (ev: PointerEvent) =>
      setAt({ x: Math.min(Math.max(ev.clientX - start.x, 0), window.innerWidth - 80), y: Math.min(Math.max(ev.clientY - start.y, 0), window.innerHeight - 40) });
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      e.stopPropagation();
      onOk();
      return;
    }
    // Plain keys pressed in here are for this window, not tool shortcuts; Ctrl/⌘ combinations (undo) still reach the editor.
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]">
      <div
        ref={ref}
        role="dialog"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="pointer-events-auto absolute flex max-h-[calc(100vh-7rem)] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[calc(var(--radius)+4px)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl outline-none"
        style={{ width, ...(at ? { left: at.x, top: at.y } : { left: 0, top: 0, visibility: "hidden" }) }}
      >
        <header className="flex cursor-move select-none items-center justify-between border-b border-[var(--border)] px-3 py-2" onPointerDown={startMove}>
          <h2 className="min-w-0 truncate text-[12.5px] font-semibold">
            {title}
            {subtitle && subtitle !== title && <span className="ml-1.5 font-normal text-[var(--text-faint)]">{subtitle}</span>}
          </h2>
          <button
            type="button"
            aria-label={closeLabel}
            onClick={onCancel}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
          >
            <Icon name="close" size={12} />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">{children}</div>
        {footer && <footer className="flex justify-end gap-1.5 border-t border-[var(--border)] px-3 py-2">{footer}</footer>}
      </div>
    </div>
  );
};

export default FloatingWindow;
