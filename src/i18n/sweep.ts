/**
 * For tests: what is on screen that did not come from the catalogue.
 *
 * Under the pseudo-locale every message is marked ⟦like this⟧, so text
 * without the marks was written straight into the code (or made of messages
 * once, when a module loaded, and kept). The sweep reads everything a person
 * or a screen reader would — text, titles, labels, placeholders — and
 * returns what isn't marked.
 */
const ATTRIBUTES = ["title", "aria-label", "placeholder", "alt", "data-tip", "aria-description", "aria-valuetext"];

const wordy = (text: string) => /\p{L}{2,}/u.test(text);

/** Whether text is the catalogue's, or made only of its messages and of things that are not words. */
const marked = (text: string) => {
  // What is left once the messages are taken out: joiners, numbers, units.
  const rest = text.replace(/⟦[^⟦⟧]*(?:⟦[^⟦⟧]*⟧[^⟦⟧]*)*⟧/g, " ");
  return !wordy(rest.replace(/#[0-9a-fA-F]{3,8}\b/g, " ").replace(/\b(mm|cm|px|pt|in|dpi|DPI|ppi|KB|MB|GB|kB|ms|RGB|CMYK|Lab|sRGB|ICC|HSL|HSB|HDR|LUT|PDF|PNG|JPEG|JPG|WebP|GIF|SVG|CSV|JSON|QR|EAN|AI|ID|OK|Ctrl|Shift|Alt|Cmd|Esc|Enter|Tab|Del|Space|Backspace|Delete|Home|End|PageUp|PageDown|Up|Down|Left|Right)\b/g, " ").replace(/\b[A-Z]\b/g, " "));
};

export interface Unmarked {
  /** The text itself. */
  text: string;
  /** Where: "text" or the attribute's name, and the element it is on. */
  where: string;
}

/**
 * Everything under `root` a reader meets that is not marked. `allow` says
 * which text is not the editor's to translate: a design's name, what the
 * user typed, a font's name.
 */
export const unmarkedText = (root: ParentNode, allow: (text: string) => boolean = () => false): Unmarked[] => {
  const found = new Map<string, Unmarked>();
  const note = (raw: string | null, where: string) => {
    const text = (raw ?? "").replace(/\s+/g, " ").trim();
    if (!text || !wordy(text) || marked(text) || allow(text) || found.has(text)) return;
    found.set(text, { text, where });
  };
  const describe = (el: Element) => `<${el.tagName.toLowerCase()}${el.getAttribute("role") ? ` role=${el.getAttribute("role")}` : ""}>`;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      // The label is the user's artwork, style and script are code, and what is typed into a field is the user's.
      // (So is a command to be typed; and a notice was said once, in the language of the moment.)
      if (!parent || parent.closest("style, script, pre, code, kbd, [role=status], .app-toast, [data-label-surface], .print-sheet, textarea, [contenteditable]")) continue;
      note(node.nodeValue, `text in ${describe(parent)}`);
    } else {
      const el = node as Element;
      if (el.closest("[data-label-surface], .print-sheet")) continue;
      for (const name of ATTRIBUTES) if (el.hasAttribute(name)) note(el.getAttribute(name), `${name} on ${describe(el)}`);
    }
  }
  return [...found.values()];
};
