import { describe, expect, it } from "vitest";
import { beginMarqueeDrag, onLabel } from "./marqueeKeys";

/** Shift and Alt while a marquee is dragged out, and the size that is read out. */

const none = { shift: false, alt: false };
const shift = { shift: true, alt: false };
const alt = { shift: false, alt: true };
const both = { shift: true, alt: true };
const free = { square: false, fromCenter: false };

describe("beginMarqueeDrag: with no selection yet", () => {
  it("shapes the marquee with keys held before the press: Shift a square, Alt from the centre", () => {
    expect(beginMarqueeDrag(shift, false, "new").constraint(shift)).toEqual({ square: true, fromCenter: false });
    expect(beginMarqueeDrag(alt, false, "new").constraint(alt)).toEqual({ square: false, fromCenter: true });
    expect(beginMarqueeDrag(both, false, "new").constraint(both)).toEqual({ square: true, fromCenter: true });
  });

  it("starts a selection whatever keys are held: there is nothing to add to", () => {
    expect(beginMarqueeDrag(shift, false, "new").mode).toBe("new");
    expect(beginMarqueeDrag(alt, false, "new").mode).toBe("new");
    // The options bar's mode stands.
    expect(beginMarqueeDrag(shift, false, "add").mode).toBe("add");
  });

  it("follows the keys as they are pressed and let go", () => {
    const drag = beginMarqueeDrag(none, false, "new");
    expect(drag.constraint(none)).toEqual(free);
    expect(drag.constraint(shift)).toEqual({ square: true, fromCenter: false });
    expect(drag.constraint(both)).toEqual({ square: true, fromCenter: true });
    expect(drag.constraint(alt)).toEqual({ square: false, fromCenter: true });
    expect(drag.constraint(none)).toEqual(free);
  });
});

describe("beginMarqueeDrag: with a selection", () => {
  it("takes keys held at the press as the mode: Shift adds, Alt subtracts, both intersect", () => {
    expect(beginMarqueeDrag(shift, true, "new").mode).toBe("add");
    expect(beginMarqueeDrag(alt, true, "new").mode).toBe("subtract");
    expect(beginMarqueeDrag(both, true, "new").mode).toBe("intersect");
    expect(beginMarqueeDrag(none, true, "subtract").mode).toBe("subtract");
  });

  it("doesn't shape the marquee with a key that chose the mode, for as long as it stays down", () => {
    const drag = beginMarqueeDrag(shift, true, "new");
    expect(drag.constraint(shift)).toEqual(free);
    expect(drag.constraint(shift)).toEqual(free);
    const sub = beginMarqueeDrag(alt, true, "new");
    expect(sub.constraint(alt)).toEqual(free);
  });

  it("shapes it once that key has been let go and pressed again, and keeps the mode", () => {
    const drag = beginMarqueeDrag(shift, true, "new");
    expect(drag.constraint(none)).toEqual(free);
    expect(drag.constraint(shift)).toEqual({ square: true, fromCenter: false });
    expect(drag.mode).toBe("add");
  });

  it("shapes it with the other key at once: adding (Shift held), Alt pressed mid-drag draws from the centre", () => {
    const drag = beginMarqueeDrag(shift, true, "new");
    expect(drag.constraint(both)).toEqual({ square: false, fromCenter: true });
    // Each key is let go on its own account.
    const inter = beginMarqueeDrag(both, true, "new");
    expect(inter.constraint(shift)).toEqual(free);
    expect(inter.constraint(both)).toEqual({ square: false, fromCenter: true });
  });

  it("shapes it with keys first pressed after the press", () => {
    const drag = beginMarqueeDrag(none, true, "new");
    expect(drag.mode).toBe("new");
    expect(drag.constraint(shift)).toEqual({ square: true, fromCenter: false });
  });
});

describe("onLabel", () => {
  const label = { width: 100, height: 50 };

  it("leaves a marquee that is wholly on the label as it is", () => {
    expect(onLabel({ x: 10, y: 10, width: 30, height: 15 }, label)).toEqual({ x: 10, y: 10, width: 30, height: 15 });
  });

  it("keeps the part on the label of one that runs past an edge", () => {
    expect(onLabel({ x: 80, y: 30, width: 50, height: 40 }, label)).toEqual({ x: 80, y: 30, width: 20, height: 20 });
    expect(onLabel({ x: -20, y: -5, width: 60, height: 30 }, label)).toEqual({ x: 0, y: 0, width: 40, height: 25 });
  });

  it("is nothing for one wholly off the label", () => {
    expect(onLabel({ x: 120, y: 60, width: 10, height: 10 }, label)).toMatchObject({ width: 0, height: 0 });
  });
});
