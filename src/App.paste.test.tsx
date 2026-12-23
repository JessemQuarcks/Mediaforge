import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import type { AppState, ImageElement, LabelDesign, LabelElement } from "./types";

/**
 * Pasting a picture: Ctrl/⌘+V with a screenshot or a copied picture on the
 * clipboard drops it in as a new layer, placed on the label, as one undo
 * step — and Edit ▸ Paste does the same.
 */

/** A file whose text says what it "is": `img:400x200` decodes to that size; anything else doesn't decode. */
const image = (name = "image.png", size = "378x189") => new File([`img:${size}`], name, { type: "image/png" });
const dataUrl = (size = "378x189") => `data:image/png;base64,${btoa(`img:${size}`)}`;

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  set src(value: string) {
    setTimeout(() => {
      const said = /^img:(\d+)x(\d+)$/.exec(atob(value.split(",")[1] ?? ""));
      if (!said) return this.onerror?.();
      this.naturalWidth = Number(said[1]);
      this.naturalHeight = Number(said[2]);
      this.onload?.();
    }, 0);
  }
}

/** The async clipboard, as Edit ▸ Paste (and the fallback for browsers without a paste event) reads it. */
let clipboardRead: (() => Promise<unknown>) | undefined;
/** (After userEvent.setup(), which puts a clipboard of its own in place.) */
const stubClipboard = () => Object.defineProperty(navigator, "clipboard", { configurable: true, get: () => (clipboardRead ? { read: clipboardRead } : undefined) });
beforeEach(() => {
  vi.stubGlobal("Image", FakeImage);
  clipboardRead = undefined;
});
afterEach(() => vi.unstubAllGlobals());

const shape = (id: string, name: string): LabelElement =>
  ({ id, type: "shape", name, x: 10, y: 10, width: 18, height: 12, rotation: 0, visible: true, fill: "#cccccc", border: { style: "none", width: 0, color: "#000000", radius: 0 } }) as LabelElement;
const saved = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState).designs[0].elements;
const images = () => saved().filter((e): e is ImageElement => e.type === "image");
const toasts = () => [...document.querySelectorAll<HTMLElement>(".app-toast")].map((t) => `${t.dataset.tone}: ${t.querySelector('[role="status"], [role="alert"]')?.textContent}`);

let user = userEvent.setup();
const setup = async () => {
  user = userEvent.setup();
  stubClipboard();
  const design: LabelDesign = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [shape("a", "Alpha")] };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
  await screen.findByRole("button", { name: "Select Alpha" });
};

/** A paste event, as the browser fires it for Ctrl/⌘+V, carrying `files` and/or text of some types. */
const paste = (content: { files?: File[]; data?: Record<string, string> }, target: EventTarget = document.body) => {
  const event = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  event.clipboardData = { files: content.files ?? [], items: [], getData: (t: string) => content.data?.[t] ?? "" };
  act(() => void target.dispatchEvent(event));
  return event;
};

