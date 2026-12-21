import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import type { LabelDesign, LabelElement, ShapeElement, SmartObjectElement, TextElement } from "../../types";
import { DEFAULT_TYPOGRAPHY, createBlankDesign } from "../defaults";
import { convertToSmartObject, applyContentEdit, openContentsDesign } from "../smartObjects";
import { normalizeDesign } from "../storage";
import { ImportError, applyImport, collectionFileName, parseCollection, planImport, serializeCollection } from "./exchange";
import {
  LibraryFullError,
  addAsset,
  addCollection,
  addSwatches,
  applyLibraryChange,
  deleteAsset,
  deleteCollection,
  duplicateAsset,
  getLibrary,
  loadLibrary,
  moveAsset,
  renameAsset,
  renameCollection,
  resetLibraryForTests,
  setAssetKind,
  setSwatchColor,
  updateAssetContent,
} from "./library";
import type { Asset } from "./model";
import { MAX_ASSETS } from "./model";
import {
  assetLayers,
  assetUseCounts,
  colorOfLayer,
  contentFromImage,
  contentFromLayers,
  contentOfSource,
  freeName,
  kindOfContent,
  linkStatus,
  nameOfContent,
  normalizeAsset,
  placeAsset,
  placesLinked,
  relinkSource,
  syncDesign,
  unlinkSource,
  withColor,
} from "./model";
import { loadStored } from "./store";

const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };
const box = (id: string, patch: Partial<ShapeElement> = {}): ShapeElement => ({ id, name: id, type: "shape", x: 10, y: 10, width: 20, height: 10, rotation: 0, visible: true, fill: "#336699", border: NONE, ...patch });
const word = (id: string, patch: Partial<TextElement> = {}): TextElement => ({ id, name: id, type: "text", x: 12, y: 12, width: 16, height: 6, rotation: 0, visible: true, text: "LIME", typography: { ...DEFAULT_TYPOGRAPHY }, ...patch });
const label = (elements: LabelElement[], extra: Partial<LabelDesign> = {}): LabelDesign => ({ ...createBlankDesign("Jar"), width: 100, height: 50, elements, ...extra });

let n = 0;
const makeId = () => `id${(n += 1)}`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  resetLibraryForTests();
  await loadLibrary();
});

const logoDesign = () =>
  label([box("plate", { groupId: "g" }), word("name", { groupId: "g" }), box("other", { x: 60 })], { groups: [{ id: "g", name: "Badge", visible: true, collapsed: false }] });

describe("layers as an asset", () => {
  it("takes the selected group as it is, on a canvas cut to it", () => {
    const content = contentFromLayers(logoDesign(), ["g"])!;
    expect(content).toMatchObject({ width: 20, height: 10, groups: [{ id: "g", name: "Badge" }] });
    expect(content.elements.map((e) => [e.id, e.x, e.y, e.groupId])).toEqual([["plate", 0, 0, "g"], ["name", 2, 2, "g"]]);
    expect(kindOfContent(content)).toBe("group");
    expect(nameOfContent(content)).toBe("Badge");
    expect(contentFromLayers(logoDesign(), [])).toBeNull();
  });

  it("files a lone picture and a lone shape as what they are", () => {
    expect(kindOfContent(contentFromLayers(logoDesign(), ["other"])!)).toBe("shape");
    const picture = contentFromImage("data:image/png;base64,AAAA", "Photo", 30, 20, "p");
    expect(kindOfContent(picture)).toBe("image");
    expect(picture.elements[0]).toMatchObject({ type: "image", width: 30, height: 20, fit: "fill" });
  });

  it("leaves behind what ties a layer to its design, and brings what it needs to draw", () => {
    const font = { id: "f", family: "Brandon", src: "data:font/woff2;base64,AAAA", weight: "400", style: "normal" as const };
    const design = label(
      [box("a", { spots: [{ inkId: "ink", part: "fill" }], linkId: "L" }), word("t", { typography: { ...DEFAULT_TYPOGRAPHY, fontFamily: '"Brandon", sans-serif' } })],
      { fonts: [font, { ...font, id: "g", family: "Unused" }], spotInks: [{ id: "ink", name: "Red", color: "#ff0000", kind: "spot" }] }
    );
    const content = contentFromLayers(design, ["a", "t"])!;
    expect(content.elements[0]).not.toHaveProperty("spots");
    expect(content.elements[0]).not.toHaveProperty("linkId");
    expect(content.fonts).toEqual([font]);
    // Smart objects among the layers bring their contents.
    const smart = convertToSmartObject({ elements: design.elements, groups: [], smartObjects: [] }, ["a"], makeId)!;
    const nested = contentFromLayers({ ...design, elements: smart.elements, smartObjects: smart.smartObjects }, [smart.id, "t"])!;
    expect(nested.sources).toHaveLength(1);
    // A plain smart object alone gives its own contents, not a smart object inside one.
    const alone = contentFromLayers({ ...design, elements: smart.elements, smartObjects: smart.smartObjects }, [smart.id])!;
    expect(alone.elements.map((e) => e.type)).toEqual(["shape"]);
    expect(alone.sources).toBeUndefined();
  });

  it("reads and sets a layer's colour, for swatches", () => {
    expect(colorOfLayer(box("a"))).toBe("#336699");
    expect(colorOfLayer(box("a", { fill: "none", border: { ...NONE, style: "solid", width: 1, color: "#FF0000" } }))).toBe("#ff0000");
    expect(colorOfLayer(word("t"))).toBe("#000000");
    expect((withColor(box("a"), "#112233") as ShapeElement).fill).toBe("#112233");
    expect((withColor(word("t"), "#112233") as TextElement).typography.color).toBe("#112233");
    const picture = contentFromImage("data:image/png;base64,AAAA", "P", 1, 1, "p").elements[0];
    expect(withColor(picture, "#112233")).toBe(picture);
  });
});

