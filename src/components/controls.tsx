import { useContext, useId, useState } from "react";
import type { ReactNode } from "react";
import { GamutContext } from "../lib/color/gamutContext";
import { formatValue } from "../lib/units";
import { numberText } from "../i18n/format";
import { tr } from "../i18n";
import type { NumberRules } from "../lib/numberEntry";
import { fit as fitNumber } from "../lib/numberEntry";
import type { EntryNote } from "./useNumberEntry";
import { RGB_EXAMPLE, useColorEntry } from "./useColorEntry";
import { useNumberEntry } from "./useNumberEntry";
import { ContrastReadout } from "./ContrastReadout";

/**
 * Labels a single control. The control is rendered through a function so it can
 * receive the generated id: wrapping it in the <label> instead would fold the
 * hint text and the control's own value into its accessible name.
 */
export const Field = ({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (props: { id: string; "aria-describedby"?: string }) => ReactNode;
}) => {
  const id = useId();
  const noteId = error || hint ? `${id}-note` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[11px] font-medium text-[var(--text-dim)]">
        {label}
      </label>
      {children({ id, "aria-describedby": noteId })}
      {error ? (
        <span id={noteId} role="alert" className="text-[11px] font-medium text-[var(--danger)]">
          {error}
        </span>
      ) : hint ? (
        <span id={noteId} className="text-[11px] leading-snug text-[var(--text-faint)]">
          {hint}
        </span>
      ) : null}
    </div>
  );
};

export const inputClass =
  "ui-field w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] " +
  "px-2.5 py-1.5 text-xs text-[var(--text)] transition-colors " +
  "placeholder:text-[var(--text-faint)] " +
  "hover:border-[var(--border-strong)] " +
  "focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] " +
  "aria-[invalid=true]:border-[var(--danger)] aria-[invalid=true]:ring-2 " +
  "aria-[invalid=true]:ring-[var(--danger-soft)]";

export interface NumberInputProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  /** Reject anything at or below this. Use `min: 0, allowMin: true` for offsets. */
  min?: number;
  max?: number;
  step?: number;
  /** When false (the default for sizes), `min` itself is rejected. */
  allowMin?: boolean;
  integer?: boolean;
  suffix?: string;
  hint?: string;
  /** Disable drag-to-scrub, for fields where sweeping values makes no sense. */
  noScrub?: boolean;
}

/**
 * A labelled number field. Typing only ever takes what could make a number;
 * the value changes on Enter or leaving the field, clamped into range, and
 * the arrow keys step it (Shift ×10, Alt ×0.1) — see lib/numberEntry.ts.
 * When what is committed isn't what was typed (over the maximum, say), the
 * field says so under itself, before Enter and just after.
 *
 * The label doubles as a scrub handle: dragging it sideways sweeps the value,
 * which is far quicker than typing when nudging an element into place.
 */
