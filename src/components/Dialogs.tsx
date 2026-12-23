import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { allConflicts, useKeymap, useShortcutOverrides } from "../lib/shortcuts";
import { Button } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";
import { ENTRY_DIRTY_ATTR } from "./useNumberEntry";

/** A centred modal. Esc or the backdrop closes it; focus moves inside. */
export const Modal = ({
  title,
  onClose,
  children,
  width = "32rem",
  escapeCloses = true,
  dim = true,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: string;
  /** False while the dialog wants Esc for itself (recording a shortcut, say). */
  escapeCloses?: boolean;
  /** False leaves the editor behind undimmed: for a dialog whose settings are seen on it as they change. */
  dim?: boolean;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const escRef = useRef(escapeCloses);
  escRef.current = escapeCloses;
  // Callers pass a new onClose on every render (`() => setDialog(null)`); the
  // dialog takes focus once, when it opens, not again whenever the editor
  // behind it re-renders — which would pull focus out of a field mid-typing.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A number field holding typing not yet committed takes Esc for itself: it drops the typing, and the dialog stays.
      const field = e.target instanceof Element ? e.target.closest(`[${ENTRY_DIRTY_ATTR}]`) : null;
      if (e.key === "Escape" && escRef.current && !field) {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, []);

  return (
    // While the dialog keeps Esc for itself it is mid-task, so a stray click outside doesn't close it either.
    <div className={`fixed inset-0 z-[70] flex items-center justify-center p-6 ${dim ? "bg-black/40" : ""}`} onPointerDown={escapeCloses ? onClose : undefined}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onPointerDown={(e) => e.stopPropagation()}
        className="flex max-h-full flex-col overflow-hidden rounded-[calc(var(--radius)+4px)] border border-[var(--border)] bg-[var(--surface)] shadow-2xl outline-none"
        style={{ width }}
      >
        <header className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-[13px] font-semibold">{title}</h2>
          <button
            type="button"
            aria-label={tr("dialogs.closeDialog")}
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
          >
            <Icon name="close" size={12} />
          </button>
        </header>
        <div className="overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
};

/** The Keyboard shortcuts section of the settings: a summary, and the way into the full editor. */
export const ShortcutsSection = ({ onOpen }: { onOpen: () => void }) => {
  const overrides = useShortcutOverrides();
  const keymap = useKeymap();
  const customised = Object.keys(overrides).length;
  const conflicts = allConflicts(keymap).size;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("common.keyboardShortcuts")}</h3>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] leading-snug text-[var(--text-dim)]">
          {customised === 0
            ? tr("dialogs.usingTheDefaultShortcuts")
            : tr("dialogs.customisedActionUsesYourOwnShortcuts", { customised })}
          {conflicts > 0 && <span className="text-[var(--danger)]"> {tr("dialogs.conflictsInConflict", { conflicts })}</span>}
        </p>
        <Button onClick={onOpen}>{tr("dialogs.customiseShortcuts")}</Button>
      </div>
    </div>
  );
};
