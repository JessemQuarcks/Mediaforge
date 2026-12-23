import "@testing-library/jest-dom/vitest";
import { afterEach, beforeAll, beforeEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { preloadLazyComponents } from "../lib/lazyComponent";
import { getLocale, getLocaleChoice, setLocale, tr } from "../i18n";

/**
 * Tests that run in Node rather than jsdom (the collaboration server's, which
 * open real sockets and fetch from a real server) get none of what follows:
 * it is all about standing in for a browser.
 */
const inBrowser = typeof window !== "undefined" && typeof Element !== "undefined";

if (inBrowser) {
  /**
   * jsdom implements neither of these. Both are layout APIs the editor uses for
   * presentation only — zoom-to-fit and drag capture — so a no-op stand-in lets
   * the behaviour under test run without changing it.
   */
  if (!("ResizeObserver" in globalThis)) {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver =
      ResizeObserverStub as unknown as typeof globalThis.ResizeObserver;
  }

  if (!Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
  }

  /**
   * jsdom ships no PointerEvent, so testing-library falls back to a bare Event
   * and drops clientX/clientY/button. A MouseEvent subclass keeps them, which
   * the canvas's pointer maths needs.
   */
  if (!("PointerEvent" in globalThis)) {
    class PointerEventStub extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? "mouse";
      }
    }
    globalThis.PointerEvent = PointerEventStub as unknown as typeof globalThis.PointerEvent;
  }

  /**
   * jsdom never loads a picture: an <img> fires neither load nor error, so
   * code that waits to learn a picture's size waits out its whole timeout.
   * Here a picture "loads" at once, with no size — what that wait would
   * have ended in — so such code carries on as it would, without the wait.
   * (Tests that need pictures to decode, or to fail, stub `Image` themselves.)
   */
  {
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    if (src?.set) {
      Object.defineProperty(HTMLImageElement.prototype, "src", {
        ...src,
        set(this: HTMLImageElement, value: string) {
          src.set!.call(this, value);
          if (typeof this.onload === "function") setTimeout(() => this.onload?.(new Event("load")), 0);
        },
      });
    }
  }

  /**
   * jsdom's window is 1024 px wide, which is narrow enough for the editor to
   * fold its docks to icons (see `compactSides`). Tests describe the editor on
   * a desktop screen; the ones about narrow windows set the width themselves.
   */
  const DESKTOP_WIDTH = 1440;
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: DESKTOP_WIDTH });
  });

  /**
   * The big dialogs load on demand. The app fetches them in the background
   * just after it starts; tests begin from that settled state, so a dialog
   * opens in the same render as the click that asked for it. (Loading itself
   * is covered by lazyComponent's own tests.)
   */
  beforeAll(() => preloadLazyComponents());

  /**
   * The editor looks for the local AI server on start-up. Tests must never
   * reach the network, so by default the server is simply "not running";
   * tests of the AI features install their own fake with `vi.stubGlobal`.
   */
  beforeEach(() => {
    // The app opens on its Home screen. Editor tests start in the editor, as a
    // user who switched Home off at start-up would; Home's own tests turn it on.
    localStorage.setItem("label-number-generator:home:v1", JSON.stringify({ showOnStartup: false }));
    // And they describe the editor with every tool and menu entry to hand: in All tools mode. The modes
    // themselves (lib/modes) start a fresh workspace in Vector, and have their own tests.
    localStorage.setItem("label-number-generator:workspace:v1", JSON.stringify({ mode: "all" }));
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("No network in tests")))
    );
  });

  afterEach(() => {
    cleanup();
    // Every test starts in English, whatever language the one before it left the editor in.
    if (getLocale() !== "en" || getLocaleChoice() !== "auto" || tr("common.cancel") !== "Cancel") void setLocale("auto", { remember: false });
    localStorage.clear();
    vi.unstubAllGlobals();
  });
}