describe("Ctrl/⌘+V with a picture on the clipboard", () => {
  it("adds it as a new layer called “Pasted image”, selected, on the label, and says so", async () => {
    await setup();
    const e = paste({ files: [image()] });
    expect(e.defaultPrevented).toBe(true);
    await waitFor(() => expect(images()).toHaveLength(1));
    const [pic] = images();
    expect(pic.name).toBe("Pasted image");
    expect(pic.src).toMatch(/^data:image\/png;base64,/);
    // Natural 378 × 189 px is 100 × 50 mm: scaled to 80% of the label, in its middle.
    expect(pic).toMatchObject({ x: 10, y: 5, width: 80, height: 40 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Select Pasted image" })).toHaveAttribute("aria-pressed", "true"));
    expect(toasts()).toContain("success: Pasted the picture as a new layer.");
  });

  it("is one undo step, called “Paste image”", async () => {
    await setup();
    paste({ files: [image()] });
    await waitFor(() => expect(images()).toHaveLength(1));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(screen.getByRole("menuitem", { name: /^Undo Paste image/ })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(images()).toHaveLength(0));
    expect(saved().map((e) => e.name)).toEqual(["Alpha"]);
  });

  it("keeps the name of an image file copied in a file manager", async () => {
    await setup();
    paste({ files: [image("lime-photo.png")] });
    await waitFor(() => expect(images().map((e) => e.name)).toEqual(["lime-photo"]));
  });

  it("puts a second paste of the same picture a step aside, so both show", async () => {
    await setup();
    paste({ files: [image()] });
    await waitFor(() => expect(images()).toHaveLength(1));
    paste({ files: [image()] });
    await waitFor(() => expect(images()).toHaveLength(2));
    const [a, b] = images();
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.y).toBeGreaterThan(a.y);
    expect(b.x + b.width).toBeLessThanOrEqual(100.01);
  });

  it("works with focus on a control just clicked, such as a layer row", async () => {
    await setup();
    await user.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Alpha" }));
    paste({ files: [image()] }, document.activeElement!);
    await waitFor(() => expect(images()).toHaveLength(1));
  });
});

describe("a picture copied from a web page", () => {
  it("is taken from the page's markup when no image file came with it", async () => {
    await setup();
    paste({ data: { "text/html": `<meta charset="utf-8"><img src="${dataUrl()}" alt="logo">` } });
    await waitFor(() => expect(images().map((e) => e.name)).toEqual(["Pasted image"]));
  });

  it("says plainly when the picture can't be fetched from its site", async () => {
    await setup();
    const e = paste({ data: { "text/html": `<img src="https://example.com/logo.png">` } });
    expect(e.defaultPrevented).toBe(true);
    await waitFor(() => expect(toasts().join()).toMatch(/Couldn't get the pasted picture from its web page/));
    expect(images()).toHaveLength(0);
  });

  it("leaves copied text alone, even with a picture in it", async () => {
    await setup();
    const e = paste({ data: { "text/html": `<p>Fresh <img src="${dataUrl()}"> lime</p>`, "text/plain": "Fresh lime" } });
    expect(e.defaultPrevented).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(images()).toHaveLength(0);
    expect(toasts()).toEqual([]);
  });
});

describe("when a paste isn't the canvas's", () => {
  it("does nothing with only text on the clipboard", async () => {
    await setup();
    const e = paste({ data: { "text/plain": "Organic lime juice" } });
    expect(e.defaultPrevented).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(saved()).toHaveLength(1);
    expect(toasts()).toEqual([]);
  });

  it("leaves a paste into a text field to the field", async () => {
    await setup();
    const field = within(screen.getByRole("list", { name: "Layers" })).getByRole("spinbutton", { name: "Opacity of Alpha" });
    act(() => field.focus());
    paste({ files: [image()] }, field);
    // …nor asks the clipboard, when Ctrl+V is pressed there.
    const read = vi.fn(async () => []);
    clipboardRead = read;
    fireEvent.keyDown(field, { key: "v", code: "KeyV", ctrlKey: true });
    await new Promise((r) => setTimeout(r, 400));
    expect(images()).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
  });

  it("adds nothing behind an open dialog", async () => {
    await setup();
    await user.click(screen.getByRole("menuitem", { name: "Image" }));
    await user.click(screen.getByRole("menuitem", { name: /^Canvas Size/ }));
    const dialog = await screen.findByRole("dialog");
    paste({ files: [image()] }, dialog);
    paste({ files: [image()] });
    await new Promise((r) => setTimeout(r, 300));
    expect(images()).toHaveLength(0);
  });
});

describe("Ctrl/⌘+V in a browser that sends no paste event (Safari, with nothing editable focused)", () => {
  it("asks the clipboard for its picture instead", async () => {
    await setup();
    clipboardRead = async () => [{ types: ["image/png"], getType: async () => new Blob([`img:378x189`], { type: "image/png" }) }];
    await user.keyboard("{Control>}v{/Control}");
    await waitFor(() => expect(images().map((e) => e.name)).toEqual(["Pasted image"]));
  });

  it("doesn't ask when the paste event came, so nothing is pasted twice", async () => {
    await setup();
    const read = vi.fn(async () => [{ types: ["image/png"], getType: async () => new Blob([`img:378x189`], { type: "image/png" }) }]);
    clipboardRead = read;
    fireEvent.keyDown(document.body, { key: "v", code: "KeyV", ctrlKey: true });
    paste({ files: [image()] });
    await waitFor(() => expect(images()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 400));
    expect(read).not.toHaveBeenCalled();
    expect(images()).toHaveLength(1);
  });

  it("stays quiet when the browser won't share the clipboard", async () => {
    await setup();
    clipboardRead = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
    await user.keyboard("{Control>}v{/Control}");
    await new Promise((r) => setTimeout(r, 400));
    expect(images()).toHaveLength(0);
    expect(toasts()).toEqual([]);
  });
});

describe("Edit ▸ Paste", () => {
  const editPaste = async () => {
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    await user.click(screen.getByRole("menuitem", { name: /^Paste/ }));
  };

  it("pastes the picture on the clipboard", async () => {
    await setup();
    clipboardRead = async () => [{ types: ["image/png"], getType: async () => new Blob([`img:378x189`], { type: "image/png" }) }];
    await editPaste();
    await waitFor(() => expect(images().map((e) => e.name)).toEqual(["Pasted image"]));
  });

  it("says when there's no picture to paste", async () => {
    await setup();
    clipboardRead = async () => [{ types: ["text/plain"], getType: async () => new Blob(["words"], { type: "text/plain" }) }];
    await editPaste();
    await waitFor(() => expect(toasts().join()).toMatch(/There's no picture on the clipboard/));
  });

  it("says what to do when the browser won't let a menu read the clipboard", async () => {
    await setup();
    clipboardRead = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
    await editPaste();
    await waitFor(() => expect(toasts().join()).toMatch(/didn't share the clipboard.*Ctrl\+V/));
    clipboardRead = undefined;
    await editPaste();
    await waitFor(() => expect(toasts().join()).toMatch(/doesn't let a menu read the clipboard/));
  });
});
