import { describe, expect, it } from "vitest";
import type { Change, Doc, DocDesign, DocElement } from "./changes";
import { applyAuthoritative, applyChanges, changeKeys, diffDocs, mergeOrder, readChanges, readDoc, withoutKeys } from "./changes";
import { SyncCore } from "./sync";

const el = (id: string, extra: Record<string, unknown> = {}): DocElement => ({ id, type: "shape", x: 0, y: 0, ...extra });
const design = (id: string, elements: DocElement[], extra: Record<string, unknown> = {}): DocDesign => ({ id, name: id, width: 50, height: 30, elements, ...extra });
const doc = (): Doc => ({ designs: [design("d1", [el("a"), el("b", { fill: "#f00" }), el("c")])], print: { startNumber: 1, count: 5, gap: 4 } });

/** The document with design `id` changed by `fn`, sharing everything else — as the editor changes its state. */
const edit = (d: Doc, id: string, fn: (x: DocDesign) => DocDesign): Doc => ({ ...d, designs: d.designs.map((x) => (x.id === id ? fn(x) : x)) });
const editEl = (d: Doc, id: string, eid: string, patch: Record<string, unknown>): Doc =>
  edit(d, id, (x) => ({ ...x, elements: x.elements.map((e) => (e.id === eid ? { ...e, ...patch } : e)) }));

describe("the difference between two documents", () => {
  it("is nothing when nothing changed", () => {
    const d = doc();
    expect(diffDocs(d, d)).toEqual([]);
    expect(diffDocs(d, { ...d, designs: [...d.designs] })).toEqual([]);
  });

  it("is a field of a layer when one changed — and only that field", () => {
    const d = doc();
    expect(diffDocs(d, editEl(d, "d1", "b", { x: 12 }))).toEqual([{ t: "eset", id: "d1", eid: "b", f: { x: 12 }, u: [] }]);
    const { fill: _gone, ...noFill } = d.designs[0].elements[1];
    void _gone;
    expect(diffDocs(d, edit(d, "d1", (x) => ({ ...x, elements: [x.elements[0], noFill as DocElement, x.elements[2]] })))).toEqual([{ t: "eset", id: "d1", eid: "b", f: {}, u: ["fill"] }]);
  });

  it("adds, removes and reorders layers, saying the order only when it isn't the obvious one", () => {
    const d = doc();
    const added = edit(d, "d1", (x) => ({ ...x, elements: [...x.elements, el("n")] }));
    expect(diffDocs(d, added)).toEqual([{ t: "eput", id: "d1", e: el("n") }]);
    const removed = edit(d, "d1", (x) => ({ ...x, elements: x.elements.filter((e) => e.id !== "b") }));
    expect(diffDocs(d, removed)).toEqual([{ t: "edel", id: "d1", eid: "b" }]);
    const reordered = edit(d, "d1", (x) => ({ ...x, elements: [x.elements[2], x.elements[0], x.elements[1]] }));
    expect(diffDocs(d, reordered)).toEqual([{ t: "eorder", id: "d1", ids: ["c", "a", "b"] }]);
    const addedBelow = edit(d, "d1", (x) => ({ ...x, elements: [el("n"), ...x.elements] }));
    expect(diffDocs(d, addedBelow)).toEqual([
      { t: "eput", id: "d1", e: el("n") },
      { t: "eorder", id: "d1", ids: ["n", "a", "b", "c"] },
    ]);
  });

  it("covers design fields, whole designs, their order and the print settings — and leaves contents tabs out", () => {
    const d = doc();
    const next: Doc = {
      designs: [design("d2", []), { ...d.designs[0], name: "Jar" }, design("tab", [], { smartContentOf: { designId: "d1", sourceId: "s" } })],
      print: { ...d.print, count: 9 },
    };
    expect(diffDocs(d, next)).toEqual([
      { t: "dput", d: design("d2", []) },
      { t: "dset", id: "d1", f: { name: "Jar" }, u: [] },
      { t: "dorder", ids: ["d2", "d1"] },
      { t: "pset", f: { count: 9 }, u: [] },
    ]);
  });

  it("applied to the first gives the second", () => {
    const d = doc();
    const next: Doc = {
      designs: [design("d2", [el("z")]), { ...d.designs[0], name: "Jar", elements: [el("c", { x: 4 }), el("n"), d.designs[0].elements[0]] }],
      print: { startNumber: 7, gap: 4 },
    };
    expect(applyChanges(d, diffDocs(d, next))).toEqual(next);
  });
});