export const NumberInput = ({
  label,
  value,
  onChange,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 0.1,
  allowMin = false,
  integer = false,
  suffix,
  hint,
  noScrub = false,
}: NumberInputProps) => {
  const rules: NumberRules = { min, max, step, integer, minExclusive: !allowMin };
  const entry = useNumberEntry({ value, onChange, rules });
  const [scrubbing, setScrubbing] = useState(false);
  const id = useId();

  /** Drag the label horizontally to sweep the value. */
  const startScrub = (event: React.PointerEvent) => {
    if (noScrub) return;
    event.preventDefault();
    const startX = Number.isFinite(event.clientX) ? event.clientX : 0;
    const startValue = value;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture?.(event.pointerId);
    setScrubbing(true);
    // A drag replaces whatever was being typed.
    entry.discard();

    const move = (e: PointerEvent) => {
      // Fine control with Shift, coarse with Alt.
      const perPixel = e.shiftKey ? step / 10 : e.altKey ? step * 10 : step;
      const x = Number.isFinite(e.clientX) ? e.clientX : startX;
      const raw = startValue + (x - startX) * perPixel;
      // A non-finite result would otherwise reach the design as NaN: the value it started from instead.
      const next = fitNumber(Number.isFinite(raw) ? (integer ? raw : Number(raw.toFixed(3))) : startValue, rules);
      onChange(next);
    };
    const end = () => {
      setScrubbing(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        onPointerDown={startScrub}
        title={noScrub ? undefined : tr("controls.dragToAdjustShiftForFine")}
        className={`flex items-center justify-between text-[11px] font-medium text-[var(--text-dim)] ${
          noScrub ? "" : "cursor-ew-resize select-none hover:text-[var(--accent)]"
        } ${scrubbing ? "text-[var(--accent)]" : ""}`}
      >
        <span>{label}</span>
        {suffix ? <span className="text-[var(--text-faint)]">{suffix}</span> : null}
      </label>
      <input id={id} {...entry.inputProps} className={`${inputClass} tabular-nums ${entry.note?.when === "pending" ? "!border-[var(--warning)] focus:!ring-[color-mix(in_srgb,var(--warning)_25%,transparent)]" : ""}`} />
      {entry.note ? (
        <span id={entry.noteId} role="status" className={`text-[11px] leading-snug ${entry.note.when === "pending" ? "text-[var(--text-dim)]" : "text-[var(--text-faint)]"}`}>
          {entryNoteText(entry.note)}
        </span>
      ) : hint ? (
        <span className="text-[11px] leading-snug text-[var(--text-faint)]">{hint}</span>
      ) : null}
    </div>
  );
};

export const TextInput = ({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
}) => (
  <Field label={label} hint={hint}>
    {(props) => (
      <input
        {...props}
        type="text"
        className={inputClass}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    )}
  </Field>
);

export const TextArea = ({
  label,
  value,
  onChange,
  rows = 4,
  hint,
  spellCheck,
  lang,
  onKeyDown,
  onCaret,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  hint?: string;
  /** The browser's own spell check in the field. Unset: the browser decides. */
  spellCheck?: boolean;
  lang?: string;
  /** Keys the field handles itself (a tab, say). */
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Told whenever the cursor or selection may have moved: on focus, typing, clicking and selecting. */
  onCaret?: (field: HTMLTextAreaElement) => void;
}) => (
  <Field label={label} hint={hint}>
    {(props) => (
      <textarea
        {...props}
        spellCheck={spellCheck}
        lang={lang}
        className={`${inputClass} resize-y leading-relaxed`}
        rows={rows}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          onCaret?.(e.currentTarget);
        }}
        onKeyDown={onKeyDown}
        {...(onCaret
          ? {
              onFocus: (e: React.FocusEvent<HTMLTextAreaElement>) => onCaret(e.currentTarget),
              onSelect: (e: React.SyntheticEvent<HTMLTextAreaElement>) => onCaret(e.currentTarget),
              onKeyUp: (e: React.KeyboardEvent<HTMLTextAreaElement>) => onCaret(e.currentTarget),
              onMouseUp: (e: React.MouseEvent<HTMLTextAreaElement>) => onCaret(e.currentTarget),
              onBlur: (e: React.FocusEvent<HTMLTextAreaElement>) => onCaret(e.currentTarget),
            }
          : {})}
      />
    )}
  </Field>
);

