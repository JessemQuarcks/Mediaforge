import { useEffect, useMemo, useRef, useState } from "react";
import type { LabelDesign } from "../types";
import type { MenuEntry } from "./Menu";
import { Button, ColorInput, Select, TextInput } from "./controls";
import { Icon } from "./icons";
import Label from "./Label";
import { PX_PER_MM } from "../lib/units";
import type { ImportPlan } from "../lib/assets/exchange";
import { ImportError, applyImport, collectionFileName, parseCollection, planImport, serializeCollection } from "../lib/assets/exchange";
import { assetFromFile } from "../lib/assets/files";
import type { LibraryState } from "../lib/assets/library";
import {
  LibraryFullError,
  addAsset,
  addCollection,
  applyLibraryChange,
  deleteAsset,
  deleteCollection,
  duplicateAsset,
  moveAsset,
  renameAsset,
  renameCollection,
  setAssetKind,
  setAssetThumb,
  setSwatchColor,
} from "../lib/assets/library";
import type { Asset, AssetKind } from "../lib/assets/model";
import { ASSET_DRAG_TYPE, ASSET_KINDS, assetLayers, assetUseCounts, colorOfLayer, contentAsDesign, kindLabel, placesLinked } from "../lib/assets/model";
import { renderThumb } from "../lib/assets/thumb";
import { tr } from "../i18n";

/** The edge of a tile's picture, px. */
const TILE = 64;

const Note = ({ children, danger = false }: { children: React.ReactNode; danger?: boolean }) => (
  <p className={`text-[11px] leading-snug ${danger ? "text-[var(--danger)]" : "text-[var(--text-faint)]"}`}>{children}</p>
);

/** An asset in miniature: its colour, its stored picture, or — until there is one — its content drawn live. */
const AssetThumb = ({ asset }: { asset: Asset }) => {
  if (asset.kind === "swatch") return <span aria-hidden="true" className="block h-full w-full rounded-[4px] border border-[var(--border-strong)]" style={{ backgroundColor: asset.color }} />;
  if (asset.thumb) return <img src={asset.thumb} alt="" draggable={false} className="max-h-full max-w-full object-contain" />;
  const content = asset.content;
  if (!content) return null;
  const k = TILE / (Math.max(content.width, content.height) * PX_PER_MM);
  return (
    <div aria-hidden="true" className="pointer-events-none">
      <Label design={contentAsDesign(content, asset.name)} number={1} scale={k} hidePlaceholders />
    </div>
  );
};

/** A name typed in full before it is taken: Enter or leaving the field keeps it, Escape leaves it as it was. */
const NameField = ({ label, value, onCommit, onCancel, autoFocus = false }: { label: string; value: string; onCommit: (name: string) => void; onCancel?: () => void; autoFocus?: boolean }) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const keep = () => {
    if (draft.trim() && draft.trim() !== value) onCommit(draft);
    else {
      setDraft(value);
      onCancel?.();
    }
  };
  return (
    <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-dim)]">
      {label}
      <input
        type="text"
        autoFocus={autoFocus}
        className="ui-field rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-xs font-normal text-[var(--text)] outline-none focus:border-[var(--accent)]"
        value={draft}
        maxLength={80}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            keep();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setDraft(value);
            onCancel?.();
          }
        }}
      />
    </label>
  );
};

/** A button that opens a menu where it is. */
const MenuButton = ({ title, onOpen, children }: { title: string; onOpen: (event: React.MouseEvent) => void; children: React.ReactNode }) => (
  <button
    type="button"
    title={title}
    aria-haspopup="menu"
    onClick={onOpen}
    className="flex shrink-0 items-center gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-3)]"
  >
    <Icon name="more" /> {children}
  </button>
);

/** Assets whose pictures are being drawn, so two panels (or two renders) don't draw one twice. */
const drawing = new Set<string>();