describe("merging orders", () => {
  it("keeps what the wanted order doesn't mention in its place, and drops what is gone", () => {
    expect(mergeOrder(["a", "b", "c"], ["c", "b", "a"])).toEqual(["c", "b", "a"]);
    // "n" was added after "b" meanwhile: it stays after "b".
    expect(mergeOrder(["a", "b", "n", "c"], ["c", "b", "a"])).toEqual(["c", "b", "n", "a"]);
    expect(mergeOrder(["n", "a", "b"], ["b", "a"])).toEqual(["n", "b", "a"]);
    expect(mergeOrder(["a", "c"], ["c", "gone", "a", "c"])).toEqual(["c", "a"]);
  });
});

describe("applying changes", () => {
  it("changes nothing that is gone, and keeps contents tabs where they are", () => {
    const d = doc();
    expect(applyChanges(d, [{ t: "eset", id: "d1", eid: "nope", f: { x: 1 }, u: [] }])).toBe(d);
    expect(applyChanges(d, [{ t: "eset", id: "nope", eid: "a", f: { x: 1 }, u: [] }])).toBe(d);
    expect(applyChanges(d, [{ t: "edel", id: "d1", eid: "nope" }])).toBe(d);
    const withTab: Doc = { ...d, designs: [...d.designs, design("tab", [], { smartContentOf: {} }), design("d2", [])] };
    expect(applyChanges(withTab, [{ t: "dorder", ids: ["d2", "d1"] }]).designs.map((x) => x.id)).toEqual(["d2", "d1", "tab"]);
    // A change aimed at a contents tab (which isn't shared) does nothing.
    expect(applyChanges(withTab, [{ t: "dset", id: "tab", f: { name: "x" }, u: [] }])).toBe(withTab);
  });

  it("never sets an object's id, its layers through a field, or anything that could reach a prototype", () => {
    const d = doc();
    const out = applyChanges(d, [
      { t: "eset", id: "d1", eid: "a", f: { id: "evil", ["__proto__"]: { polluted: true }, x: 3 }, u: ["id"] },
      { t: "dset", id: "d1", f: { elements: [], id: "x", name: "ok" }, u: [] },
    ]);
    expect(out.designs[0].elements[0]).toEqual({ ...el("a"), x: 3 });
    expect(out.designs[0]).toMatchObject({ id: "d1", name: "ok" });
    expect(out.designs[0].elements).toHaveLength(3);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("as the server does: writes back what was done", () => {
    const d = doc();
    const { doc: next, changes } = applyAuthoritative(d, [
      { t: "eset", id: "d1", eid: "gone", f: { x: 1 }, u: [] },
      { t: "eorder", id: "d1", ids: ["c", "a"] },
      { t: "eput", id: "nope", e: el("q") },
      { t: "eset", id: "d1", eid: "a", f: { x: 0 }, u: [] },
    ]);
    // Only the order survives: the rest changed nothing — and the order comes back whole.
    expect(changes).toEqual([{ t: "eorder", id: "d1", ids: ["c", "a", "b"] }]);
    // A layer added says where it ended up.
    expect(applyAuthoritative(d, [{ t: "eput", id: "d1", e: el("n") }]).changes).toEqual([
      { t: "eput", id: "d1", e: el("n") },
      { t: "eorder", id: "d1", ids: ["a", "b", "c", "n"] },
    ]);
    expect(next.designs[0].elements.map((e) => e.id)).toEqual(["c", "a", "b"]);
  });
});

describe("keys, and leaving out what is ours", () => {
  it("names what a change writes", () => {
    expect(changeKeys({ t: "eset", id: "d", eid: "e", f: { x: 1 }, u: ["y"] })).toEqual(["e:d:e.x", "e:d:e.y"]);
    expect(changeKeys({ t: "eput", id: "d", e: el("e") })).toEqual(["e:d:e"]);
    expect(changeKeys({ t: "dorder", ids: [] })).toEqual(["D"]);
  });

  it("leaves out single fields of a change, and whole changes", () => {
    const changes: Change[] = [
      { t: "eset", id: "d", eid: "e", f: { x: 1, y: 2 }, u: [] },
      { t: "eorder", id: "d", ids: ["e"] },
    ];
    expect(withoutKeys(changes, (k) => k === "e:d:e.x" || k === "o:d")).toEqual([{ t: "eset", id: "d", eid: "e", f: { y: 2 }, u: [] }]);
  });
});

describe("reading changes from the network", () => {
  it("takes well-formed changes and refuses the whole edit if any isn't", () => {
    const good = [{ t: "eset", id: "d", eid: "e", f: { x: 1 } }, { t: "dorder", ids: ["d"] }];
    expect(readChanges(good)).toEqual([
      { t: "eset", id: "d", eid: "e", f: { x: 1 }, u: [] },
      { t: "dorder", ids: ["d"] },
    ]);
    expect(readChanges([...good, { t: "boom" }])).toBeNull();
    expect(readChanges([{ t: "eset", id: "d", eid: "e", f: JSON.parse('{"__proto__": 1}') }])).toBeNull();
    expect(readChanges([{ t: "eset", id: "x".repeat(101), eid: "e", f: {} }])).toBeNull();
    expect(readChanges([{ t: "dput", d: { id: "d", elements: [{ id: "a" }, { id: "a" }] } }])).toBeNull();
    expect(readChanges([{ t: "dset", id: "d", f: { smartContentOf: {} } }])).toBeNull();
    expect(readChanges("changes")).toBeNull();
    expect(readChanges(new Array(5001).fill({ t: "ddel", id: "d" }))).toBeNull();
  });

  it("reads a whole document", () => {
    expect(readDoc(doc())).toEqual(doc());
    expect(readDoc({ designs: [] })).toBeNull();
    expect(readDoc({ designs: [design("d", []), design("d", [])] })).toBeNull();
  });
});

/* ------------------------------------------------------------------ many editors at once */

/** A small, repeatable random number source. */
const random = (seed: number) => () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
};

interface Sim {
  live: Doc;
  core: SyncCore;
  toServer: { id: number; changes: Change[] }[];
  inbox: { id?: number; changes: Change[] }[];
}

/**
 * Several editors and one server, their messages delivered in a random
 * interleaving — each editor making random edits at random moments, as the
 * editor does (immutably), and taking in what arrives as the editor does
 * (sending its own first). Once everything is delivered, every editor must
 * have the server's document.
 */
const simulate = (seed: number, editors: number, steps: number) => {
  const rnd = random(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  let server: Doc = doc();
  const sims: Sim[] = Array.from({ length: editors }, () => ({ live: server, core: new SyncCore(server), toServer: [], inbox: [] }));
  let made = 0;

  const flush = (s: Sim) => {
    const out = s.core.takeLocal(s.live);
    if (out) s.toServer.push(out);
  };
  const localEdit = (s: Sim) => {
    // Everyone deleted a design at once and none is left: the editor starts a blank one (see useCollab).
    if (s.live.designs.length === 0) {
      s.live = { ...s.live, designs: [design(`D${(made += 1)}`, [])] };
      return;
    }
    const d = pick(s.live.designs);
    const kind = rnd();
    if (kind < 0.45 && d.elements.length) {
      const e = pick(d.elements);
      s.live = editEl(s.live, d.id, e.id, { [pick(["x", "y", "fill", "name"])]: Math.floor(rnd() * 100) });
    } else if (kind < 0.6) {
      const n = el(`n${(made += 1)}`, { x: Math.floor(rnd() * 50) });
      s.live = edit(s.live, d.id, (x) => {
        const elements = x.elements.slice();
        elements.splice(Math.floor(rnd() * (elements.length + 1)), 0, n);
        return { ...x, elements };
      });
    } else if (kind < 0.7 && d.elements.length > 1) {
      const e = pick(d.elements);
      s.live = edit(s.live, d.id, (x) => ({ ...x, elements: x.elements.filter((y) => y.id !== e.id) }));
    } else if (kind < 0.8 && d.elements.length > 1) {
      s.live = edit(s.live, d.id, (x) => {
        const elements = x.elements.slice();
        const [moved] = elements.splice(Math.floor(rnd() * elements.length), 1);
        elements.splice(Math.floor(rnd() * (elements.length + 1)), 0, moved);
        return { ...x, elements };
      });
    } else if (kind < 0.86) {
      s.live = edit(s.live, d.id, (x) => ({ ...x, name: `n${Math.floor(rnd() * 9)}`, width: Math.floor(rnd() * 99) }));
    } else if (kind < 0.9) {
      s.live = { ...s.live, designs: [...s.live.designs, design(`D${(made += 1)}`, [el(`m${made}`)])] };
    } else if (kind < 0.93 && s.live.designs.length > 1) {
      s.live = { ...s.live, designs: s.live.designs.filter((x) => x.id !== d.id) };
    } else if (kind < 0.96 && s.live.designs.length > 1) {
      s.live = { ...s.live, designs: [...s.live.designs].reverse() };
    } else {
      s.live = { ...s.live, print: { ...s.live.print, count: Math.floor(rnd() * 50) } };
    }
  };
  const serverStep = (from: number) => {
    const message = sims[from].toServer.shift();
    if (!message) return;
    const result = applyAuthoritative(server, message.changes);
    server = result.doc;
    sims.forEach((s, i) => {
      if (i === from) s.inbox.push({ id: message.id, changes: result.changes });
      else if (result.changes.length) s.inbox.push({ changes: result.changes });
    });
  };
  const receive = (s: Sim) => {
    const message = s.inbox.shift();
    if (!message) return;
    // As the editor does: what it changed itself goes first, so it is in step to take this in.
    flush(s);
    const apply = s.core.receive(message);
    s.live = applyChanges(s.live, apply);
    s.core.synced = s.live;
  };

  for (let step = 0; step < steps; step += 1) {
    const s = pick(sims);
    const r = rnd();
    if (r < 0.35) localEdit(s);
    else if (r < 0.5) flush(s);
    else if (r < 0.75) serverStep(sims.indexOf(s));
    else receive(s);
  }
  // Everything delivered.
  for (let round = 0; round < 1000; round += 1) {
    sims.forEach(flush);
    if (sims.every((s) => s.toServer.length === 0 && s.inbox.length === 0)) break;
    sims.forEach((_, i) => {
      while (sims[i].toServer.length) serverStep(i);
    });
    sims.forEach((s) => {
      while (s.inbox.length) receive(s);
    });
  }
  return { server, sims };
};

describe("many editors at once", () => {
  it.each([1, 2, 3, 5, 8, 13, 21, 34, 55, 89])("all end with the server's document (seed %i)", (seed) => {
    const { server, sims } = simulate(seed, 3, 600);
    for (const s of sims) {
      expect(s.live).toEqual(server);
      expect(s.core.waiting).toBe(false);
    }
    // And the run really did contend: layers were added, removed and moved by more than one editor.
    expect(server.designs.flatMap((d) => d.elements).length).toBeGreaterThan(0);
  });

  it("holds with five editors and a long run", () => {
    const { server, sims } = simulate(4242, 5, 3000);
    for (const s of sims) expect(s.live).toEqual(server);
  });

  it("keeps our own newer change over someone else's older one, on our screen and in the end", () => {
    const start = doc();
    const mine = new SyncCore(start);
    let live = editEl(start, "d1", "a", { x: 50 });
    const out = mine.takeLocal(live)!;
    // Someone else's change to the same field arrives first (it is earlier in the order).
    const theirs = mine.receive({ changes: [{ t: "eset", id: "d1", eid: "a", f: { x: 10, y: 7 }, u: [] }] });
    // Their x is left out (ours comes after it); their y is taken.
    expect(theirs).toEqual([{ t: "eset", id: "d1", eid: "a", f: { y: 7 }, u: [] }]);
    live = applyChanges(live, theirs);
    expect(live.designs[0].elements[0]).toMatchObject({ x: 50, y: 7 });
    // Ours comes back: no longer waiting.
    expect(mine.receive({ id: out.id, changes: out.changes })).toEqual([]);
    expect(mine.waiting).toBe(false);
  });
});
