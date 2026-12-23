import { describe, expect, it } from "vitest";
import { TOAST_LIMIT, dropToast, pushToast, toastDuration, type Toast } from "./toasts";

const messages = (list: Toast[]) => list.map((t) => t.message);

describe("the toast list", () => {
  it("stacks what is sent, newest last", () => {
    let list = pushToast([], 1, "success", "Exported Jar.png");
    list = pushToast(list, 2, "info", "Tip");
    list = pushToast(list, 3, "error", "The export failed");
    expect(list.map((t) => [t.id, t.tone, t.message])).toEqual([
      [1, "success", "Exported Jar.png"],
      [2, "info", "Tip"],
      [3, "error", "The export failed"],
    ]);
  });

  it("renews a message sent again while it shows, rather than stacking it twice", () => {
    let list = pushToast([], 1, "info", "Select a layer first");
    list = pushToast(list, 2, "info", "Select a layer first");
    expect(list).toEqual([{ id: 1, tone: "info", message: "Select a layer first", renewed: 1 }]);
    // The same words in another tone are another toast.
    expect(pushToast(list, 3, "error", "Select a layer first")).toHaveLength(2);
  });

  it("makes room past the limit by letting the oldest go", () => {
    let list: Toast[] = [];
    for (let i = 1; i <= TOAST_LIMIT + 2; i += 1) list = pushToast(list, i, "info", `Message ${i}`);
    expect(list).toHaveLength(TOAST_LIMIT);
    expect(messages(list)).toEqual(["Message 3", "Message 4", "Message 5", "Message 6"]);
  });

  it("keeps an error in the stack while there is anything else to let go", () => {
    let list = pushToast([], 1, "error", "The batch failed");
    for (let i = 2; i <= TOAST_LIMIT + 2; i += 1) list = pushToast(list, i, "info", `Message ${i}`);
    expect(messages(list)).toEqual(["The batch failed", "Message 4", "Message 5", "Message 6"]);
    // Nothing but errors: the oldest of them goes.
    let errors: Toast[] = [];
    for (let i = 1; i <= TOAST_LIMIT + 1; i += 1) errors = pushToast(errors, i, "error", `Error ${i}`);
    expect(messages(errors)).toEqual(["Error 2", "Error 3", "Error 4", "Error 5"]);
  });

  it("drops one by its id", () => {
    const list = pushToast(pushToast([], 1, "info", "A"), 2, "info", "B");
    expect(messages(dropToast(list, 1))).toEqual(["B"]);
    expect(dropToast(list, 9)).toEqual(list);
  });

  it("gives a few seconds, more for an error and for a long message", () => {
    expect(toastDuration("success")).toBe(4000);
    expect(toastDuration("info", "Short")).toBe(4000);
    expect(toastDuration("error")).toBe(7000);
    expect(toastDuration("info", "x".repeat(85))).toBe(5000);
    expect(toastDuration("info", "x".repeat(2000))).toBe(8000);
  });
});
