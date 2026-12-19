import { useState } from "react";
import type { LabelDesign } from "../types";
import { Modal } from "./Dialogs";
import { Button, NumberInput, SegmentedControl, TextInput, Toggle } from "./controls";
import { Icon } from "./icons";
import Label from "./Label";
import type { NewArtboard } from "../lib/artboards";
import { MAX_ARTBOARDS, MAX_ARTBOARD_NAME, MAX_COPIES, artboardCopies, artboardIncluded, artboardName, nextArtboardName } from "../lib/artboards";
import { MAX_SIZE_MM, MIN_SIZE_MM } from "../lib/storage";
import { PX_PER_MM } from "../lib/units";
import { tr } from "../i18n";

const round = (n: number) => Math.round(n * 100) / 100;
const THUMB = { width: 34, height: 24 };

/** A small live picture of an artboard: the same Label that prints, shrunk. */
const Thumb = ({ design, number }: { design: LabelDesign; number: number }) => {
  const scale = Math.min(THUMB.width / (design.width * PX_PER_MM), THUMB.height / (design.height * PX_PER_MM));
  return (
    <span aria-hidden="true" className="pointer-events-none flex shrink-0 items-center justify-center overflow-hidden" style={THUMB}>
      <span className="block shadow-[0_0_0_1px_var(--border-strong)]">
        <Label design={design} number={number} scale={scale} hidePlaceholders />
      </span>
    </span>
  );
};

/**
 * The document's artboards, under the tabs: each a canvas of its own. Click
 * one to work on it; double-click its name to rename it; its ⋯ button (or a
 * right-click) has the rest — size, duplicate, order, delete.
 */
export const ArtboardBar = ({
  artboards,
  activeId,
  number,
  onSelect,
  onAdd,
  onRename,
  onMenu,
}: {
  artboards: LabelDesign[];
  activeId: string;
  /** The serial number the canvas previews. */
  number: number;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  /** Open an artboard's menu at a point of the window. */
  onMenu: (id: string, x: number, y: number) => void;
}) => {
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <div
      role="toolbar"
      aria-label={tr("artboards.artboards")}
      data-artboard-bar=""
      className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border)] bg-[var(--surface)] px-2"
    >
      <span className="mr-1 shrink-0 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">{tr("artboards.artboards")}</span>
      {artboards.map((artboard) => {
        const active = artboard.id === activeId;
        const name = artboardName(artboard);
        const size = tr("artboards.widthHeightMm", { width: round(artboard.width), height: round(artboard.height) });
        return (
          <div
            key={artboard.id}
            className={`flex h-8 shrink-0 items-center rounded-[6px] border pr-0.5 text-[11px] transition-colors ${
              active ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]" : "border-transparent text-[var(--text-dim)] hover:bg-[var(--surface-2)]"
            }`}
            onContextMenu={(e) => {
              e.preventDefault();
              onMenu(artboard.id, e.clientX, e.clientY);
            }}
          >
            {renaming === artboard.id ? (
              <div className="flex items-center gap-1.5 pl-1.5">
                <Thumb design={artboard} number={number} />
                <input
                  autoFocus
                  type="text"
                  aria-label={tr("artboards.artboardName")}
                  defaultValue={name}
                  maxLength={MAX_ARTBOARD_NAME}
                  className="h-6 w-28 rounded-[4px] border border-[var(--accent)] bg-[var(--surface)] px-1.5 text-[11px] text-[var(--text)] outline-none"
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => {
                    onRename(artboard.id, e.target.value);
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                />
              </div>
            ) : (
              <button
                type="button"
                aria-pressed={active}
                aria-label={tr("artboards.artboardNameSize", { name, size })}
                title={tr("artboards.nameSizeDoubleClickToRename", { name, size })}
                onClick={() => onSelect(artboard.id)}
                onDoubleClick={() => setRenaming(artboard.id)}
                className="flex h-full items-center gap-1.5 rounded-[5px] pl-1.5 pr-1.5"
              >
                <Thumb design={artboard} number={number} />
                <span className="max-w-[9rem] truncate font-medium">{name}</span>
                <span className="text-[10px] text-[var(--text-faint)]">{size}</span>
                {!artboardIncluded(artboard) && <span className="text-[10px] text-[var(--text-faint)]">· {tr("artboards.notExported")}</span>}
              </button>
            )}
            <button
              type="button"
              aria-label={tr("artboards.optionsForName", { name })}
              aria-haspopup="menu"
              title={tr("artboards.optionsForName", { name })}
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                onMenu(artboard.id, box.left, box.bottom + 2);
              }}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
            >
              ⋯
            </button>
          </div>
        );
      })}
      <button
        type="button"
        aria-label={tr("artboards.newArtboard")}
        title={artboards.length >= MAX_ARTBOARDS ? tr("artboards.aDocumentHoldsAtMostMax", { max: MAX_ARTBOARDS }) : tr("artboards.newArtboard")}
        disabled={artboards.length >= MAX_ARTBOARDS}
        onClick={onAdd}
        className="ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--text-faint)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text)] disabled:opacity-35"
      >
        <Icon name="plus" size={13} />
      </button>
    </div>
  );
};

