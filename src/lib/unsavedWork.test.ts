import { afterEach, describe, expect, it } from "vitest";
import { guardUnload, unsavedWork, unsavedWorkIn, watchUnsaved, type UnsavedCheck } from "./unsavedWork";

/** What closing a tab or leaving the page would lose, asked at that moment. */

const stops: (() => void)[] = [];
const watch = (check: UnsavedCheck) => {
  const box = { current: check };
  stops.push(watchUnsaved(box));
  return box;
};
afterEach(() => stops.splice(0).forEach((stop) => stop()));

const leave = () => {
  const event = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
  guardUnload(event);
  return event.defaultPrevented;
};

describe("unsaved work", () => {
  it("has nothing at risk, and lets the page go, when no check finds anything", () => {
    watch(() => null);
    expect(unsavedWork()).toEqual([]);
    expect(leave()).toBe(false);
  });

  it("collects what every check finds, asked at that moment", () => {
    let transforming = false;
    watch(() => (transforming ? { what: "A Free Transform not yet applied", document: "d1" } : null));
    watch(() => ({ what: "Edits to the shared project not yet sent", document: null }));
    expect(unsavedWork().map((w) => w.what)).toEqual(["Edits to the shared project not yet sent"]);
    transforming = true;
    expect(unsavedWork().map((w) => w.what)).toEqual(["A Free Transform not yet applied", "Edits to the shared project not yet sent"]);
    expect(leave()).toBe(true);
  });

  it("asks a check's latest version, without registering it again", () => {
    const box = watch(() => null);
    expect(unsavedWork()).toHaveLength(0);
    box.current = () => ({ what: "Changes in Liquify not yet applied", document: "d1" });
    expect(unsavedWork()).toHaveLength(1);
  });

  it("puts to a closing tab only what belongs to its document", () => {
    watch(() => ({ what: "A crop of the label not yet applied", document: "d1" }));
    watch(() => ({ what: "A Free Transform not yet applied", document: "d2" }));
    watch(() => ({ what: "Changes this browser couldn't store", document: null }));
    expect(unsavedWorkIn("d1").map((w) => w.what)).toEqual(["A crop of the label not yet applied"]);
    expect(unsavedWorkIn("d3")).toEqual([]);
  });

  it("stops asking a check once it is unwatched", () => {
    const stop = watchUnsaved({ current: () => ({ what: "Something", document: null }) });
    expect(unsavedWork()).toHaveLength(1);
    stop();
    expect(unsavedWork()).toHaveLength(0);
    expect(leave()).toBe(false);
  });

  it("never traps anyone on the page because a check broke", () => {
    watch(() => {
      throw new Error("broken");
    });
    expect(unsavedWork()).toEqual([]);
    expect(leave()).toBe(false);
  });
});
