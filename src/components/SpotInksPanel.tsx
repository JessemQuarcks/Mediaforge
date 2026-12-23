import { useState } from "react";
import type { LabelDesign, LabelElement, SpotInkKind, SpotPart } from "../types";
import { Button, ColorInput, NumberInput, Select, Slider, TextInput, Toggle } from "./controls";
import { Icon } from "./icons";
import {
  SPOT_KINDS,
  addInk,
  assignSpot,
  clashingNames,
  defaultOverprint,
  inkKey,
  inkUses,
  inksOf,
  kindLabel,
  moveInk,
  newInk,
  overprints,
  partLabel,
  partsFor,
  removeInk,
  spotFor,
  updateInk,
} from "../lib/spots/inks";
import { duotoneUsesInk } from "../lib/duotone/model";
import { tr } from "../i18n";

type Update = (updater: (design: LabelDesign) => LabelDesign, key: string, label: string) => void;

const Swatch = ({ color, kind }: { color: string; kind: SpotInkKind }) => (
  <span
    aria-hidden="true"
    className="inline-block h-4 w-4 shrink-0 rounded-[3px] border border-[var(--border-strong)]"
    style={{
      backgroundColor: color,
      // A metallic sheen, a varnish's gloss: told apart from a flat colour at a glance.
      backgroundImage:
        kind === "metallic"
          ? "linear-gradient(135deg, rgba(255,255,255,.55), rgba(255,255,255,0) 45%, rgba(0,0,0,.2))"
          : kind === "varnish"
            ? "repeating-linear-gradient(45deg, rgba(0,0,0,.12) 0 2px, transparent 2px 5px)"
            : undefined,
    }}
  />
);

const Note = ({ children }: { children: React.ReactNode }) => <p className="text-[11px] leading-snug text-[var(--text-faint)]">{children}</p>;

/**
 * Window ▸ Spot inks: the design's named inks — a Pantone-style colour, a
 * metallic, a white or a varnish, each a plate of its own — in print order.
 * Open an ink to rename it, change how it shows and whether it overprints,
 * see every layer printed in it (click one to select it), and put the
 * selected layers in it.
 */