/* ------------------------------------------------------------------ new artboard / artboard options */

export interface ArtboardOptions {
  name: string;
  width: number;
  height: number;
  documentName: string;
}

/**
 * A new artboard for the document, or the options of the one open: its
 * name and its size (and the document's name). A new one starts empty or as
 * a copy of the open artboard — at another size its layers can be scaled to
 * fit, which is how one label is kept in several sizes.
 */
export const ArtboardDialog = ({
  mode,
  source,
  artboards,
  onCreate,
  onSave,
  onClose,
}: {
  mode: "new" | "options";
  /** The open artboard: what a new one is made from, or the one whose options these are. */
  source: LabelDesign;
  artboards: LabelDesign[];
  onCreate: (spec: NewArtboard) => void;
  onSave: (options: ArtboardOptions) => void;
  onClose: () => void;
}) => {
  const isNew = mode === "new";
  const [name, setName] = useState(() => (isNew ? nextArtboardName(artboards) : artboardName(source)));
  const [documentName, setDocumentName] = useState(source.name);
  const [width, setWidth] = useState(round(source.width));
  const [height, setHeight] = useState(round(source.height));
  const [from, setFrom] = useState<"blank" | "copy">("blank");
  const [scale, setScale] = useState(true);
  const resized = Math.abs(width - source.width) > 0.005 || Math.abs(height - source.height) > 0.005;
  const sourceName = artboardName(source);
  const taken = artboards.some((a) => (isNew || a.id !== source.id) && artboardName(a).toLowerCase() === name.trim().toLowerCase());
  const valid = name.trim() !== "" && (isNew || documentName.trim() !== "");

  const submit = () => {
    if (!valid) return;
    if (isNew) onCreate({ name: name.trim(), width, height, from, scale: from === "copy" && resized && scale });
    else onSave({ name: name.trim(), width, height, documentName: documentName.trim() });
  };

  return (
    <Modal title={isNew ? tr("artboards.newArtboard") : tr("artboards.artboardOptions")} onClose={onClose} width="26rem">
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {!isNew && <TextInput label={tr("artboards.documentName")} value={documentName} onChange={setDocumentName} hint={tr("artboards.sharedByEveryArtboardOfThe")} />}
        {/* A design with no artboards yet has only the document's name. */}
        {(isNew || source.artboard) && (
          <TextInput
            label={tr("artboards.artboardName")}
            value={name}
            onChange={(next) => setName(next.slice(0, MAX_ARTBOARD_NAME))}
            hint={taken ? tr("artboards.anotherArtboardHasThatName") : undefined}
          />
        )}
        <div className="grid grid-cols-2 gap-3">
          <NumberInput label={tr("common.width")} suffix="mm" value={width} min={MIN_SIZE_MM} max={MAX_SIZE_MM} step={1} allowMin noScrub onChange={setWidth} />
          <NumberInput label={tr("common.height")} suffix="mm" value={height} min={MIN_SIZE_MM} max={MAX_SIZE_MM} step={1} allowMin noScrub onChange={setHeight} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button
            onClick={() => {
              setWidth(height);
              setHeight(width);
            }}
          >
            {tr("artboards.swapWidthAndHeight")}
          </Button>
          {resized && (
            <Button
              onClick={() => {
                setWidth(round(source.width));
                setHeight(round(source.height));
              }}
            >
              {isNew ? tr("artboards.sameSizeAsName", { name: sourceName }) : tr("common.reset")}
            </Button>
          )}
        </div>
        {isNew ? (
          <>
            <SegmentedControl
              label={tr("artboards.startFrom")}
              value={from}
              options={[
                { label: tr("artboards.blank"), value: "blank" },
                { label: tr("artboards.aCopyOfName", { name: sourceName }), value: "copy" },
              ]}
              onChange={setFrom}
            />
            {from === "copy" && resized && <Toggle label={tr("artboards.scaleTheLayersToTheNew")} checked={scale} onChange={setScale} />}
            <p className="text-[11px] leading-snug text-[var(--text-faint)]">
              {from === "blank"
                ? tr("artboards.anEmptyCanvasItSharesThe")
                : resized && scale
                  ? tr("artboards.everyLayerIsCopiedAndScaled")
                  : tr("artboards.everyLayerIsCopiedWhereIt")}
            </p>
          </>
        ) : (
          <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("artboards.theLayersStayWhereTheyAre")}</p>
        )}
        <div className="mt-1 flex justify-end gap-2">
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button variant="primary" type="submit" disabled={!valid}>
            {isNew ? tr("artboards.createArtboard") : tr("common.ok")}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

/* ------------------------------------------------------------------ which artboards, how many of each */

/**
 * The document's artboards with a tick and a count each: which of them a
 * print run takes, and how many labels of each. (The Export dialog keeps
 * the same two settings.)
 */
export const ArtboardRunList = ({
  artboards,
  perRow,
  onChange,
}: {
  artboards: LabelDesign[];
  /** An artboard filled from a CSV: it prints a label per row, whatever its count. */
  perRow: (artboard: LabelDesign) => boolean;
  onChange: (id: string, output: { include?: boolean; copies?: number }) => void;
}) => (
  <ul aria-label={tr("artboards.artboardsToPrint")} className="flex flex-col gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-1.5">
    {artboards.map((artboard) => {
      const name = artboardName(artboard);
      const include = artboardIncluded(artboard);
      return (
        <li key={artboard.id} className="flex items-center gap-2 text-[11px] text-[var(--text)]">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
            aria-label={tr("artboards.printName", { name })}
            checked={include}
            onChange={(e) => onChange(artboard.id, { include: e.target.checked })}
          />
          <div className="min-w-0 flex-1 truncate font-medium">{name}</div>
          {perRow(artboard) ? (
            <span className="shrink-0 text-[var(--text-faint)]">{tr("artboards.onePerRow")}</span>
          ) : (
            <input
              type="number"
              min={1}
              max={MAX_COPIES}
              step={1}
              className="ui-field w-16 shrink-0 rounded-[5px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-right text-[11px] tabular-nums text-[var(--text)] disabled:opacity-40"
              aria-label={tr("artboards.printsOfName", { name })}
              disabled={!include}
              value={artboardCopies(artboard)}
              onChange={(e) => {
                const copies = Math.round(Number(e.target.value));
                if (Number.isFinite(copies) && copies >= 1) onChange(artboard.id, { copies: Math.min(copies, MAX_COPIES) });
              }}
            />
          )}
        </li>
      );
    })}
  </ul>
);
