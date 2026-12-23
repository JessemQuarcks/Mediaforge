import { useEffect, useId, useRef, useState } from "react";
import type { ClipboardEvent, FormEvent, KeyboardEvent } from "react";
import type { NumberRules } from "../lib/numberEntry";
import { canBecomeNumber, fit, highestOf, lowestOf, numberInPaste, settle, stepFrom, stepSizeOf, wouldAdjust } from "../lib/numberEntry";
import { formatValue } from "../lib/units";
import { decimalMark } from "../i18n/format";
import { useLocale } from "../i18n";

/** What a field says under (or about) itself: what Enter will set, or what it just set, when that isn't what was typed. */
export interface EntryNote {
  /** "pending": while typing, before Enter; "done": just committed. */
  when: "pending" | "done";
  to: number;
  why: "max" | "min" | "whole";
  /** `to` as the field writes it. */
  shown: string;
}

export interface NumberEntryOptions {
  value: number;
  onChange: (value: number) => void;
  rules: NumberRules;
  /** How the field writes a number. Unset: up to three decimals, in the language's decimal mark. */
  format?: (n: number) => string;
  /** What a field left empty means, where empty is a value (a blank weight is 0). Unset: empty puts the value back. */
  emptyValue?: number;
}

/** How long the field says it adjusted what was typed. */
const NOTE_MS = 2500;

/** The attribute a field carries while it holds typing not yet committed: Esc is then the field's (see Dialogs.tsx). */
export const ENTRY_DIRTY_ATTR = "data-entry-dirty";

/**
 * A text input made into a solid number field, by the rules of
 * lib/numberEntry.ts: keystrokes that couldn't make a number are ignored,
 * nothing is committed until Enter or leaving the field, what is committed
 * is clamped into range, the arrow keys step (Shift ×10, Alt ×0.1), and Esc
 * puts back what was there.
 *
 * Spread `inputProps` on an `<input>`; anything else the input needs
 * (classes, a label's id) goes alongside. `note` says when Enter will set
 * (or just set) something other than what was typed.
 */