describe("the library", () => {
  it("makes a collection for the first asset, and names assets apart", () => {
    const content = contentFromLayers(logoDesign(), ["g"])!;
    const first = addAsset({ content })!;
    const second = addAsset({ content })!;
    const { collections, assets } = getLibrary();
    expect(collections.map((c) => c.name)).toEqual(["My library"]);
    expect(first).toMatchObject({ kind: "group", name: "Badge", collectionId: collections[0].id });
    expect(second.name).toBe("Badge 2");
    expect(assets).toHaveLength(2);
    expect(addAsset({ color: "#FF8800" })).toMatchObject({ kind: "swatch", color: "#ff8800", name: "#FF8800" });
    expect(addAsset({})).toBeNull();
    expect(freeName("Logo", ["logo", "Logo 2"])).toBe("Logo 3");
  });

  it("is still there after a reload", async () => {
    const brand = addCollection("Krauter");
    const asset = addAsset({ collectionId: brand.id, name: "Mark", kind: "logo", content: contentFromLayers(logoDesign(), ["g"])! })!;
    addAsset({ collectionId: brand.id, color: "#00aa55", name: "Leaf green" });
    await settle();
    // A new session: nothing in memory, everything read back from the database.
    resetLibraryForTests();
    expect(getLibrary().assets).toHaveLength(0);
    await loadLibrary();
    const back = getLibrary();
    expect(back).toMatchObject({ ready: true, persisted: true });
    expect(back.collections).toEqual([brand]);
    expect(back.assets.map((a) => [a.name, a.kind])).toEqual([["Mark", "logo"], ["Leaf green", "swatch"]]);
    expect(back.assets[0]).toEqual(asset);
  });

  it("keeps a change another tab has not seen, and reads what another tab wrote", async () => {
    const asset = addAsset({ color: "#111111" })!;
    await settle();
    // Another tab recolours it: this session has nothing unsaved in the way.
    const stored = await loadStored();
    expect(stored.assets[0].color).toBe("#111111");
    setSwatchColor(asset.id, "#222222");
    await settle();
    expect((await loadStored()).assets[0].color).toBe("#222222");
  });

  it("renames, files, duplicates and deletes without touching what assets hold", async () => {
    const content = contentFromLayers(logoDesign(), ["g"])!;
    const asset = addAsset({ content })!;
    const stamp = getLibrary().contentStamp;
    const other = addCollection("Other");
    expect(renameAsset(asset.id, "  The   mark ")).toBe(true);
    setAssetKind(asset.id, "logo");
    moveAsset(asset.id, other.id);
    const copy = duplicateAsset(asset.id)!;
    expect(getLibrary().assets.find((a) => a.id === asset.id)).toMatchObject({ name: "The mark", kind: "logo", collectionId: other.id, revision: asset.revision });
    expect(copy.name).toBe("The mark copy");
    expect(getLibrary().contentStamp).toBe(stamp);
    expect(renameCollection(other.id, "My library")).toBe(false);
    expect(renameCollection(other.id, "Brand")).toBe(true);
    deleteAsset(copy.id);
    deleteCollection(other.id);
    expect(getLibrary().assets).toHaveLength(0);
    await settle();
    expect((await loadStored()).collections.map((c) => c.name)).toEqual(["My library"]);
  });

  it("gives an asset a new revision when what it holds is replaced", () => {
    const asset = addAsset({ content: contentFromLayers(logoDesign(), ["g"])! })!;
    const stamp = getLibrary().contentStamp;
    const next = updateAssetContent(asset.id, contentFromLayers(logoDesign(), ["other"])!)!;
    expect(next.revision).toBeGreaterThan(asset.revision);
    expect(next.content!.elements).toHaveLength(1);
    expect(getLibrary().contentStamp).toBe(stamp + 1);
  });
});