export function Select<T extends string | number>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: { label: string; value: T }[];
  onChange: (value: T) => void;
  hint?: string;
}) {
  const isNumeric = typeof value === "number";
  return (
    <Field label={label} hint={hint}>
      {(props) => (
        <select
          {...props}
          className={`${inputClass} cursor-pointer appearance-none bg-[length:9px] bg-[right_0.6rem_center] bg-no-repeat pr-7`}
          style={{
            backgroundImage:
              "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%239aa4b2' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E\")",
          }}
          value={String(value)}
          onChange={(e) =>
            onChange((isNumeric ? Number(e.target.value) : e.target.value) as T)
          }
        >
          {options.map((option) => (
            <option key={String(option.value)} value={String(option.value)}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export const ColorInput = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  /** Only ever a plain "#rrggbb": what's typed is read, and set, on Enter or leaving the field (see useColorEntry). */
  onChange: (value: string) => void;
}) => {
  // While proofing or with the gamut warning on: does this colour print?
  const gamut = useContext(GamutContext)?.(value);
  const entry = useColorEntry({ value, onChange });
  return (
    <Field label={label} error={entry.message ?? undefined}>
      {(props) => (
        <>
          <div
            className={`ui-field flex items-center gap-2 rounded-[var(--radius)] border bg-[var(--surface-2)] px-2 py-1.5 transition-colors hover:border-[var(--border-strong)] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)] ${
              // Turned away: red, even while focused, until it's put right.
              entry.inputProps["aria-invalid"] ? "!border-[var(--danger)] !ring-2 !ring-[var(--danger-soft)]" : "border-[var(--border)]"
            }`}
          >
            <input
              type="color"
              aria-label={tr("controls.labelSwatch", { label })}
              className="h-5 w-7 shrink-0"
              value={entry.swatch}
              onChange={(e) => entry.pick(e.target.value)}
            />
            <input
              {...props}
              {...entry.inputProps}
              type="text"
              spellCheck={false}
              autoComplete="off"
              title={entry.pending ? tr("controls.enterSetsColour", { hex: entry.pending.toUpperCase() }) : tr("controls.colourFieldTakes", { rgb: RGB_EXAMPLE })}
              // The colour reads in capitals; what's being typed shows as typed.
              className={`w-full bg-transparent font-mono text-xs text-[var(--text)] outline-none ${entry.editing ? "" : "uppercase"}`}
            />
            {gamut && !gamut.inGamut && (
              <button
                type="button"
                aria-label={tr("controls.labelWontPrintAsShownUse", { label, nearest: gamut.nearest.toUpperCase() })}
                title={tr("controls.outOfGamutThisColourWont", { nearest: gamut.nearest.toUpperCase() })}
                onClick={() => onChange(gamut.nearest)}
                className="flex shrink-0 items-center gap-1 rounded-[4px] px-0.5 text-[11px] leading-none text-[var(--danger)] hover:bg-[var(--surface-3)]"
              >
                <span aria-hidden="true">⚠</span>
                <span aria-hidden="true" className="inline-block h-3 w-3 rounded-[2px] border border-[var(--border-strong)]" style={{ backgroundColor: gamut.nearest }} />
              </button>
            )}
          </div>
          {/* Whether the colour works for text: its contrast on white and on black — previewing a colour being typed. */}
          <ContrastReadout color={entry.pending ?? value} />
        </>
      )}
    </Field>
  );
};

export const Toggle = ({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="flex items-center gap-2.5 text-[11px] font-medium text-[var(--text-dim)] transition-colors hover:text-[var(--text)]"
  >
    <span aria-hidden="true" className="ui-switch-track" data-on={checked}>
      <span className="ui-switch-knob" />
    </span>
    {label}
  </button>
);

/**
 * A row of mutually exclusive choices. Faster to hit than a select when there
 * are only a few options, and it shows the alternatives without opening.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { label: string; value: T; title?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium text-[var(--text-dim)]">{label}</span>
      <div
        role="group"
        aria-label={label}
        className="flex gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5"
      >
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              title={option.title ?? option.label}
              aria-pressed={active}
              onClick={() => onChange(option.value)}
              className={`flex-1 rounded-[5px] px-1.5 py-1 text-[11px] font-medium transition-colors ${
                active ? "ui-seg-on" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A collapsible panel section. Collapsing keeps the inspector scannable. */
export const Section = ({
  title,
  children,
  actions,
  collapsible = false,
  defaultOpen = true,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const isOpen = collapsible ? open : true;

  return (
    <section className="border-b border-[var(--border)] last:border-b-0">
      <header className="flex items-center justify-between gap-2 px-3.5 pt-3.5 pb-2">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={isOpen}
            className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)] transition-colors hover:text-[var(--text-dim)]"
          >
            <span
              aria-hidden="true"
              className={`transition-transform ${isOpen ? "rotate-90" : ""}`}
            >
              ›
            </span>
            {title}
          </button>
        ) : (
          <h3 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">
            {title}
          </h3>
        )}
        {actions}
      </header>
      {isOpen && <div className="flex flex-col gap-3 px-3.5 pb-3.5">{children}</div>}
    </section>
  );
};

export const Button = ({
  children,
  onClick,
  variant = "default",
  title,
  helpId,
  disabled,
  type = "button",
  full = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "default" | "primary" | "danger" | "ghost";
  title?: string;
  /** A `data-help` tooltip, with the keys from the keymap, in place of the plain title. */
  helpId?: string;
  disabled?: boolean;
  type?: "button" | "submit";
  full?: boolean;
}) => {
  const variants = {
    default:
      "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-3)]",
    // Drawn by the stylesheet: solid, soft or outlined, as Appearance ▸ Components has it.
    primary: "ui-btn-primary",
    danger:
      "border-transparent bg-transparent text-[var(--danger)] hover:bg-[var(--danger-soft)]",
    ghost:
      "border-transparent bg-transparent text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]",
  };
  return (
    <button
      type={type}
      title={helpId ? undefined : title}
      data-help={helpId}
      disabled={disabled}
      onClick={onClick}
      className={`ui-btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap border px-2.5 py-1.5 text-[11px] font-medium transition-all disabled:cursor-not-allowed disabled:opacity-35 ${variants[variant]} ${full ? "w-full" : ""}`}
    >
      {children}
    </button>
  );
};

/** A small square button for icon-only actions in dense toolbars. */
export const IconButton = ({
  children,
  onClick,
  title,
  disabled,
  danger = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  title: string;
  disabled?: boolean;
  danger?: boolean;
}) => (
  <button
    type="button"
    title={title}
    aria-label={title}
    disabled={disabled}
    onClick={onClick}
    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
      danger
        ? "text-[var(--text-faint)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
        : "text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
    }`}
  >
    {children}
  </button>
);

/* -------------------------------------------------------------------------
 * Compact controls for the tool options bar: a label to the left, a small
 * field to the right, all on one line.
 * ---------------------------------------------------------------------- */

const inlineInputClass =
  "h-6 rounded-[5px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 text-[11px] " +
  "text-[var(--text)] transition-colors hover:border-[var(--border-strong)] " +
  "focus:border-[var(--accent)] focus:outline-none";

/** What a number field says when it sets (or is about to set) something other than what was typed. */
const entryNoteText = (note: EntryNote): string => tr("controls.entryNote", { when: note.when, why: note.why, value: note.shown });

/**
 * A small labelled number field, for options bars: the same rules as
 * NumberInput (see lib/numberEntry.ts), with what it adjusted said in its
 * tooltip rather than under it.
 */
export const InlineNumber = ({
  label,
  value,
  onChange,
  min = 0,
  max = 10000,
  step = 1,
  suffix,
  width = "3.5rem",
  integer = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  width?: string;
  integer?: boolean;
}) => {
  const id = useId();
  return (
    <span className="flex items-center gap-1.5">
      <label htmlFor={id} className="text-[11px] text-[var(--text-faint)]">
        {label}
      </label>
      <NumberField
        id={id}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        step={step}
        integer={integer}
        suffix={suffix}
        className={`${inlineInputClass} ${suffix ? "pr-6" : ""}`}
        style={{ width }}
      />
    </span>
  );
};

/**
 * A bare number field — no label of its own (give it `aria-label`, or an
 * `id` a label points at) — for the places a field sits in a row: a layer's
 * opacity, an artboard's copies, a slider's exact value. The same rules as
 * every number field (lib/numberEntry.ts); what it adjusted is said in its
 * tooltip, and with a `suffix` the unit sits inside it on the right.
 */
export const NumberField = ({
  value,
  onChange,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  integer = false,
  minExclusive = false,
  suffix,
  format,
  emptyValue,
  className = "",
  style,
  onKeyDown,
  title,
  ...rest
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  minExclusive?: boolean;
  suffix?: string;
  format?: (n: number) => string;
  /** What the field left empty means, where empty is a value. Unset: empty puts the value back. */
  emptyValue?: number;
  className?: string;
  style?: React.CSSProperties;
  /** Run after the field's own keys (Enter, Esc, the arrows) are handled. */
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  title?: string;
  id?: string;
  disabled?: boolean;
  "aria-label"?: string;
  onClick?: (e: React.MouseEvent<HTMLInputElement>) => void;
  onFocus?: (e: React.FocusEvent<HTMLInputElement>) => void;
}) => {
  const entry = useNumberEntry({ value, onChange, rules: { min, max, step, integer, minExclusive }, format, emptyValue });
  const note = entry.note ? entryNoteText(entry.note) : null;
  const field = (
    <input
      {...rest}
      {...entry.inputProps}
      title={note ?? title}
      onKeyDown={(e) => {
        entry.inputProps.onKeyDown(e);
        onKeyDown?.(e);
      }}
      className={`${className} tabular-nums ${entry.note?.when === "pending" ? "!border-[var(--warning)]" : ""}`}
      style={style}
    />
  );
  return (
    <>
      {suffix ? (
        <span className="relative flex items-center">
          {field}
          <span className="pointer-events-none absolute right-1.5 text-[10px] text-[var(--text-faint)]">{suffix}</span>
        </span>
      ) : (
        field
      )}
      {/* Said to a screen reader as it happens; seen in the tooltip. */}
      {note && (
        <span id={entry.noteId} role="status" className="sr-only">
          {note}
        </span>
      )}
    </>
  );
};

export function InlineSelect<T extends string | number>({
  label,
  value,
  options,
  onChange,
  width,
  hideLabel = false,
}: {
  label: string;
  value: T;
  options: { label: string; value: T }[];
  onChange: (value: T) => void;
  width?: string;
  hideLabel?: boolean;
}) {
  const id = useId();
  const isNumeric = typeof value === "number";
  return (
    <span className="flex items-center gap-1.5">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-[11px] text-[var(--text-faint)]"}>
        {label}
      </label>
      <select
        id={id}
        value={String(value)}
        onChange={(e) => onChange((isNumeric ? Number(e.target.value) : e.target.value) as T)}
        className={`${inlineInputClass} cursor-pointer pr-1`}
        style={{ width }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}

export const InlineColor = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) => (
  <span className="flex items-center gap-1.5">
    <span className="text-[11px] text-[var(--text-faint)]" aria-hidden="true">
      {label}
    </span>
    <input
      type="color"
      aria-label={label}
      title={`${label}: ${value}`}
      className="h-5 w-7 shrink-0"
      value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"}
      onChange={(e) => onChange(e.target.value)}
    />
  </span>
);

/** A square toggle/action button for toolbars, with an optional pressed state. */
export const ToolButton = ({
  children,
  title,
  helpId,
  onClick,
  pressed,
  disabled,
  onContextMenu,
  size = "md",
}: {
  children: ReactNode;
  title: string;
  /** A `data-help` tooltip, with the keys from the keymap, in place of the plain title. */
  helpId?: string;
  onClick?: () => void;
  pressed?: boolean;
  disabled?: boolean;
  onContextMenu?: (e: React.MouseEvent) => void;
  size?: "sm" | "md";
}) => (
  <button
    type="button"
    title={helpId ? undefined : title}
    data-help={helpId}
    aria-label={title}
    aria-pressed={pressed}
    disabled={disabled}
    onClick={onClick}
    onContextMenu={onContextMenu}
    className={`flex shrink-0 items-center justify-center rounded-[5px] transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
      size === "sm" ? "h-6 w-6" : "h-8 w-8"
    } ${
      pressed
        ? "bg-[var(--accent)] text-[var(--accent-text)]"
        : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
    }`}
  >
    {children}
  </button>
);

/** A thin vertical rule between groups in a horizontal bar. */
export const BarDivider = () => <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-[var(--border)]" />;

/**
 * A range slider with a typed value beside it. Double-click the label to
 * reset, which is how image editors usually undo one adjustment.
 */
export const Slider = ({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  resetTo,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  resetTo?: number;
}) => {
  const id = useId();
  const changed = resetTo !== undefined && value !== resetTo;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <label
          htmlFor={id}
          className={`text-[11px] font-medium ${changed ? "text-[var(--text)]" : "text-[var(--text-dim)]"}`}
          title={resetTo !== undefined ? tr("controls.doubleClickToReset") : undefined}
          onDoubleClick={() => resetTo !== undefined && onChange(resetTo)}
        >
          {label}
        </label>
        <span className="flex items-center gap-1">
          <span className="text-[11px] tabular-nums text-[var(--text-dim)]">
            {numberText(Number(formatValue(value, 1)))}
            {suffix}
          </span>
          {changed && (
            <button
              type="button"
              title={tr("controls.resetLabel", { label: label.toLowerCase() })}
              aria-label={tr("controls.resetLabel", { label: label.toLowerCase() })}
              onClick={() => onChange(resetTo as number)}
              className="rounded px-1 text-[10px] text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
            >
              ↺
            </button>
          )}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="range-input w-full"
      />
    </div>
  );
};

/**
 * Progressive disclosure: secondary settings stay folded away until asked
 * for, so each category shows its essentials first.
 */
export const Disclosure = ({
  label = tr("controls.moreOptions"),
  children,
  defaultOpen = false,
}: {
  label?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 self-start text-[11px] font-medium text-[var(--text-faint)] transition-colors hover:text-[var(--accent)]"
      >
        <span aria-hidden="true" className={`transition-transform ${open ? "rotate-90" : ""}`}>
          ›
        </span>
        {open ? tr("controls.fewerOptions") : label}
      </button>
      {open && <div className="flex flex-col gap-3">{children}</div>}
    </div>
  );
};
