import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { arrowsNudge, nudgeFor, nudged, pixelMm } from "./nudge";
import { watchFocusOrigin } from "./spaceHand";

/** Nudging with the arrow keys: how far (document pixels), and when the arrows are the nudge's. */

const PX_300 = 25.4 / 300;
const ev = (key: string, mods: Partial<Record<"shiftKey" | "ctrlKey" | "metaKey" | "altKey", boolean>> = {}) => ({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods });

describe("how far a nudge goes", () => {
  it("is a pixel of the document: 1/300 inch unless the design says otherwise", () => {
    expect(pixelMm({})).toBeCloseTo(PX_300, 12);
    expect(pixelMm({ resolution: 72 })).toBeCloseTo(25.4 / 72, 12);
    expect(pixelMm({ resolution: 600 })).toBeCloseTo(25.4 / 600, 12);
  });

  it("moves one pixel in the arrow's direction, ten with Shift", () => {
    expect(nudgeFor(ev("ArrowRight"), {})).toEqual({ dx: PX_300, dy: 0 });
    expect(nudgeFor(ev("ArrowLeft"), {})).toEqual({ dx: -PX_300, dy: 0 });
    expect(nudgeFor(ev("ArrowUp"), {})).toEqual({ dx: 0, dy: -PX_300 });
    expect(nudgeFor(ev("ArrowDown"), {})).toEqual({ dx: 0, dy: PX_300 });
    expect(nudgeFor(ev("ArrowDown", { shiftKey: true }), {})).toEqual({ dx: 0, dy: 10 * PX_300 });
    expect(nudgeFor(ev("ArrowRight", { shiftKey: true }), { resolution: 72 })!.dx).toBeCloseTo(254 / 72, 10);
  });

  it("is no nudge for other keys, or an arrow with Ctrl, ⌘ or Alt", () => {
    expect(nudgeFor(ev("a"), {})).toBeNull();
    expect(nudgeFor(ev("Enter"), {})).toBeNull();
    expect(nudgeFor(ev("ArrowRight", { ctrlKey: true }), {})).toBeNull();
    expect(nudgeFor(ev("ArrowRight", { metaKey: true }), {})).toBeNull();
    expect(nudgeFor(ev("ArrowRight", { altKey: true }), {})).toBeNull();
  });

  it("comes back to exactly where it started, there and back", () => {
    let x = 10;
    for (let i = 0; i < 37; i += 1) x = nudged(x, PX_300);
    for (let i = 0; i < 3; i += 1) x = nudged(x, 10 * PX_300);
    for (let i = 0; i < 37; i += 1) x = nudged(x, -PX_300);
    for (let i = 0; i < 3; i += 1) x = nudged(x, -10 * PX_300);
    expect(x).toBe(10);
  });

  it("stays true over a long run: a thousand presses land within a hundredth of a pixel", () => {
    let x = 12.345;
    for (let i = 0; i < 1000; i += 1) x = nudged(x, PX_300);
    expect(Math.abs(x - (12.345 + 1000 * PX_300)) / PX_300).toBeLessThan(0.01);
  });
});

describe("whose the arrow keys are", () => {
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
  const on = (target: EventTarget | null, defaultPrevented = false) => arrowsNudge({ target, defaultPrevented });
  const clickFocus = (el: HTMLElement) => {
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    el.focus();
  };
  const tabFocus = (el: HTMLElement) => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    el.focus();
  };

  it("the nudge's with nothing focused, on the canvas, and on plain buttons and switches", () => {
    expect(on(document.body)).toBe(true);
    expect(on(null)).toBe(true);
    expect(on(add('<div role="button" tabindex="0" aria-label="Select Alpha"></div>'))).toBe(true);
    expect(on(add("<button>Brush tool</button>"))).toBe(true);
    expect(on(add('<button role="switch" aria-checked="true">Grid</button>'))).toBe(true);
    expect(on(add('<input type="checkbox">'))).toBe(true);
  });

  it("not the nudge's when a control has already used the key", () => {
    expect(on(add("<button>Anything</button>"), true)).toBe(false);
  });

  it("not the nudge's while typing: a text field, a text area, a list of choices, a number field, text edited in place", () => {
    for (const html of ['<input type="text">', "<input>", '<input type="number">', '<input type="search">', "<textarea></textarea>", "<select><option>a</option></select>", '<input type="range">', '<input type="radio">']) {
      expect(on(add(html))).toBe(false);
    }
    const editable = add("<div>x</div>");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(on(editable)).toBe(false);
  });

  it("not the nudge's on what the arrows work themselves: sliders, lists, splitters, radio groups", () => {
    for (const html of [
      '<div role="slider" tabindex="0"></div>',
      '<input type="text" role="spinbutton">',
      '<div role="separator" tabindex="0"></div>',
      '<ul role="listbox"><li role="option" tabindex="0">One</li></ul>',
      '<div role="radiogroup"><button role="radio">A</button></div>',
      '<div role="tree"><div role="treeitem" tabindex="0">Node</div></div>',
    ]) {
      const el = add<HTMLElement>(html);
      const focusable = (el.querySelector("[tabindex], button") as HTMLElement | null) ?? el;
      clickFocus(focusable);
      expect(on(focusable)).toBe(false);
    }
  });

  it("not the nudge's inside a dialog or a menu, nor behind a dialog that holds the editor", () => {
    const ok = add('<div role="dialog"><button>OK</button></div>').querySelector("button")!;
    clickFocus(ok);
    expect(on(ok)).toBe(false);
    const item = add('<div role="menu"><button role="menuitem">Copy</button></div>').querySelector("button")!;
    clickFocus(item);
    expect(on(item)).toBe(false);
    add('<div role="dialog" aria-modal="true">Canvas size</div>');
    expect(on(document.body)).toBe(false);
  });

  it("a tab or a menu-bar entry gives the arrows up when clicked, and keeps them when reached by keyboard", () => {
    const tab = add<HTMLButtonElement>('<button role="tab">Fill</button>');
    clickFocus(tab);
    expect(on(tab)).toBe(true);
    const next = add<HTMLButtonElement>('<button role="tab">Stroke</button>');
    tabFocus(next);
    expect(on(next)).toBe(false);
    const file = add<HTMLButtonElement>('<button role="menuitem">File</button>');
    tabFocus(file);
    expect(on(file)).toBe(false);
    clickFocus(file);
    expect(on(file)).toBe(true);
  });
});
