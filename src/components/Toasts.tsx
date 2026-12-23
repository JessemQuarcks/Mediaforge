import { useEffect, useState } from "react";
import { toastDuration, type Toast, type ToastTone } from "../lib/toasts";
import { tr } from "../i18n";

/**
 * The toasts, stacked at the foot of the window: the newest lowest, each with
 * its tone's colour and mark, each leaving on its own after a few seconds
 * (lib/toasts.ts says how many, and how long).
 *
 * The time stops while the pointer rests on a toast or the keyboard is in it,
 * and starts over when it leaves — so one being read doesn't vanish — and the
 * × sends it away at once. Errors are announced at once (an alert); the rest
 * wait their turn (a status).
 */

const TONE: Record<ToastTone, { edge: string; mark: string }> = {
  success: { edge: "border-[var(--ok)]", mark: "text-[var(--ok)]" },
  error: { edge: "border-[var(--danger)]", mark: "text-[var(--danger)]" },
  info: { edge: "border-[var(--border-strong)]", mark: "text-[var(--accent)]" },
};

/** A tick, a warning sign, an "i": the tone without its colour. */
const Mark = ({ tone }: { tone: ToastTone }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {tone === "success" && (
      <>
        <circle cx="8" cy="8" r="6.25" />
        <path d="M5.2 8.2l2 2 3.6-4.1" />
      </>
    )}
    {tone === "error" && (
      <>
        <path d="M8 2.2l6.2 11H1.8z" />
        <path d="M8 6.6v3.1M8 11.6v.1" />
      </>
    )}
    {tone === "info" && (
      <>
        <circle cx="8" cy="8" r="6.25" />
        <path d="M8 7.4v3.6M8 5v.1" />
      </>
    )}
  </svg>
);

const ToastItem = ({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) => {
  const [held, setHeld] = useState(false);
  const { id, tone, message, renewed } = toast;

  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => onDismiss(id), toastDuration(tone, message));
    return () => window.clearTimeout(timer);
  }, [held, id, tone, message, renewed, onDismiss]);

  const look = TONE[tone];
  return (
    <div
      data-tone={tone}
      className={`app-toast pointer-events-auto flex w-full items-start gap-2 rounded-[var(--radius)] border bg-[var(--surface)] py-2 pl-2.5 pr-1.5 text-[11.5px] leading-snug text-[var(--text)] shadow-2xl ${look.edge}`}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span className={`mt-px shrink-0 ${look.mark}`}>
        <Mark tone={tone} />
      </span>
      {/* The message alone is what is announced — not the × beside it. */}
      <span role={tone === "error" ? "alert" : "status"} className="min-w-0 flex-1 break-words py-px">
        {message}
      </span>
      <button
        type="button"
        aria-label={tr("toasts.dismiss")}
        title={tr("toasts.dismiss")}
        className="-my-0.5 shrink-0 rounded px-1.5 py-0.5 text-[13px] leading-none text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
        onClick={() => onDismiss(id)}
      >
        {/* i18n-ignore */}×
      </button>
    </div>
  );
};

export const ToastStack = ({ toasts, onDismiss }: { toasts: readonly Toast[]; onDismiss: (id: number) => void }) =>
  toasts.length ? (
    <div
      role="region"
      aria-label={tr("toasts.notifications")}
      className="pointer-events-none fixed bottom-10 left-1/2 z-[80] flex w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-1.5"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  ) : null;
