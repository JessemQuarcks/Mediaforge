/**
 * A collection as a file — a brand's logos, colours and blocks to hand to
 * someone else, or to carry to another computer — and bringing one back in.
 *
 * The file keeps every asset's own id and revision. So importing a newer
 * copy of a collection the library already has *updates* it: assets that
 * changed take the file's content, and every design that placed them
 * follows, exactly as if they had been edited here. Nothing is changed
 * before `planImport` has said what would happen.
 */
import { newId } from "../units";
import type { Asset, AssetCollection, AssetLibrary } from "./model";
import { MAX_ASSETS, cleanName, freeName, normalizeAsset, normalizeCollection, sameContent } from "./model";
import { tr } from "../../i18n";

export const COLLECTION_FORMAT = "label-number-generator/asset-collection";
export const COLLECTION_VERSION = 1;
/** Bigger than any real collection; a file past this is something else. */
export const IMPORT_MAX_BYTES = 200 * 1024 * 1024;

/** A collection as the text of a file. Thumbnails stay behind: they are redrawn where the file lands. */
export const serializeCollection = (collection: AssetCollection, assets: readonly Asset[]): string =>
  JSON.stringify({
    format: COLLECTION_FORMAT,
    version: COLLECTION_VERSION,
    exported: new Date().toISOString(),
    collection: { id: collection.id, name: collection.name, createdAt: collection.createdAt },
    assets: assets
      .filter((a) => a.collectionId === collection.id)
      .map((a) => {
        const { thumb: _thumb, collectionId: _in, ...rest } = a;
        void _thumb;
        void _in;
        return rest;
      }),
  });

/** A safe file name for a collection: "Krauter brand.assets.json". */
export const collectionFileName = (name: string): string => `${name.replace(/[^\w\- ]+/g, "").trim() || "collection"}.assets.json`;

export interface ParsedCollection {
  collection: AssetCollection;
  assets: Asset[];
  /** Entries of the file that could not be read as assets. */
  rejected: number;
}

export class ImportError extends Error {}

/** Read a collection file. Throws `ImportError`, in words for the user, when it isn't one. */
export const parseCollection = (text: string): ParsedCollection => {
  if (text.length > IMPORT_MAX_BYTES) throw new ImportError(tr("assets.exchange.thisFileIsTooBigTo"));
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportError(tr("assets.exchange.thisIsNotAnAssetCollection"));
  }
  const file = raw as { format?: unknown; version?: unknown; collection?: unknown; assets?: unknown } | null;
  if (!file || typeof file !== "object" || file.format !== COLLECTION_FORMAT) throw new ImportError(tr("assets.exchange.thisIsNotAnAssetCollection"));
  if (typeof file.version !== "number" || file.version > COLLECTION_VERSION) throw new ImportError(tr("assets.exchange.thisCollectionWasSavedByA"));
  const collection = normalizeCollection(file.collection);
  if (!collection || !Array.isArray(file.assets)) throw new ImportError(tr("assets.exchange.thisIsNotAnAssetCollection"));
  const seen = new Set<string>();
  const assets: Asset[] = [];
  let rejected = 0;
  for (const entry of file.assets.slice(0, MAX_ASSETS)) {
    const asset = normalizeAsset(entry, collection.id);
    if (asset && !seen.has(asset.id)) {
      seen.add(asset.id);
      assets.push(asset);
    } else rejected += 1;
  }
  rejected += Math.max(0, file.assets.length - MAX_ASSETS);
  if (assets.length === 0) throw new ImportError(tr("assets.exchange.thisCollectionHasNoAssetsThat"));
  return { collection, assets, rejected };
};

export interface ImportPlan {
  parsed: ParsedCollection;
  /** The library's collection with the file's id, if it has one. */
  existing: AssetCollection | null;
  /** Assets the library doesn't have. */
  added: Asset[];
  /** Assets the library has with other content, and the file's is newer. */
  updated: Asset[];
  /** Assets the library has with other content that is newer than the file's: left as they are. */
  newerHere: Asset[];
  /** Assets the library has, the same. */
  unchanged: Asset[];
}

/** What importing the file would do to the library, without doing it. */
export const planImport = (library: AssetLibrary, parsed: ParsedCollection): ImportPlan => {
  const byId = new Map(library.assets.map((a) => [a.id, a]));
  const plan: ImportPlan = { parsed, existing: library.collections.find((c) => c.id === parsed.collection.id) ?? null, added: [], updated: [], newerHere: [], unchanged: [] };
  for (const asset of parsed.assets) {
    const mine = byId.get(asset.id);
    if (!mine) plan.added.push(asset);
    else if (sameContent(mine, asset)) plan.unchanged.push(asset);
    else if (asset.revision > mine.revision) plan.updated.push(asset);
    else plan.newerHere.push(asset);
  }
  return plan;
};

export interface ImportResult {
  collections: AssetCollection[];
  assets: Asset[];
  collectionId: string;
  added: number;
  updated: number;
}

/**
 * The records to write for a plan.
 *
 * - `merge`: into the library as the collection it is. New assets are added
 *   and changed ones updated — in whichever collection they are filed now —
 *   keeping the names and kinds they were given here. Assets the library has
 *   that the file doesn't are kept.
 * - `copy`: beside it, as a collection of its own with ids of its own, tied
 *   to nothing already placed.
 */
export const applyImport = (library: AssetLibrary, plan: ImportPlan, mode: "merge" | "copy"): ImportResult => {
  const { parsed } = plan;
  const names = library.collections.map((c) => c.name);
  if (mode === "copy") {
    // After every collection there is, so it is listed last.
    const collection: AssetCollection = { id: newId(), name: freeName(parsed.collection.name, names), createdAt: Math.max(Date.now(), ...library.collections.map((c) => c.createdAt + 1)) };
    const assets = parsed.assets.map((a): Asset => ({ ...a, id: newId(), collectionId: collection.id }));
    return { collections: [collection], assets, collectionId: collection.id, added: assets.length, updated: 0 };
  }
  const byId = new Map(library.assets.map((a) => [a.id, a]));
  const collection: AssetCollection = plan.existing ?? { ...parsed.collection, name: freeName(cleanName(parsed.collection.name), names), createdAt: parsed.collection.createdAt || Date.now() };
  const added = plan.added.map((a): Asset => ({ ...a, collectionId: collection.id }));
  const updated = plan.updated.map((a): Asset => {
    const mine = byId.get(a.id) as Asset;
    // The content and its revision are the file's; where it is filed and what it is called are the library's.
    return { ...a, collectionId: mine.collectionId, name: mine.name, kind: mine.kind === "swatch" || a.kind === "swatch" ? a.kind : mine.kind, createdAt: mine.createdAt };
  });
  return { collections: plan.existing ? [] : [collection], assets: [...added, ...updated], collectionId: collection.id, added: added.length, updated: updated.length };
};
