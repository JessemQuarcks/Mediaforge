import { describe, expect, it } from "vitest";
import { SyncCore } from "./sync";
import type { Doc } from "./changes";

/** SyncCore.differs: edits made here and not yet taken to be sent — what a dropped connection would lose. */

const doc = (count: number): Doc => ({ designs: [], print: { startNumber: 1, count, gap: 4 } }) as unknown as Doc;

describe("SyncCore.differs", () => {
  it("is false for the document as last synced, and for an equal copy of it", () => {
    const synced = doc(1);
    const core = new SyncCore(synced);
    expect(core.differs(synced)).toBe(false);
    expect(core.differs(doc(1))).toBe(false);
  });

  it("is true for an edit not yet taken, without taking it", () => {
    const core = new SyncCore(doc(1));
    const edited = doc(2);
    expect(core.differs(edited)).toBe(true);
    expect(core.differs(edited)).toBe(true);
    expect(core.takeLocal(edited)).not.toBeNull();
    // Taken (sent): no longer a difference, but waiting for the server's word.
    expect(core.differs(edited)).toBe(false);
    expect(core.waiting).toBe(true);
  });
});