export interface AssetsPanelProps {
  library: LibraryState;
  /** The design on the canvas. */
  design: LabelDesign;
  /** Every open design, for how often an asset is placed. */
  designs: LabelDesign[];
  /** The selected layers and groups, as selected. */
  selectedIds: string[];
  /** Put an asset on the canvas, in the middle: linked (a smart object that follows the library) or as layers of its own. Unset: the asset's usual way. */
  onPlace: (asset: Asset, linked?: boolean) => void;
  /** Colour the selected layers with a swatch. */
  onApplySwatch: (asset: Asset) => void;
  /** Show this collection (a palette was just added to it). A new nonce asks again. */
  focus?: { collectionId: string; nonce: number } | null;
  /** Open Color Palette: colours that go together, made or pulled from a picture, added here as swatches. */
  onMakePalette?: () => void;
  /** Add the selected layers to a collection as one asset. */
  onAddSelection: (collectionId: string | null) => void;
  /** Replace what an asset holds with the selected layers: every placement of it follows. */
  onUpdateFromSelection: (asset: Asset) => void;
  onSelectLayers: (ids: string[]) => void;
  onContextMenu: (event: React.MouseEvent, items: MenuEntry[], label: string) => void;
  onSaveFile: (text: string, filename: string) => void;
  notify: (tone: "info" | "error", message: string) => void;
}

/**
 * Window ▸ Assets: the library kept across projects. Pictures, logos,
 * shapes, colours and groups of layers in named collections; drag one onto
 * the canvas (or double-click it) to place it. Pictures, logos and groups
 * go in as smart objects linked to the asset, so changing the asset here
 * changes it wherever it is placed. A collection can be exported as one
 * file and imported somewhere else.
 */
/** The last request to show a collection that the panel has scrolled into view for (see `focus`). */
let scrolledFocus: number | null = null;

