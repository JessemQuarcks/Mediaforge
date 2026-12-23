/**
 * Where a glyph goes: the text cursor in a type layer's Content field, as it
 * was when the field was last used. Clicking a glyph in the Glyphs panel
 * takes the focus away from the field, so the field reports its selection
 * as it changes, and the panel puts the character there — replacing what
 * was selected — and the cursor after it.
 */

export interface Caret {
  layerId: string;
  start: number;
  end: number;
  /** The field itself, to put the focus and the cursor back in. */
  field: HTMLTextAreaElement | null;
}

let caret: Caret | null = null;

/** The Content field of `layerId` reports its selection (on focus, typing, clicking, selecting). */
export const trackCaret = (layerId: string, field: HTMLTextAreaElement) => {
  caret = { layerId, start: field.selectionStart ?? field.value.length, end: field.selectionEnd ?? field.value.length, field };
};

/** Where the last text cursor of this layer was, if its field was the last one used. */
export const caretFor = (layerId: string): Caret | null => (caret && caret.layerId === layerId ? caret : null);

/**
 * The text with `insert` put where the cursor was (or at the end, with no
 * cursor known), and where the cursor goes after it.
 */
export const insertAtCaret = (text: string, insert: string, at: Pick<Caret, "start" | "end"> | null): { text: string; cursor: number } => {
  const start = at ? Math.min(Math.max(at.start, 0), text.length) : text.length;
  const end = at ? Math.min(Math.max(at.end, start), text.length) : text.length;
  return { text: text.slice(0, start) + insert + text.slice(end), cursor: start + insert.length };
};

/** After an insertion: the field focused again with its cursor at `cursor`, once it shows the new text. */
export const restoreCaret = (layerId: string, cursor: number) => {
  if (!caret || caret.layerId !== layerId) return;
  caret = { ...caret, start: cursor, end: cursor };
  const field = caret.field;
  if (!field || !field.isConnected) return;
  const put = () => {
    if (!field.isConnected) return;
    field.focus();
    field.setSelectionRange(cursor, cursor);
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(put);
  else put();
};

/** For tests. */
export const __resetCaret = () => {
  caret = null;
};