const SpotInksPanel = ({
  design,
  selectedIds,
  onUpdate,
  onSelectLayers,
  onPreview,
}: {
  design: LabelDesign;
  /** The selected layers, groups expanded to their members. */
  selectedIds: string[];
  onUpdate: Update;
  onSelectLayers: (ids: string[]) => void;
  /** View ▸ Separations preview. */
  onPreview: () => void;
}) => {
  const inks = inksOf(design);
  const [openId, setOpenId] = useState<string | null>(null);
  const [part, setPart] = useState<SpotPart>("layer");
  const [tint, setTint] = useState(100);
  const clash = clashingNames(design);
  const selected = design.elements.filter((el) => selectedIds.includes(el.id));
  // Only the selected layers that have the part: a text layer has no fill of its own to put in an ink.
  const fitting = selected.filter((el) => partsFor(el).includes(part));

  const add = (kind: SpotInkKind) => {
    const ink = newInk(design, kind);
    onUpdate((d) => addInk(d, ink), `spot-ink-add:${ink.id}`, tr("spotInksPanel.addSpotInk"));
    setOpenId(ink.id);
  };

  return (
    <div className="flex flex-col gap-2.5">
      {inks.length === 0 && (
        <Note>{tr("spotInksPanel.noSpotInksYetAddA")}</Note>
      )}
      <ul className="flex flex-col gap-1" aria-label={tr("spotInksPanel.spotInks")}>
        {inks.map((ink, index) => {
          const uses = inkUses(design, ink.id);
          const open = openId === ink.id;
          const over = overprints(ink);
          return (
            <li key={ink.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)]">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenId(open ? null : ink.id)}
                className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs text-[var(--text)] hover:bg-[var(--surface-3)]"
              >
                <Swatch color={ink.color} kind={ink.kind} />
                <span className="min-w-0 flex-1 truncate font-medium">{ink.name}</span>
                {clash.has(inkKey(ink)) && (
                  <span className="text-[var(--danger)]" title={tr("spotInksPanel.anotherInkOrAProcessPlate")}>
                    ⚠
                  </span>
                )}
                <span className="shrink-0 text-[10px] text-[var(--text-faint)]">
                  {tr("spotInksPanel.kindOverprintKnockout", { kind: kindLabel(ink.kind), over })}
                </span>
                <span className="shrink-0 rounded-full bg-[var(--surface-3)] px-1.5 text-[10px] tabular-nums text-[var(--text-dim)]" title={tr("spotInksPanel.countLayerPartsPrintInThis", { count: uses.length })}>
                  {uses.length}
                </span>
              </button>
              {open && (
                <div className="flex flex-col gap-2 border-t border-[var(--border)] p-2">
                  <TextInput
                    label={tr("spotInksPanel.inkName")}
                    value={ink.name}
                    hint={tr("spotInksPanel.asThePrintShopKnowsIt")}
                    onChange={(name) => onUpdate((d) => updateInk(d, ink.id, { name }), `spot-ink-name:${ink.id}`, tr("spotInksPanel.renameSpotInk"))}
                  />
                  {clash.has(inkKey(ink)) && <p className="text-[11px] text-[var(--danger)]">{tr("spotInksPanel.anotherInkOrAProcessPlate")}</p>}
                  <ColorInput
                    label={tr("spotInksPanel.screenColour")}
                    value={ink.color}
                    onChange={(color) => {
                      if (/^#[0-9a-f]{6}$/i.test(color)) onUpdate((d) => updateInk(d, ink.id, { color: color.toLowerCase() }), `spot-ink-color:${ink.id}`, tr("spotInksPanel.spotInkColour"));
                    }}
                  />
                  <Select
                    label={tr("spotInksPanel.inkType")}
                    value={ink.kind}
                    options={SPOT_KINDS.map((k) => ({ label: k.label, value: k.kind }))}
                    onChange={(kind) => onUpdate((d) => updateInk(d, ink.id, { kind }), `spot-ink-kind:${ink.id}`, tr("spotInksPanel.spotInkType"))}
                  />
                  <Toggle
                    label={tr("spotInksPanel.overprint")}
                    checked={over}
                    onChange={(overprint) => onUpdate((d) => updateInk(d, ink.id, { overprint }), `spot-ink-overprint:${ink.id}`, tr("spotInksPanel.spotInkOverprint"))}
                  />
                  <Note>
                    {over
                      ? tr("spotInksPanel.printsOverTheInksBeneathIt")
                      : tr("spotInksPanel.knocksOutTheInksBeneathIt")}
                    {over !== defaultOverprint(ink.kind) && tr("spotInksPanel.notTheUsualForThisType")}
                  </Note>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("spotInksPanel.printedInThisInk")}</span>
                    {duotoneUsesInk(design, ink.id) && <Note>{tr("spotInksPanel.theDesignsDuotonePrintsInThis")}</Note>}
                    {uses.length === 0 ? (
                      duotoneUsesInk(design, ink.id) ? null : <Note>{tr("spotInksPanel.noLayerUsesThisInkYet")}</Note>
                    ) : (
                      <ul className="flex flex-col" aria-label={tr("spotInksPanel.layersPrintedInName", { name: ink.name })}>
                        {uses.map((use) => (
                          <li key={`${use.element.id}:${use.part}`}>
                            <button
                              type="button"
                              onClick={() => onSelectLayers([use.element.id])}
                              className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] text-[var(--text)] hover:bg-[var(--surface-3)]"
                              title={tr("spotInksPanel.selectThisLayer")}
                            >
                              <span className={`min-w-0 flex-1 truncate ${use.element.visible ? "" : "text-[var(--text-faint)] line-through"}`}>{use.element.name}</span>
                              <span className="shrink-0 text-[var(--text-faint)]">{partLabel(use.part)}</span>
                              <span className="w-9 shrink-0 text-right tabular-nums text-[var(--text-dim)]">{use.tint} %</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {uses.length > 1 && <Button onClick={() => onSelectLayers([...new Set(uses.map((u) => u.element.id))])}>{tr("spotInksPanel.selectAllCount", { count: uses.length })}</Button>}
                  </div>

                  <div className="flex flex-col gap-1.5 rounded-[var(--radius)] bg-[var(--surface-1,transparent)]">
                    <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("spotInksPanel.selectedLayers")}</span>
                    <div className="grid grid-cols-2 gap-2">
                      <Select
                        label={tr("spotInksPanel.part")}
                        value={part}
                        options={(["layer", "fill", "stroke"] as SpotPart[]).map((p) => ({ label: partLabel(p), value: p }))}
                        onChange={setPart}
                      />
                      <NumberInput label={tr("spotInksPanel.tint")} suffix="%" value={tint} min={1} max={100} step={1} integer onChange={setTint} />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Button
                        disabled={!fitting.length}
                        onClick={() => onUpdate((d) => assignSpot(d, fitting.map((el) => el.id), part, ink.id, tint), `spot-assign:${Date.now()}`, tr("spotInksPanel.assignSpotInk"))}
                      >
                        {tr("spotInksPanel.assign")}
                      </Button>
                      <Button
                        disabled={!fitting.some((el) => spotFor(el, part)?.inkId === ink.id)}
                        onClick={() =>
                          onUpdate(
                            (d) => assignSpot(d, fitting.filter((el) => spotFor(el, part)?.inkId === ink.id).map((el) => el.id), part, null),
                            `spot-unassign:${Date.now()}`,
                            tr("spotInksPanel.removeSpotInk")
                          )
                        }
                      >
                        {tr("spotInksPanel.remove")}
                      </Button>
                    </div>
                    {selected.length === 0 ? (
                      <Note>{tr("spotInksPanel.selectLayersOnTheCanvasTo")}</Note>
                    ) : fitting.length < selected.length ? (
                      <Note>{tr("spotInksPanel.onlyShapesHaveAFillAnd", { count: selected.length - fitting.length })}</Note>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button disabled={index === 0} title={tr("spotInksPanel.printThisInkEarlier")} onClick={() => onUpdate((d) => moveInk(d, ink.id, -1), `spot-ink-move:${Date.now()}`, tr("spotInksPanel.reorderSpotInks"))}>
                      <Icon name="up" />
                    </Button>
                    <Button
                      disabled={index === inks.length - 1}
                      title={tr("spotInksPanel.printThisInkLater")}
                      onClick={() => onUpdate((d) => moveInk(d, ink.id, 1), `spot-ink-move:${Date.now()}`, tr("spotInksPanel.reorderSpotInks"))}
                    >
                      <Icon name="down" />
                    </Button>
                    <span className="flex-1" />
                    <Button
                      variant="danger"
                      onClick={() => {
                        onUpdate((d) => removeInk(d, ink.id), `spot-ink-delete:${ink.id}`, tr("spotInksPanel.deleteSpotInk"));
                        setOpenId(null);
                      }}
                    >
                      {tr("spotInksPanel.deleteInk")}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="grid grid-cols-2 gap-1.5">
        {SPOT_KINDS.map((k) => (
          <Button key={k.kind} onClick={() => add(k.kind)}>
            <Icon name="plus" /> {k.label}
          </Button>
        ))}
      </div>
      <Button onClick={onPreview}>{tr("spotInksPanel.separationsPreview")}</Button>
    </div>
  );
};

export default SpotInksPanel;

/**
 * Properties ▸ Spot ink: which ink the selected layer prints in — as a whole,
 * or, for a shape, its fill and its stroke each — and at what tint.
 */
export const SpotLayerFields = ({
  design,
  element,
  onUpdate,
  onShowInks,
}: {
  design: LabelDesign;
  element: LabelElement;
  onUpdate: Update;
  /** Window ▸ Spot inks, to add or edit inks. */
  onShowInks: () => void;
}) => {
  const inks = inksOf(design);
  const whole = spotFor(element, "layer");
  // A layer in an ink whole has no parts in others.
  const parts = whole ? (["layer"] as SpotPart[]) : partsFor(element);
  const picture = element.type === "image" || element.type === "raster" || element.type === "smart";
  if (!inks.length) {
    return (
      <div className="flex flex-col gap-2">
        <Note>{tr("spotInksPanel.thisDesignHasNoSpotInks")}</Note>
        <Button onClick={onShowInks}>{tr("spotInksPanel.addASpotInk")}</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2.5">
      {parts.map((part) => {
        const current = spotFor(element, part);
        return (
          <div key={part} className="flex flex-col gap-1.5">
            <Select
              label={partLabel(part)}
              value={current?.inkId ?? ""}
              options={[{ label: tr("spotInksPanel.processColourCmyk"), value: "" }, ...inks.map((ink) => ({ label: `${ink.name} (${kindLabel(ink.kind)})`, value: ink.id }))]}
              onChange={(inkId) =>
                onUpdate((d) => assignSpot(d, [element.id], part, inkId || null, current?.tint ?? 100), `spot-assign:${element.id}:${part}`, inkId ? tr("spotInksPanel.assignSpotInk") : tr("spotInksPanel.removeSpotInk"))
              }
            />
            {current && (
              <Slider
                label={tr("spotInksPanel.tint")}
                suffix="%"
                value={current.tint ?? 100}
                min={1}
                max={100}
                resetTo={100}
                onChange={(t) => onUpdate((d) => assignSpot(d, [element.id], part, current.inkId, t), `spot-tint:${element.id}:${part}`, tr("spotInksPanel.spotInkTint"))}
              />
            )}
          </div>
        );
      })}
      {whole && picture && <Note>{tr("spotInksPanel.aPictureInASpotInk")}</Note>}
      {whole && element.type === "shape" && <Note>{tr("spotInksPanel.theWholeLayerIsInOne")}</Note>}
      <Button onClick={onShowInks}>{tr("spotInksPanel.spotInksPanel")}</Button>
    </div>
  );
};