describe("placing an asset", () => {
  const logo = (): Asset => addAsset({ name: "Mark", kind: "logo", content: contentFromLayers(logoDesign(), ["g"])! })!;

  it("puts it on the label as a smart object linked to the asset", () => {
    const asset = logo();
    const placed = placeAsset(label([box("bg")]), asset, makeId, { at: { x: 50, y: 25 } })!;
    const layer = placed.design.elements[1] as SmartObjectElement;
    expect(layer).toMatchObject({ type: "smart", name: "Mark", x: 40, y: 20, width: 20, height: 10 });
    expect(placed.ids).toEqual([layer.id]);
    const source = placed.design.smartObjects!.find((s) => s.id === layer.sourceId)!;
    expect(source.asset).toEqual({ id: asset.id, revision: asset.revision });
    expect(source.elements.map((e) => e.name)).toEqual(["plate", "name"]);
    // Ids of its own: two placements share nothing.
    const again = placeAsset(placed.design, asset, makeId)!;
    const ids = again.design.smartObjects!.flatMap((s) => s.elements.map((e) => e.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(assetUseCounts([again.design]).get(asset.id)).toBe(2);
    expect(assetLayers(again.design, asset.id)).toHaveLength(2);
    // And it is a design the editor saves and loads, link and all.
    const saved = normalizeDesign(JSON.parse(JSON.stringify(again.design)))!;
    expect(saved.smartObjects!.map((s) => s.asset)).toEqual([{ id: asset.id, revision: asset.revision }, { id: asset.id, revision: asset.revision }]);
  });

  it("shrinks an asset bigger than the label to fit it", () => {
    const big = addAsset({ content: contentFromImage("data:image/png;base64,AAAA", "Photo", 400, 100, "p") })!;
    const layer = placeAsset(label([]), big, makeId)!.design.elements[0];
    expect(layer).toMatchObject({ x: 0, y: 12.5, width: 100, height: 25 });
  });

  it("places a shape, or anything asked for unlinked, as layers to edit", () => {
    const shape = addAsset({ content: contentFromLayers(logoDesign(), ["other"])!, name: "Tab" })!;
    expect(placesLinked(shape)).toBe(false);
    const placed = placeAsset(label([]), shape, makeId)!;
    expect(placed.design.elements[0]).toMatchObject({ type: "shape", name: "Tab", x: 40, y: 20, width: 20, height: 10 });
    expect(placed.design.smartObjects).toBeUndefined();
    const loose = placeAsset(label([]), logo(), makeId, { linked: false })!;
    expect(loose.design.elements.map((e) => e.name)).toEqual(["plate", "name"]);
    expect(loose.design.groups!.map((g) => g.name)).toEqual(["Badge"]);
    expect(loose.ids).toHaveLength(2);
  });

  it("has nothing to place for a swatch, and refuses a full design", () => {
    expect(placeAsset(label([]), addAsset({ color: "#ff0000" })!, makeId)).toBeNull();
    const full = label(Array.from({ length: 200 }, (_, i) => box(`b${i}`)));
    expect(placeAsset(full, logo(), makeId)).toBeNull();
  });
});

describe("keeping placed assets up to date", () => {
  const setup = () => {
    const asset = addAsset({ name: "Mark", kind: "logo", content: contentFromLayers(logoDesign(), ["g"])! })!;
    const placed = placeAsset(label([box("bg")]), asset, makeId, { at: { x: 50, y: 25 } })!;
    // Shown at twice its size, turned.
    const design = { ...placed.design, elements: placed.design.elements.map((e) => (e.type === "smart" ? { ...e, x: 30, y: 15, width: 40, height: 20, rotation: 30 } : e)) };
    return { asset, design };
  };
  const assets = () => new Map(getLibrary().assets.map((a) => [a.id, a]));
  const source = (d: LabelDesign) => d.smartObjects!.find((s) => s.asset)!;

  it("brings every placement up to a newer revision, at the scale it was shown at", () => {
    const { asset, design } = setup();
    expect(linkStatus(source(design).asset!, assets().get(asset.id))).toBe("current");
    expect(syncDesign(design, assets(), makeId)).toEqual({ design, updated: [] });

    // The asset becomes a single wider shape: 40 × 10 where it was 20 × 10.
    const wide = label([box("wide", { width: 40, fill: "#ff0000" })]);
    const next = updateAssetContent(asset.id, contentFromLayers(wide, ["wide"])!)!;
    expect(linkStatus(source(design).asset!, next)).toBe("outdated");
    const synced = syncDesign(design, assets(), makeId);
    expect(synced.updated).toEqual([asset.id]);
    const after = source(synced.design);
    expect(after).toMatchObject({ width: 40, height: 10, asset: { id: asset.id, revision: next.revision } });
    expect(after.elements.map((e) => e.name)).toEqual(["wide"]);
    // Twice its size still, about the same centre (50, 25), turned as it was.
    expect(synced.design.elements[1]).toMatchObject({ x: 10, y: 15, width: 80, height: 20, rotation: 30 });
    // Nothing more to do the second time.
    expect(syncDesign(synced.design, assets(), makeId).design).toBe(synced.design);
  });

  it("leaves contents edited in the design alone until they are pushed or reverted", () => {
    const { asset, design } = setup();
    const src = source(design);
    // Edit Contents: the plate turns green in this design.
    const tab = openContentsDesign(design, src, "tab");
    const edited = applyContentEdit(design, { ...tab, elements: tab.elements.map((e) => (e.type === "shape" ? { ...e, fill: "#00ff00" } : e)) });
    expect(source(edited).asset).toEqual({ id: asset.id, revision: asset.revision, edited: true });
    // Opening the tab and changing nothing is not an edit.
    expect(source(applyContentEdit(design, tab)).asset).toEqual(src.asset);

    updateAssetContent(asset.id, contentFromLayers(label([box("new")]), ["new"])!);
    expect(linkStatus(source(edited).asset!, assets().get(asset.id))).toBe("edited");
    expect(syncDesign(edited, assets(), makeId).design).toBe(edited);
    // Reverting takes the library's.
    const reverted = syncDesign(edited, assets(), makeId, { force: true, sourceId: src.id });
    expect(source(reverted.design).elements.map((e) => e.name)).toEqual(["new"]);
    expect(source(reverted.design).asset!.edited).toBeUndefined();
    // Pushing makes the design's contents the asset, and the design a copy of that revision.
    const pushed = updateAssetContent(asset.id, contentOfSource(edited, src.id)!)!;
    expect((pushed.content!.elements[0] as ShapeElement).fill).toBe("#00ff00");
    const relinked = relinkSource(edited, src.id, { id: asset.id, revision: pushed.revision });
    expect(linkStatus(source(relinked).asset!, pushed)).toBe("current");
  });

  it("says when the library has no such asset, and unlinks", () => {
    const { asset, design } = setup();
    deleteAsset(asset.id);
    expect(linkStatus(source(design).asset!, assets().get(asset.id))).toBe("missing");
    expect(syncDesign(design, assets(), makeId).design).toBe(design);
    const free = unlinkSource(design, source(design).id);
    expect(free.smartObjects![0].asset).toBeUndefined();
    expect(free.elements).toBe(design.elements);
  });

  it("follows an asset placed inside another asset", () => {
    const { asset, design } = setup();
    // A block holding the placed logo, saved as an asset of its own and placed elsewhere.
    const block = addAsset({ name: "Block", content: contentFromLayers(design, design.elements.map((e) => e.id))! })!;
    expect(block.content!.sources![0].asset).toEqual({ id: asset.id, revision: asset.revision });
    const elsewhere = placeAsset(label([]), block, makeId)!.design;
    updateAssetContent(asset.id, contentFromLayers(label([box("fresh")]), ["fresh"])!);
    const synced = syncDesign(elsewhere, assets(), makeId);
    expect(synced.updated).toEqual([asset.id]);
    expect(synced.design.smartObjects!.find((s) => s.asset?.id === asset.id)!.elements.map((e) => e.name)).toEqual(["fresh"]);
    // The block itself has not changed in the library: it is not reported.
    expect(synced.design.smartObjects!.find((s) => s.asset?.id === block.id)!.asset).toEqual({ id: block.id, revision: block.revision });
  });
});

describe("a collection as a file", () => {
  const brand = () => {
    const collection = addCollection("Krauter brand");
    const mark = addAsset({ collectionId: collection.id, name: "Mark", kind: "logo", content: contentFromLayers(logoDesign(), ["g"])! })!;
    const green = addAsset({ collectionId: collection.id, name: "Leaf", color: "#00aa55" })!;
    return { collection, mark, green };
  };
  const file = (c = getLibrary().collections[0]) => serializeCollection(c, getLibrary().assets);

  it("exports a collection and brings it into an empty library as it was", async () => {
    const { collection, mark, green } = brand();
    // Something in another collection stays out of the file.
    addAsset({ collectionId: addCollection("Scratch").id, color: "#123456" });
    const text = file(collection);
    expect(collectionFileName("Krauter: brand/2026")).toBe("Krauter brand2026.assets.json");
    await settle();
    globalThis.indexedDB = new IDBFactory();
    resetLibraryForTests();
    await loadLibrary();

    const plan = planImport(getLibrary(), parseCollection(text));
    expect(plan).toMatchObject({ existing: null, updated: [], unchanged: [] });
    expect(plan.added).toHaveLength(2);
    const result = applyImport(getLibrary(), plan, "merge");
    applyLibraryChange(result.collections, result.assets);
    expect(getLibrary().collections).toEqual([collection]);
    // The same ids and revisions: designs made elsewhere find their assets here.
    expect(getLibrary().assets).toEqual([mark, green]);
  });

  it("updates the collection it already has: changed assets take the file's content", () => {
    const { mark, green } = brand();
    const old = file();
    // Elsewhere the mark was redrawn and a colour added; here it was renamed.
    const newer = JSON.parse(old);
    newer.assets[0].revision = mark.revision + 5000;
    newer.assets[0].content.elements[0].fill = "#ff0000";
    newer.assets.push({ id: "extra", kind: "swatch", name: "Sun", color: "#ffcc00", createdAt: green.createdAt + 10, revision: green.createdAt + 10 });
    renameAsset(mark.id, "Our mark");
    const plan = planImport(getLibrary(), parseCollection(JSON.stringify(newer)));
    expect([plan.added.length, plan.updated.length, plan.unchanged.length, plan.newerHere.length]).toEqual([1, 1, 1, 0]);
    const stamp = getLibrary().contentStamp;
    const result = applyImport(getLibrary(), plan, "merge");
    applyLibraryChange(result.collections, result.assets);
    const after = getLibrary().assets;
    expect(after.map((a) => a.name)).toEqual(["Our mark", "Leaf", "Sun"]);
    expect(after[0]).toMatchObject({ id: mark.id, revision: mark.revision + 5000 });
    expect((after[0].content!.elements[0] as ShapeElement).fill).toBe("#ff0000");
    expect(after[1]).toBe(green);
    expect(getLibrary().contentStamp).toBe(stamp + 1);
    // An older copy of the file changes nothing that is newer here.
    const stale = planImport(getLibrary(), parseCollection(old));
    expect([stale.added.length, stale.updated.length, stale.newerHere.length]).toEqual([0, 0, 1]);
  });

  it("imports beside what is there as a copy tied to nothing", () => {
    const { collection } = brand();
    const result = applyImport(getLibrary(), planImport(getLibrary(), parseCollection(file())), "copy");
    applyLibraryChange(result.collections, result.assets);
    expect(getLibrary().collections.map((c) => c.name)).toEqual(["Krauter brand", "Krauter brand 2"]);
    expect(getLibrary().assets).toHaveLength(4);
    expect(result.collectionId).not.toBe(collection.id);
    expect(new Set(getLibrary().assets.map((a) => a.id)).size).toBe(4);
  });

  it("refuses what isn't a collection, and drops only the entries it can't read", () => {
    expect(() => parseCollection("not json")).toThrow(ImportError);
    expect(() => parseCollection(JSON.stringify({ format: "label-number-generator/preset-set", version: 1 }))).toThrow(/not an asset collection/);
    brand();
    const damaged = JSON.parse(file());
    expect(() => parseCollection(JSON.stringify({ ...damaged, version: 99 }))).toThrow(/newer version/);
    damaged.assets.push({ id: "bad", kind: "swatch", color: "javascript:alert(1)" }, { id: "bad2", kind: "image", content: { width: 1, height: 1, elements: [] } });
    damaged.assets[0].content.elements[0].fill = "url(javascript:alert(1))";
    const parsed = parseCollection(JSON.stringify(damaged));
    expect(parsed.assets).toHaveLength(2);
    expect(parsed.rejected).toBe(2);
    // What is kept went through the same validation as a saved design.
    expect((parsed.assets[0].content!.elements[0] as ShapeElement).fill).not.toContain("javascript");
    expect(normalizeAsset({ id: "a b", kind: "swatch", color: "#000000" }, "c")).toBeNull();
    expect(() => parseCollection(JSON.stringify({ ...damaged, assets: [] }))).toThrow(/no assets/);
  });
});

describe("a palette into the library", () => {
  const swatches = (collectionId: string) => getLibrary().assets.filter((a) => a.collectionId === collectionId);

  it("goes into a new collection of its own, named for it, its swatches named in order", async () => {
    addCollection("My library");
    const { collection, added, skipped } = addSwatches({ newName: "Sea glass" }, "Sea glass", ["#2E8B57", "#8fbc8f", "#f0fff0"]);
    expect(collection.name).toBe("Sea glass");
    expect(skipped).toBe(0);
    expect(added.map((a) => [a.kind, a.name, a.color])).toEqual([
      ["swatch", "Sea glass 1", "#2e8b57"],
      ["swatch", "Sea glass 2", "#8fbc8f"],
      ["swatch", "Sea glass 3", "#f0fff0"],
    ]);
    // In that order in the library, and kept: read back from storage the same.
    expect(swatches(collection.id).map((a) => a.name)).toEqual(["Sea glass 1", "Sea glass 2", "Sea glass 3"]);
    await settle();
    const stored = await loadStored();
    expect(stored.collections.map((c) => c.name)).toEqual(["My library", "Sea glass"]);
    expect(stored.assets.filter((a) => a.collectionId === collection.id).map((a) => a.color)).toEqual(["#2e8b57", "#8fbc8f", "#f0fff0"]);
  });

  it("a new collection whose name is taken gets a name of its own", () => {
    addCollection("Brand");
    expect(addSwatches({ newName: "Brand" }, "Brand", ["#111111"]).collection.name).toBe("Brand 2");
  });

  it("goes into an existing collection — a brand kit — without adding colours it already has, and clear of its names", () => {
    const brand = addCollection("Krauter brand");
    addAsset({ collectionId: brand.id, color: "#2e8b57", name: "Leaf" });
    addAsset({ collectionId: brand.id, color: "#ffffff", name: "Spring 1" });
    const { collection, added, skipped } = addSwatches({ collectionId: brand.id }, "Spring", ["#2E8B57", "#f4d03f", "#f4d03f", "#c0392b"]);
    expect(collection.id).toBe(brand.id);
    // The leaf green was there already, and the yellow came twice.
    expect(skipped).toBe(2);
    expect(added.map((a) => [a.name, a.color])).toEqual([
      ["Spring 1 2", "#f4d03f"],
      ["Spring 2", "#c0392b"],
    ]);
    expect(swatches(brand.id)).toHaveLength(4);
    expect(getLibrary().collections).toHaveLength(1);
  });

  it("adds nothing when the collection has every colour already", () => {
    const brand = addCollection("Brand");
    addAsset({ collectionId: brand.id, color: "#123456" });
    const before = getLibrary().assets;
    expect(addSwatches({ collectionId: brand.id }, "Again", ["#123456"])).toMatchObject({ added: [], skipped: 1 });
    expect(getLibrary().assets).toBe(before);
  });

  it("all or nothing: a library without room for every colour takes none", () => {
    addCollection("Full");
    const many = Array.from({ length: MAX_ASSETS - 1 }, (_, i) => ({ id: `s${i}`, collectionId: getLibrary().collections[0].id, kind: "swatch" as const, name: `S${i}`, color: "#000000", createdAt: i + 1, revision: i + 1 }));
    applyLibraryChange([], many);
    expect(() => addSwatches({ newName: "Two" }, "Two", ["#ff0000", "#00ff00"])).toThrow(LibraryFullError);
    expect(getLibrary().assets).toHaveLength(MAX_ASSETS - 1);
    expect(getLibrary().collections).toHaveLength(1);
  });
});

