import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isTyping, spaceIsTheHand, watchFocusOrigin } from "./spaceHand";

/** When a press of Space is the hand's (lib/spaceHand.ts). */

let stop: () => void;
beforeEach(() => {
  stop = watchFocusOrigin();
});
afterEach(() => {
  stop();
  document.body.innerHTML = "";
});

const add = <T extends HTMLElement>(html: string): T => {
  const wrap = document.createElement("div");
  wrap.innerHTML = html;
  document.body.appendChild(wrap);
  return wrap.firstElementChild as T;
};
/** Focus as a click gives it: a press, then focus. */
const clickFocus = (el: HTMLElement) => {
  el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  el.focus();
};
/** Focus as the keyboard gives it: Tab, then focus. */
const tabFocus = (el: HTMLElement) => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
  el.focus();
};

describe("isTyping", () => {
  it("is true where Space types a space", () => {
    expect(isTyping(add('<input type="text">'))).toBe(true);
    expect(isTyping(add("<input>"))).toBe(true);
    expect(isTyping(add('<input type="search">'))).toBe(true);
    expect(isTyping(add('<input type="number">'))).toBe(true);
    expect(isTyping(add("<textarea></textarea>"))).toBe(true);
    expect(isTyping(add("<select><option>a</option></select>"))).toBe(true);
    const editable = add("<div contenteditable='true'>x</div>");
    // (jsdom has no isContentEditable: stand it in.)
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTyping(editable)).toBe(true);
  });

  it("is false for what is pressed, ticked or slid", () => {
    for (const type of ["checkbox", "radio", "range", "color", "button", "submit"]) expect(isTyping(add(`<input type="${type}">`))).toBe(false);
    expect(isTyping(add("<button>Go</button>"))).toBe(false);
    expect(isTyping(add("<div>plain</div>"))).toBe(false);
  });
});

describe("spaceIsTheHand", () => {
  it("is the hand with nothing focused, or over something that isn't a control", () => {
    expect(spaceIsTheHand(document.body)).toBe(true);
    expect(spaceIsTheHand(null)).toBe(true);
    expect(spaceIsTheHand(add('<div class="canvas-viewport" tabindex="0"></div>'))).toBe(true);
  });

  it("leaves Space to text fields", () => {
    const field = add<HTMLInputElement>('<input type="text">');
    clickFocus(field);
    expect(spaceIsTheHand(field)).toBe(false);
  });

  it("is the hand on a control that was clicked: a tool, a switch, a layer row, a checkbox", () => {
    for (const html of ["<button>Brush tool</button>", '<button role="switch" aria-checked="true">Grid</button>', '<div role="button" tabindex="0">Layer</div>', '<input type="checkbox">']) {
      const el = add<HTMLElement>(html);
      clickFocus(el);
      expect(spaceIsTheHand(el)).toBe(true);
    }
  });

  it("leaves Space to a control reached with the keyboard, so it still presses it", () => {
    const button = add<HTMLButtonElement>("<button>Brush tool</button>");
    tabFocus(button);
    expect(spaceIsTheHand(button)).toBe(false);
    // Clicked afterwards: the hand's again.
    clickFocus(button);
    expect(spaceIsTheHand(button)).toBe(true);
    // A key that moves focus since the click: keyboard focus.
    const next = add<HTMLButtonElement>("<button>Eraser tool</button>");
    tabFocus(next);
    expect(spaceIsTheHand(next)).toBe(false);
  });

  it("leaves Space to a control focused by a script, with no click behind it", () => {
    const button = add<HTMLButtonElement>("<button>Restored</button>");
    button.focus();
    expect(spaceIsTheHand(button)).toBe(false);
  });

  it("leaves Space to what is open over the canvas: dialogs, menus, lists", () => {
    const dialog = add('<div role="dialog"><button>OK</button></div>');
    const ok = dialog.querySelector("button")!;
    clickFocus(ok);
    expect(spaceIsTheHand(ok)).toBe(false);
    for (const role of ["menu", "listbox", "alertdialog"]) {
      const box = add(`<div role="${role}"><div role="option" tabindex="0">One</div></div>`);
      const item = box.firstElementChild as HTMLElement;
      clickFocus(item);
      expect(spaceIsTheHand(item)).toBe(false);
    }
  });

  it("doesn't pan behind a dialog that holds the editor, wherever focus is", () => {
    add('<div role="dialog" aria-modal="true">Canvas size</div>');
    expect(spaceIsTheHand(document.body)).toBe(false);
  });

  it("isn't stopped by a confirmation shown inline in a panel", () => {
    add('<div role="alertdialog">Delete “Prep”?</div>');
    expect(spaceIsTheHand(document.body)).toBe(true);
  });
});