const AssetsPanel = ({ library, design, designs, selectedIds, onPlace, onApplySwatch, onAddSelection, onUpdateFromSelection, onSelectLayers, onContextMenu, onSaveFile, notify, focus, onMakePalette }: AssetsPanelProps) => {
  // Opened to show a collection (a palette just added to it), the panel starts on it: opening a panel can mount it afresh.
  const [collectionId, setCollectionId] = useState<string | null>(() => focus?.collectionId ?? null);
  const collection = library.collections.find((c) => c.id === collectionId) ?? library.collections[0] ?? null;
  const [kind, setKind] = useState<AssetKind | "all">("all");
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  // Asked to show a collection: shown, with nothing filtered out, and the panel scrolled into view in the dock —
  // once for each ask (not again whenever the panel is opened), and only counted as done once it is.
  useEffect(() => {
    if (!focus) return;
    setCollectionId(focus.collectionId);
    setKind("all");
    setQuery("");
    if (scrolledFocus === focus.nonce) return;
    const nonce = focus.nonce;
    // After the dock has laid the panel out (it may only just have been opened).
    const t = window.setTimeout(() => {
      if (!rootRef.current) return;
      rootRef.current.scrollIntoView?.({ block: "start", behavior: "smooth" });
      scrolledFocus = nonce;
    }, 80);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [naming, setNaming] = useState<"new" | "rename" | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** The asset about to be deleted, once asked: the library has no undo. */
  const [removing, setRemoving] = useState<string | null>(null);
  const [pending, setPending] = useState<ImportPlan | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);

  const inCollection = useMemo(() => library.assets.filter((a) => a.collectionId === collection?.id), [library.assets, collection?.id]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inCollection.filter((a) => (kind === "all" || a.kind === kind) && (!q || a.name.toLowerCase().includes(q)));
  }, [inCollection, kind, query]);
  const picked = inCollection.find((a) => a.id === pickedId) ?? null;
  const uses = useMemo(() => assetUseCounts(designs), [designs]);

  // Pictures for the tiles are drawn once, in turn, and kept with their assets.
  useEffect(() => {
    let stopped = false;
    void (async () => {
      for (const asset of inCollection) {
        if (stopped) return;
        if (!asset.content || asset.thumb || drawing.has(`${asset.id}:${asset.revision}`)) continue;
        drawing.add(`${asset.id}:${asset.revision}`);
        const thumb = await renderThumb(asset.content);
        if (thumb) setAssetThumb(asset.id, asset.revision, thumb);
      }
    })();
    return () => {
      stopped = true;
    };
  }, [inCollection]);

  /** Run something that adds to the library; a full library says so instead of throwing. */
  const guarded = <T,>(fn: () => T): T | null => {
    try {
      return fn();
    } catch (error) {
      if (error instanceof LibraryFullError) notify("error", error.message);
      else throw error;
      return null;
    }
  };

  const addFiles = async (files: File[]) => {
    let added: Asset | null = null;
    for (const file of files) {
      try {
        const input = await assetFromFile(file);
        added = guarded(() => addAsset({ ...input, collectionId: collection?.id })) ?? added;
      } catch (error) {
        notify("error", error instanceof Error ? error.message : tr("assetsPanel.thatFileCouldNotBeAdded"));
      }
    }
    if (added) {
      setCollectionId(added.collectionId);
      setPickedId(added.id);
    }
  };

  const importFile = async (file: File) => {
    try {
      const plan = planImport(library, parseCollection(await file.text()));
      // A collection the library already has (or assets of it, filed elsewhere): ask before changing them.
      if (plan.existing || plan.updated.length || plan.unchanged.length || plan.newerHere.length) setPending(plan);
      else finishImport(plan, "merge");
    } catch (error) {
      notify("error", error instanceof ImportError ? error.message : tr("assetsPanel.thatFileCouldNotBeRead"));
    }
  };

  const finishImport = (plan: ImportPlan, mode: "merge" | "copy") => {
    setPending(null);
    const result = guarded(() => {
      const made = applyImport(library, plan, mode);
      applyLibraryChange(made.collections, made.assets);
      return made;
    });
    if (!result) return;
    setCollectionId(result.collectionId);
    setPickedId(null);
    const name = mode === "merge" && plan.existing ? plan.existing.name : (result.collections[0]?.name ?? plan.parsed.collection.name);
    notify(
      "info",
      [
        result.updated ? tr("assetsPanel.importedNameAddedUpdated", { name, added: result.added, updated: result.updated }) : tr("assetsPanel.importedNameAddedAssets", { name, added: result.added }),
        plan.parsed.rejected ? tr("assetsPanel.rejectedEntriesCouldNotBeRead", { rejected: plan.parsed.rejected }) : "",
      ]
        .filter(Boolean)
        .join(" ")
    );
  };

  const exportCollection = () => {
    if (!collection) return;
    onSaveFile(serializeCollection(collection, library.assets), collectionFileName(collection.name));
  };

  const collectionMenu = (event: React.MouseEvent) =>
    onContextMenu(
      event,
      [
        { label: tr("assetsPanel.newCollection"), onSelect: () => setNaming("new") },
        { label: tr("assetsPanel.renameCollection"), disabled: !collection, onSelect: () => setNaming("rename") },
        { kind: "separator" },
        { label: tr("assetsPanel.importCollection"), onSelect: () => importRef.current?.click() },
        { label: tr("assetsPanel.exportCollection"), disabled: inCollection.length === 0, onSelect: exportCollection },
        { kind: "separator" },
        { label: tr("assetsPanel.deleteCollection"), danger: true, disabled: !collection, onSelect: () => setDeleting(true) },
      ],
      tr("assetsPanel.collection")
    );

  const askRemove = (asset: Asset) => {
    setPickedId(asset.id);
    setRemoving(asset.id);
  };

  const assetMenu = (asset: Asset): MenuEntry[] => {
    const others = library.collections.filter((c) => c.id !== asset.collectionId);
    const here = assetLayers(design, asset.id);
    if (asset.kind === "swatch") {
      return [
        { label: tr("assetsPanel.applyToSelectedLayers"), disabled: selectedIds.length === 0, onSelect: () => onApplySwatch(asset) },
        { kind: "separator" },
        ...(others.length ? [{ kind: "submenu" as const, label: tr("assetsPanel.moveTo"), items: others.map((c) => ({ label: c.name, onSelect: () => moveAsset(asset.id, c.id) })) }] : []),
        { label: tr("assetsPanel.duplicate"), onSelect: () => void guarded(() => duplicateAsset(asset.id)) },
        { label: tr("assetsPanel.delete"), danger: true, onSelect: () => askRemove(asset) },
      ];
    }
    return [
      { label: tr("assetsPanel.placeLinked"), onSelect: () => onPlace(asset, true) },
      { label: tr("assetsPanel.placeAsLayers"), onSelect: () => onPlace(asset, false) },
      { kind: "separator" },
      { label: tr("assetsPanel.replaceWithSelectedLayers"), disabled: selectedIds.length === 0, onSelect: () => onUpdateFromSelection(asset) },
      { label: tr("assetsPanel.selectWhereItIsPlacedHere"), disabled: here.length === 0, onSelect: () => onSelectLayers(here.map((e) => e.id)) },
      { kind: "separator" },
      {
        kind: "submenu",
        label: tr("assetsPanel.fileAs"),
        items: ASSET_KINDS.filter((k) => k.kind !== "swatch").map((k) => ({ label: k.label, checked: asset.kind === k.kind, onSelect: () => setAssetKind(asset.id, k.kind) })),
      },
      ...(others.length ? [{ kind: "submenu" as const, label: tr("assetsPanel.moveTo"), items: others.map((c) => ({ label: c.name, onSelect: () => moveAsset(asset.id, c.id) })) }] : []),
      { label: tr("assetsPanel.duplicate"), onSelect: () => void guarded(() => duplicateAsset(asset.id)) },
      { label: tr("assetsPanel.delete"), danger: true, onSelect: () => askRemove(asset) },
    ];
  };

  const counts = useMemo(() => {
    const by = new Map<AssetKind, number>();
    for (const a of inCollection) by.set(a.kind, (by.get(a.kind) ?? 0) + 1);
    return by;
  }, [inCollection]);
  const pickedUses = picked ? (uses.get(picked.id) ?? 0) : 0;
  const pickedHere = picked ? assetLayers(design, picked.id) : [];

  return (
    // `relative`: the hidden file inputs are placed inside the panel, where the dock's scrolling clips them, not out on the page.
    <div ref={rootRef} className="relative flex flex-col gap-2.5 p-2.5">
      <input
        ref={importRef}
        type="file"
        aria-label={tr("assetsPanel.importAnAssetCollection")}
        accept=".json,application/json"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importFile(file);
        }}
      />
      <input
        ref={filesRef}
        type="file"
        aria-label={tr("assetsPanel.addPicturesToTheLibrary")}
        accept="image/*"
        multiple
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) void addFiles(files);
        }}
      />

      {!library.persisted && <Note danger>{tr("assetsPanel.thisBrowserWouldNotStoreThe")}</Note>}

      {/* ---------- the collection ---------- */}
      <div className="flex items-end gap-1.5">
        <div className="min-w-0 flex-1">
          {library.collections.length > 0 ? (
            <Select
              label={tr("assetsPanel.collection")}
              value={collection?.id ?? ""}
              options={library.collections.map((c) => ({ label: `${c.name} (${library.assets.filter((a) => a.collectionId === c.id).length})`, value: c.id }))}
              onChange={(id) => {
                setCollectionId(id);
                setPickedId(null);
              }}
            />
          ) : (
            <Note>{library.ready ? tr("assetsPanel.theLibraryIsEmptySelectLayers") : tr("assetsPanel.readingTheLibrary")}</Note>
          )}
        </div>
        <MenuButton title={tr("assetsPanel.newRenameImportExportOrDelete")} onOpen={collectionMenu}>
          {tr("assetsPanel.manage")}
        </MenuButton>
      </div>
      {naming && (
        <NameField
          autoFocus
          label={naming === "new" ? tr("assetsPanel.nameOfTheNewCollection") : tr("assetsPanel.collectionName")}
          value={naming === "rename" ? (collection?.name ?? "") : ""}
          onCancel={() => setNaming(null)}
          onCommit={(name) => {
            if (naming === "new") {
              const made = guarded(() => addCollection(name));
              if (made) setCollectionId(made.id);
            } else if (collection && !renameCollection(collection.id, name)) notify("error", tr("assetsPanel.anotherCollectionHasThatName"));
            setNaming(null);
          }}
        />
      )}
      {deleting && collection && (
        <div className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--danger)] p-2" role="alertdialog" aria-label={tr("assetsPanel.deleteCollection2")}>
          <Note danger>
            {tr("assetsPanel.deleteNameAndTheCountAssets", { name: collection.name, count: inCollection.length })}
          </Note>
          <div className="flex justify-end gap-1.5">
            <Button onClick={() => setDeleting(false)}>{tr("assetsPanel.cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => {
                deleteCollection(collection.id);
                setDeleting(false);
                setCollectionId(null);
                setPickedId(null);
              }}
            >
              {tr("assetsPanel.deleteCollection2")}
            </Button>
          </div>
        </div>
      )}
      {pending && (
        <div className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--surface-2)] p-2" role="alertdialog" aria-label={tr("assetsPanel.importCollection2")}>
          <Note>
            {[
              pending.existing ? tr("assetsPanel.theLibraryAlreadyHasName", { name: pending.existing.name }) : tr("assetsPanel.theLibraryAlreadyHasAssetsOf"),
              tr("assetsPanel.updatingItAddedNewUpdatedReplaced", { added: pending.added.length, updated: pending.updated.length, same: pending.unchanged.length }),
              pending.newerHere.length ? tr("assetsPanel.newerAreNewerHereAndKept", { newer: pending.newerHere.length }) : "",
              tr("assetsPanel.designsThatPlacedAReplacedAsset"),
            ]
              .filter(Boolean)
              .join(" ")}
          </Note>
          <div className="flex flex-wrap justify-end gap-1.5">
            <Button onClick={() => setPending(null)}>{tr("assetsPanel.cancel")}</Button>
            <Button onClick={() => finishImport(pending, "copy")}>{tr("assetsPanel.importAsACopy")}</Button>
            <Button variant="primary" onClick={() => finishImport(pending, "merge")}>
              {tr("assetsPanel.updateTheLibrary")}
            </Button>
          </div>
        </div>
      )}

      {/* ---------- adding ---------- */}
      <div className="grid grid-cols-3 gap-1.5">
        <Button disabled={selectedIds.length === 0} title={tr("assetsPanel.addTheSelectedLayersToThis")} onClick={() => onAddSelection(collection?.id ?? null)}>
          {tr("assetsPanel.addSelection")}
        </Button>
        <Button title={tr("assetsPanel.addPicturesOrSvgFilesTo")} onClick={() => filesRef.current?.click()}>
          {tr("assetsPanel.addFiles")}
        </Button>
        <Button
          title={tr("assetsPanel.addAColourSwatchTheSelected")}
          onClick={() => {
            const made = guarded(() => addAsset({ collectionId: collection?.id, color: selectedIds.map((id) => colorOfLayer(design.elements.find((e) => e.id === id))).find(Boolean) ?? "#000000" }));
            if (made) {
              setCollectionId(made.collectionId);
              setPickedId(made.id);
            }
          }}
        >
          {tr("assetsPanel.addColour")}
        </Button>
      </div>
      {onMakePalette && (
        <Button title={tr("assetsPanel.makePaletteTitle")} onClick={onMakePalette}>
          {tr("assetsPanel.makePalette")}
        </Button>
      )}

      {/* ---------- browsing ---------- */}
      {inCollection.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5">
          <Select
            label={tr("assetsPanel.show")}
            value={kind}
            options={[{ label: tr("assetsPanel.everythingCount", { count: inCollection.length }), value: "all" as const }, ...ASSET_KINDS.filter((k) => counts.has(k.kind)).map((k) => ({ label: `${k.plural} (${counts.get(k.kind)})`, value: k.kind }))]}
            onChange={setKind}
          />
          <TextInput label={tr("assetsPanel.search")} value={query} onChange={setQuery} placeholder={tr("assetsPanel.name")} />
        </div>
      )}
      {inCollection.length > 0 && shown.length === 0 && <Note>{tr("assetsPanel.nothingHereMatches")}</Note>}
      <ul className="grid grid-cols-3 gap-1.5" role="listbox" aria-label={tr("assetsPanel.assets")}>
        {shown.map((asset) => {
          const used = uses.get(asset.id) ?? 0;
          return (
            <li key={asset.id} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={picked?.id === asset.id}
                aria-label={`${asset.name}, ${kindLabel(asset.kind)}`}
                title={asset.kind === "swatch" ? tr("assetsPanel.nameDragOntoALayerTo", { name: asset.name }) : tr("assetsPanel.nameDragOntoTheCanvasOr", { name: asset.name })}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "copy";
                  e.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id);
                  e.dataTransfer.setData("text/plain", asset.name);
                }}
                onClick={() => {
                  setPickedId(asset.id);
                  setRemoving(null);
                }}
                onDoubleClick={() => (asset.kind === "swatch" ? onApplySwatch(asset) : onPlace(asset))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setPickedId(asset.id);
                  onContextMenu(e, assetMenu(asset), asset.name);
                }}
                className={`relative flex w-full flex-col items-center gap-1 rounded-[var(--radius)] border p-1.5 text-[10px] text-[var(--text-dim)] transition-colors hover:border-[var(--border-strong)] ${
                  picked?.id === asset.id ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]" : "border-[var(--border)] bg-[var(--surface-2)]"
                }`}
              >
                <span className="flex items-center justify-center overflow-hidden rounded-[4px] bg-[var(--surface-3)]" style={{ width: TILE, height: TILE, maxWidth: "100%" }}>
                  <AssetThumb asset={asset} />
                </span>
                <span className="w-full truncate text-center">{asset.name}</span>
                {used > 0 && (
                  <span className="absolute right-1 top-1 rounded-full bg-[var(--accent)] px-1 text-[9px] font-semibold leading-4 text-white" title={tr("assetsPanel.placedUsedTimesInTheOpen", { used })}>
                    {used}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      {/* ---------- the picked asset ---------- */}
      {picked && (
        <div className="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-2" data-testid="asset-details">
          <NameField label={tr("assetsPanel.assetName")} value={picked.name} onCommit={(name) => void renameAsset(picked.id, name)} />
          {picked.kind === "swatch" ? (
            <>
              <ColorInput
                label={tr("assetsPanel.colour")}
                value={picked.color ?? "#000000"}
                onChange={(color) => {
                  if (/^#[0-9a-f]{6}$/i.test(color)) setSwatchColor(picked.id, color);
                }}
              />
              <Button variant="primary" disabled={selectedIds.length === 0} onClick={() => onApplySwatch(picked)}>
                {tr("assetsPanel.applyToSelectedLayers")}
              </Button>
              <Note>{tr("assetsPanel.orDragTheSwatchOntoA")}</Note>
            </>
          ) : (
            <>
              <Note>
                {[
                  tr("assetsPanel.kindWidthHeightMmCountLayers", { kind: kindLabel(picked.kind), width: Math.round((picked.content?.width ?? 0) * 10) / 10, height: Math.round((picked.content?.height ?? 0) * 10) / 10, count: picked.content?.elements.length ?? 0 }),
                  pickedUses > 0 ? tr("assetsPanel.placedUsedTimesInTheOpen", { used: pickedUses }) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Note>
              <div className="grid grid-cols-2 gap-1.5">
                <Button variant="primary" onClick={() => onPlace(picked)} title={placesLinked(picked) ? tr("assetsPanel.placeItAsASmartObject") : tr("assetsPanel.placeItAsAShapeLayer")}>
                  {tr("assetsPanel.place")}
                </Button>
                <Button onClick={() => onPlace(picked, !placesLinked(picked))}>{placesLinked(picked) ? tr("assetsPanel.placeAsLayers") : tr("assetsPanel.placeLinked")}</Button>
              </div>
              <Button
                disabled={selectedIds.length === 0}
                title={tr("assetsPanel.makeTheSelectedLayersWhatThis")}
                onClick={() => onUpdateFromSelection(picked)}
              >
                {tr("assetsPanel.replaceWithSelectedLayers")}
              </Button>
              {pickedHere.length > 0 && <Button onClick={() => onSelectLayers(pickedHere.map((e) => e.id))}>{tr("assetsPanel.selectWhereItIsPlacedHere")}</Button>}
            </>
          )}
          <div className="flex items-center gap-1.5">
            <MenuButton title={tr("assetsPanel.fileItAsAnotherKindMove")} onOpen={(e) => onContextMenu(e, assetMenu(picked), picked.name)}>
              {tr("assetsPanel.more")}
            </MenuButton>
            <span className="flex-1" />
            <Button variant="danger" onClick={() => setRemoving(picked.id)}>
              {tr("assetsPanel.deleteAsset")}
            </Button>
          </div>
          {removing === picked.id && (
            <div className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--danger)] p-2" role="alertdialog" aria-label={tr("assetsPanel.deleteAsset")}>
              <Note danger>
                {pickedUses > 0 ? tr("assetsPanel.deleteNameItIsPlacedIn", { name: picked.name }) : tr("assetsPanel.deleteNameFromTheLibraryThis", { name: picked.name })}
              </Note>
              <div className="flex justify-end gap-1.5">
                <Button onClick={() => setRemoving(null)}>{tr("assetsPanel.cancel")}</Button>
                <Button
                  variant="danger"
                  onClick={() => {
                    deleteAsset(picked.id);
                    setRemoving(null);
                    setPickedId(null);
                  }}
                >
                  {tr("assetsPanel.delete")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default AssetsPanel;
