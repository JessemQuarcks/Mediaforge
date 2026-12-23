import { afterEach, describe, expect, it } from "vitest";
import { guardStrayFileDrops } from "./fileDropGuard";

/** A file dropped where nothing takes it must not be opened by the browser in place of the editor. */

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  document.body.innerHTML = "";
});

const fire = (type: "dragover" | "drop", target: Element, types: string[]) => {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: { types: string[]; dropEffect: string } };
  event.dataTransfer = { types, dropEffect: "copy" };
  target.dispatchEvent(event);
  return event;
};
const panel = () => document.body.appendChild(document.createElement("div"));

describe("guardStrayFileDrops", () => {
  it("takes the browser's default away from a file dropped where nothing accepts it", () => {
    stop = guardStrayFileDrops();
    const over = fire("dragover", panel(), ["Files"]);
    expect(over.defaultPrevented).toBe(true);
    // The pointer shows there is no dropping here.
    expect(over.dataTransfer.dropEffect).toBe("none");
    expect(fire("drop", panel(), ["Files"]).defaultPrevented).toBe(true);
  });

  it("leaves alone a drop that something on the page has taken", () => {
    stop = guardStrayFileDrops();
    const zone = panel();
    zone.addEventListener("dragover", (e) => {
      e.preventDefault();
      (e as DragEvent & { dataTransfer: { dropEffect: string } }).dataTransfer.dropEffect = "copy";
    });
    const over = fire("dragover", zone, ["Files"]);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe("copy");
  });

  it("has nothing to do with drags that carry no files", () => {
    stop = guardStrayFileDrops();
    expect(fire("dragover", panel(), ["text/plain"]).defaultPrevented).toBe(false);
    expect(fire("drop", panel(), ["text/plain", "application/x-label-asset"]).defaultPrevented).toBe(false);
  });

  it("stops guarding once switched off", () => {
    guardStrayFileDrops()();
    expect(fire("drop", panel(), ["Files"]).defaultPrevented).toBe(false);
  });
});