export const useNumberEntry = ({ value, onChange, rules, format, emptyValue }: NumberEntryOptions) => {
  useLocale();
  const mark: "." | "," = decimalMark() === "," ? "," : ".";
  const show = format ?? ((n: number) => (mark === "." ? formatValue(n) : formatValue(n).replace(".", mark)));
  const [draft, setDraftState] = useState(() => show(value));
  /** Typing has happened since the field last showed the value: Enter or leaving it commits; Esc drops it. */
  const [editing, setEditingState] = useState(false);
  // The same, read by the handlers: a key and the blur it causes come in one event, before any re-render.
  const live = useRef({ draft, editing, value });
  live.current.value = value;
  const setDraft = (text: string) => {
    live.current.draft = text;
    setDraftState(text);
  };
  const setEditing = (on: boolean) => {
    live.current.editing = on;
    setEditingState(on);
  };
  /** Bumped on each commit, so the field shows the value it ends up with — even one the parent turned down. */
  const [commits, setCommits] = useState(0);
  const [done, setDone] = useState<EntryNote | null>(null);
  const noteTimer = useRef<number | undefined>(undefined);
  const noteId = useId();

  // Shows the value as it is whenever nothing typed is waiting: an undo, a drag on the canvas, a change of language.
  useEffect(() => {
    if (!live.current.editing) setDraft(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, mark, editing, commits]);
  useEffect(() => () => window.clearTimeout(noteTimer.current), []);

  const say = (note: EntryNote | null) => {
    window.clearTimeout(noteTimer.current);
    setDone(note);
    if (note) noteTimer.current = window.setTimeout(() => setDone(null), NOTE_MS);
  };

  /** Puts `next` in, if it differs from the value; the field then shows the value as it ends up. */
  const commitValue = (next: number) => {
    const was = live.current.value;
    setEditing(false);
    setDraft(show(next));
    setCommits((c) => c + 1);
    if (next !== was) {
      // Once only, however many events follow before the parent re-renders.
      live.current.value = next;
      onChange(next);
    }
  };

  /** What was typed, settled into range and committed. */
  const commitTyped = () => {
    const { editing: typing, draft: text, value: current } = live.current;
    if (!typing) return;
    if (text.trim() === "" && emptyValue !== undefined) {
      commitValue(fit(emptyValue, rules));
      say(null);
      return;
    }
    const adjust = wouldAdjust(text, rules, mark);
    commitValue(settle(text, current, rules, mark));
    say(adjust ? { when: "done", ...adjust, shown: show(adjust.to) } : null);
  };

  /** Typing dropped: the value as it was. */
  const revert = () => {
    setEditing(false);
    setDraft(show(live.current.value));
    say(null);
  };

  /** Take `text` as the new draft, if it could become a number; otherwise leave the field as it is. */
  const take = (text: string): boolean => {
    if (!canBecomeNumber(text, rules, mark)) return false;
    setDraft(text);
    setEditing(true);
    if (done) say(null);
    return true;
  };

  const pending = editing ? wouldAdjust(draft, rules, mark) : null;
  const note: EntryNote | null = pending ? { when: "pending", ...pending, shown: show(pending.to) } : done;
  const highest = highestOf(rules);

  const inputProps = {
    type: "text" as const,
    role: "spinbutton",
    inputMode: (rules.integer ? "numeric" : "decimal") as "numeric" | "decimal",
    autoComplete: "off",
    spellCheck: false,
    value: draft,
    "aria-valuenow": Number.isFinite(value) ? value : undefined,
    "aria-valuemin": lowestOf(rules),
    "aria-valuemax": highest < Number.MAX_SAFE_INTEGER ? highest : undefined,
    "aria-describedby": note ? noteId : undefined,
    [ENTRY_DIRTY_ATTR]: editing ? "true" : undefined,
    // Checked before the keystroke lands, so a refused one leaves the caret where it was.
    onBeforeInput: (e: FormEvent<HTMLInputElement>) => {
      const data = (e.nativeEvent as InputEvent).data;
      if (data == null) return;
      const el = e.currentTarget;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      if (!canBecomeNumber(el.value.slice(0, start) + data + el.value.slice(end), rules, mark)) e.preventDefault();
    },
    // And again for whatever got past that (a drop, autofill, a browser without beforeinput).
    onChange: (e: FormEvent<HTMLInputElement>) => {
      take(e.currentTarget.value);
    },
    onPaste: (e: ClipboardEvent<HTMLInputElement>) => {
      e.preventDefault();
      const token = numberInPaste(e.clipboardData.getData("text"), rules, mark);
      if (token === null) return;
      const el = e.currentTarget;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const spliced = el.value.slice(0, start) + token + el.value.slice(end);
      // Into the middle of a number it may not fit; then it is the whole of what is typed.
      if (!take(spliced)) take(token);
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing) return;
      switch (e.key) {
        case "Enter":
          e.preventDefault();
          commitTyped();
          return;
        case "Escape":
          // Esc drops what was typed; with nothing typed it is for whatever is around the field (closing a dialog).
          if (!live.current.editing) return;
          e.preventDefault();
          e.stopPropagation();
          revert();
          return;
        case "ArrowUp":
        case "ArrowDown":
        case "PageUp":
        case "PageDown": {
          e.preventDefault();
          const up = e.key === "ArrowUp" || e.key === "PageUp";
          const size = e.key.startsWith("Page") ? "big" : stepSizeOf(e, rules);
          // From what is typed, if it is a number: type 12, press ↑, get 13.
          const typed = live.current.editing ? settle(live.current.draft, Number.NaN, rules, mark) : Number.NaN;
          const next = stepFrom(Number.isFinite(typed) ? typed : live.current.value, up ? 1 : -1, size, rules);
          commitValue(next);
          say(null);
          return;
        }
      }
    },
    onBlur: () => {
      commitTyped();
    },
  };

  return {
    inputProps,
    note,
    noteId,
    /** The value has just been set some other way (a drag on the label): what was typed goes. */
    discard: () => {
      setEditing(false);
      say(null);
    },
  };
};
