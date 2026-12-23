import { useEffect, useMemo, useRef } from "react";
import SmartObjectPanel from "./SmartObjectPanel";
import type { SmartPanelActions } from "./SmartObjectPanel";
import type { ReactNode } from "react";
import type {
  Border,
  LabelDesign,
  LabelElement,
  LayerGroup,
  ShapeKind,
  Typography,
  Unit,
} from "../types";
import {
  Button,
  ColorInput,
  Disclosure,
  NumberInput,
  SegmentedControl,
  Select,
  Slider,
  TextArea,
  TextInput,
  Toggle,
  ToolButton,
} from "./controls";
import { Icon } from "./icons";
import type { CategoryId } from "../lib/properties";
import { categoriesFor, kindOf } from "../lib/properties";
import AlignControls from "./AlignControls";
import type { AlignControlsProps } from "./AlignControls";
import { FONT_OPTIONS } from "../lib/fonts";
import { fromMm, round, stepFor, toMm } from "../lib/units";
import { isFamilyAvailable, splitStack } from "../lib/fontAvailability";
import { MM_PER_PT, isPathText, isPointText, pathTextFit } from "../lib/textLayout";
import { caretFor, insertAtCaret, restoreCaret, trackCaret } from "../lib/glyphs/caret";
import { patchTypography as mergeTypography } from "../lib/typography";
import { CharacterFields, ParagraphFields, PathTypeFields, WarpTextFields } from "./TypeFields";
import { changeWarp } from "../lib/warpText";
import { MAX_SIZE_MM } from "../lib/storage";
import { linkedSize } from "../lib/geometry";
import { isCropped } from "../lib/imageEdit";
import BarcodeFields from "./BarcodeFields";
import { SpotLayerFields } from "./SpotInksPanel";
import { supportsEffects } from "../lib/effects";
import { DEFAULT_INNER_RADIUS, DEFAULT_SIDES, SHAPE_ICONS, SHAPES } from "../lib/shapes";
import EffectsEditor from "./EffectsEditor";
import { AdjustmentEditor } from "./lazy";
import BlendingEditor from "./BlendingEditor";
import type { LayerStylePage } from "./LayerStyleDialog";
import { isAdjustmentLayer } from "../lib/adjustments";
import type { Histogram } from "../lib/histogram";
import type { EffectsEditorProps } from "./EffectsEditor";
import { hasDistort, hasWarp } from "../lib/transform";
import { tr, trRich } from "../i18n";
import { FrameFields, ItemFields } from "./AutoLayoutFields";
import type { AutoLayoutActions } from "./AutoLayoutFields";
import { isFrame } from "../lib/autoLayout/model";

/* -------------------------------------------------------------------------
 * Shared field groups
 * ---------------------------------------------------------------------- */

/** A size input that displays in the design's unit but stores millimetres. */
export const SizeInput = ({
  label,
  mmValue,
  unit,
  onChange,
  allowMin = false,
  min = 0,
  hint,
}: {
  label: string;
  mmValue: number;
  unit: Unit;
  onChange: (mm: number) => void;
  /** true for offsets (0 and negatives allowed), false for sizes. */
  allowMin?: boolean;
  min?: number;
  hint?: string;
}) => (
  <NumberInput
    label={label}
    suffix={unit}
    value={round(fromMm(mmValue, unit), 3)}
    min={allowMin ? min : fromMm(0, unit)}
    max={fromMm(MAX_SIZE_MM, unit)}
    step={stepFor(unit)}
    allowMin={allowMin}
    hint={hint}
    onChange={(value) => onChange(round(toMm(value, unit), 4))}
  />
);

const BORDER_STYLE_OPTIONS = [
  { get label() { return tr("common.none"); }, value: "none" },
  { get label() { return tr("common.solid"); }, value: "solid" },
  { get label() { return tr("common.dashed"); }, value: "dashed" },
  { get label() { return tr("common.dotted"); }, value: "dotted" },
  { get label() { return tr("common.double"); }, value: "double" },
  { get label() { return tr("properties.groove"); }, value: "groove" },
  { get label() { return tr("properties.ridge"); }, value: "ridge" },
] as const;

const BorderEditor = ({
  border,
  unit,
  onChange,
}: {
  border: Border;
  unit: Unit;
  onChange: (patch: Partial<Border>) => void;
}) => (
  <>
    <Select
      label={tr("properties.borderStyle")}
      value={border.style}
      options={BORDER_STYLE_OPTIONS.map((o) => ({ ...o }))}
      onChange={(style) => onChange({ style })}
    />
    {border.style !== "none" && (
      <>
        <div className="grid grid-cols-2 gap-2">
          <SizeInput
            label={tr("properties.thickness")}
            mmValue={border.width}
            unit={unit}
            allowMin
            onChange={(width) => onChange({ width })}
          />
          <SizeInput
            label={tr("common.radius")}
            mmValue={border.radius}
            unit={unit}
            allowMin
            onChange={(radius) => onChange({ radius })}
          />
        </div>
        <ColorInput
          label={tr("properties.borderColour")}
          value={border.color}
          onChange={(color) => onChange({ color })}
        />
      </>
    )}
  </>
);

/* -------------------------------------------------------------------------
 * Panel
 * ---------------------------------------------------------------------- */

export interface PropertiesProps {
  design: LabelDesign;
  /** The primary selection, or null. */
  selected: LabelElement | null;
  selectedCount: number;
  category: CategoryId;
  onCategoryChange: (category: CategoryId) => void;
  onDesignChange: (patch: Partial<LabelDesign>) => void;
  onElementChange: (id: string, patch: Partial<LabelElement>) => void;
  onDeleteElement: (id: string) => void;
  onDuplicateElement: (id: string) => void;
  onReorderElement: (id: string, direction: -1 | 1) => void;
  onArrange: (to: "front" | "back") => void;
  /** Spot ink ▸ a change to the design's inks or the layer's assignment, as one undo step. Optional: unset hides the category's controls. */
  onSpotUpdate?: (updater: (design: LabelDesign) => LabelDesign, key: string, label: string) => void;
  /** Window ▸ Spot inks. */
  onShowSpotInks?: () => void;
  align: Omit<AlignControlsProps, "layout" | "count">;
  onReplaceImage: (id: string) => void;
  onStartCrop: (id: string) => void;
  onClearCrop: (id: string) => void;
  /** Bumped to focus the text content field, e.g. after placing new text. */
  focusContentNonce?: number;
  /** Take a type-on-path layer off its path. */
  onReleaseTextPath?: (id: string) => void;
  /**
   * Spell check, when it is on for this design: the browser's own is
   * switched off in the text field (so it doesn't flag the custom
   * dictionary's words), and the layer's wrong words are counted under it.
   */
  spelling?: { language: string; count: (id: string) => number; onReview: (id: string) => void };
  /** The selected group, when the primary selection is a group. */
  selectedGroup: LayerGroup | null;
  groupMemberCount: number;
  onGroupChange: (id: string, patch: Partial<LayerGroup>) => void;
  onUngroup: (id: string) => void;
  onDeleteGroup: (id: string) => void;
  onDuplicateGroup: (id: string) => void;
  /** Auto layout: frames, and the layers inside them. */
  autoLayout?: AutoLayoutActions;
  /** Effect stack actions for the selected layer. */
  effects: Omit<EffectsEditorProps, "layerName" | "effects">;
  /** Histogram of the visible layers beneath a layer (for Auto corrections). */
  onSampleBelow?: (id: string) => Promise<Histogram | null>;
  /** Open the Layer Style dialog for a layer. */
  onBlendingOptions?: (id: string, page?: LayerStylePage) => void;
  /** Smart object commands, for the Smart Object category. */
  smart?: SmartPanelActions;
  /** The serial number the canvas is previewing: what a barcode tied to it says there. */
  previewNumber?: number;
}

/** A fill colour with an explicit "No fill" choice (transparent, stroke stays). */
export const FillInput = ({ value, onChange }: { value: string; onChange: (fill: string) => void }) => {
  const none = value === "none";
  return (
    <div className="flex flex-col gap-2">
      <Toggle
        label={tr("properties.noFillTransparent")}
        checked={none}
        onChange={(on) => onChange(on ? "none" : "#e5e7eb")}
      />
      {!none && <ColorInput label={tr("properties.fillColour")} value={value} onChange={onChange} />}
      {none && (
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {tr("properties.theShapeIsSeeThroughIts")}
        </p>
      )}
    </div>
  );
};

/** Whether type on a path is longer than the path has room for (a hair's leeway for rounding). */
const pathOverflows = (el: LabelElement): boolean => {
  if (!isPathText(el)) return false;
  const fit = pathTextFit(el);
  return !!fit && fit.needs > fit.room + 0.3;
};

const Group = ({ title, children }: { title?: string; children: ReactNode }) => (
  <div className="flex flex-col gap-3">
    {title && (
      <h4 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]">
        {title}
      </h4>
    )}
    {children}
  </div>
);

const Properties = ({
  design,
  selected,
  selectedCount,
  category,
  onCategoryChange,
  onDesignChange,
  onElementChange,
  onDeleteElement,
  onDuplicateElement,
  onReorderElement,
  onArrange,
  align,
  onReplaceImage,
  onStartCrop,
  onClearCrop,
  focusContentNonce,
  onReleaseTextPath,
  spelling,
  selectedGroup,
  groupMemberCount,
  onGroupChange,
  onUngroup,
  onDeleteGroup,
  onDuplicateGroup,
  autoLayout,
  effects: fx,
  onSampleBelow,
  onBlendingOptions,
  smart,
  previewNumber = 1,
  onSpotUpdate,
  onShowSpotInks,
}: PropertiesProps) => {
  const unit = design.unit;
  const kind = kindOf(selectedCount, selected, !!selectedGroup);
  const categories = categoriesFor(kind);
  const contentRef = useRef<HTMLDivElement>(null);

  // Focus the content box when asked — placing a text layer drops the
  // cursor straight into it, so typing is the next thing that happens.
  useEffect(() => {
    if (!focusContentNonce) return;
    const box = contentRef.current?.querySelector("textarea");
    if (box) {
      box.focus();
      box.select();
    }
  }, [focusContentNonce, category]);

  // Uploaded families are offered above the built-in stacks, so a font that
  // travels with the design is the easiest one to pick.
  const custom = design.fonts ?? [];
  const fontOptions = [
    ...custom.map((font) => ({
      label: tr("properties.familyUploaded", { family: font.family }),
      value: `"${font.family}", sans-serif`,
    })),
    ...FONT_OPTIONS,
  ];

  // The selected element's own first-choice family, if this machine lacks it.
  // Measured (it draws text) only when the family or the uploads change, not
  // on every render — the panel re-renders for each frame of a drag.
  const selectedStack =
    selected && (selected.type === "text" || selected.type === "number") ? selected.typography.fontFamily : null;
  const uploadedKey = custom.map((f) => f.family.trim().toLowerCase()).join("\u0000");
  const missingFamily = useMemo(() => {
    if (selectedStack === null) return null;
    const [requested] = splitStack(selectedStack);
    if (!requested) return null;
    const isUploaded = uploadedKey.split("\u0000").includes(requested.toLowerCase());
    if (isUploaded || isFamilyAvailable(requested)) return null;
    return requested;
  }, [selectedStack, uploadedKey]);

  const patchTypography = (patch: Partial<Typography>) => {
    if (!selected || (selected.type !== "text" && selected.type !== "number")) return;
    onElementChange(selected.id, {
      typography: mergeTypography(selected.typography, patch),
    } as Partial<LabelElement>);
  };

  const body = (): ReactNode => {
    if (kind === "document") {
      switch (category) {
        case "document":
          return (
            <Group>
              <TextInput
                label={tr("properties.designName")}
                value={design.name}
                onChange={(name) => onDesignChange({ name })}
              />
              <div className="grid grid-cols-2 gap-2">
                <SizeInput
                  label={tr("common.width")}
                  mmValue={design.width}
                  unit={unit}
                  onChange={(width) => onDesignChange({ width })}
                />
                <SizeInput
                  label={tr("common.height")}
                  mmValue={design.height}
                  unit={unit}
                  onChange={(height) => onDesignChange({ height })}
                />
              </div>
              <SegmentedControl
                label={tr("properties.unit")}
                value={unit}
                options={[
                  { label: tr("common.millimetres"), value: "mm" as const },
                  { label: tr("common.centimetres"), value: "cm" as const },
                ]}
                onChange={(next) => onDesignChange({ unit: next })}
              />
            </Group>
          );
        case "background":
          return (
            <ColorInput
              label={tr("common.background")}
              value={design.background}
              onChange={(background) => onDesignChange({ background })}
            />
          );
        case "docBorder":
          return (
            <BorderEditor
              border={design.border}
              unit={unit}
              onChange={(patch) => onDesignChange({ border: { ...design.border, ...patch } })}
            />
          );
        default:
          return null;
      }
    }

    if (kind === "group" && selectedGroup && category === "group") {
      return (
        <Group>
          <TextInput
            label={tr("properties.groupName")}
            value={selectedGroup.name}
            onChange={(name) => onGroupChange(selectedGroup.id, { name })}
          />
          <Toggle
            label={tr("properties.visible")}
            checked={selectedGroup.visible}
            onChange={(visible) => onGroupChange(selectedGroup.id, { visible })}
          />
          <p className="text-[11px] leading-snug text-[var(--text-dim)]">
            {tr("properties.groupmembercountLayerInsideMovingAligning", { groupMemberCount })}
          </p>
          {autoLayout && (isFrame(selectedGroup) ? (
            <FrameFields frame={selectedGroup} unit={unit} actions={autoLayout} />
          ) : (
            <Button onClick={autoLayout.onAdd} title={tr("autoLayout.addTitle")}>{tr("autoLayout.add")}</Button>
          ))}
          {autoLayout?.frameOf(selectedGroup.id) && (
            <ItemFields id={selectedGroup.id} group={selectedGroup} settings={selectedGroup.layoutItem} actions={autoLayout} />
          )}
          <div className="grid grid-cols-2 gap-1.5">
            <Button onClick={() => onUngroup(selectedGroup.id)}>{tr("common.ungroup")}</Button>
            <Button onClick={() => onDuplicateGroup(selectedGroup.id)}>{tr("common.duplicate")}</Button>
          </div>
          <Button variant="danger" onClick={() => onDeleteGroup(selectedGroup.id)}>
            {tr("properties.deleteGroupAndContents")}
          </Button>
        </Group>
      );
    }

    if (kind === "multi" || kind === "group" || category === "arrange") {
      return (
        <Group>
          {kind === "multi" && (
            <p className="text-[11px] text-[var(--text-dim)]">
              {trRich("properties.selectedcountLayersSelectedShiftClickA", { selectedCount }, { strong: (c) => <strong className="text-[var(--text)]">{c}</strong> })}
            </p>
          )}
          <AlignControls {...align} count={selectedCount} layout="panel" />
          {autoLayout && selected && kind !== "multi" && autoLayout.frameOf(selected.id) && (
            <ItemFields id={selected.id} element={selected} settings={selected.layoutItem} actions={autoLayout} />
          )}
          {autoLayout && kind !== "group" && !(selected && kind !== "multi" && autoLayout.frameOf(selected.id)) && (
            <Button onClick={autoLayout.onAdd} title={tr("autoLayout.addTitle")}>{tr("autoLayout.add")}</Button>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("properties.stackingOrder")}</span>
            <div className="grid grid-cols-2 gap-1.5">
              <Button onClick={() => onArrange("front")}>{tr("common.bringToFront")}</Button>
              <Button onClick={() => onArrange("back")}>{tr("common.sendToBack")}</Button>
              {(selected || selectedGroup) && kind !== "multi" && (
                <>
                  <Button onClick={() => onReorderElement((selected ?? selectedGroup)!.id, 1)}>{tr("properties.forward")}</Button>
                  <Button onClick={() => onReorderElement((selected ?? selectedGroup)!.id, -1)}>{tr("properties.backward")}</Button>
                </>
              )}
            </div>
          </div>
        </Group>
      );
    }

    if (!selected) return null;

    if (category === "spot") {
      return onSpotUpdate ? (
        <SpotLayerFields design={design} element={selected} onUpdate={onSpotUpdate} onShowInks={() => onShowSpotInks?.()} />
      ) : null;
    }

    if (category === "layer") {
      return (
        <Group>
          <TextInput
            label={tr("common.name")}
            value={selected.name}
            onChange={(name) => onElementChange(selected.id, { name })}
          />
          <div className="grid grid-cols-2 gap-2">
            <SizeInput
              label="X"
              mmValue={selected.x}
              unit={unit}
              allowMin
              min={-fromMm(MAX_SIZE_MM, unit)}
              onChange={(x) => onElementChange(selected.id, { x })}
            />
            <SizeInput
              label="Y"
              mmValue={selected.y}
              unit={unit}
              allowMin
              min={-fromMm(MAX_SIZE_MM, unit)}
              onChange={(y) => onElementChange(selected.id, { y })}
            />
            <SizeInput
              label={tr("common.width")}
              mmValue={selected.width}
              unit={unit}
              onChange={(width) => onElementChange(selected.id, linkedSize(selected, { width }, MAX_SIZE_MM))}
            />
            <SizeInput
              label={tr("common.height")}
              mmValue={selected.height}
              unit={unit}
              onChange={(height) => onElementChange(selected.id, linkedSize(selected, { height }, MAX_SIZE_MM))}
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("properties.linkWidthHeight")}</span>
            <ToolButton
              size="sm"
              title={
                selected.lockAspect
                  ? tr("properties.widthAndHeightAreLinkedThey")
                  : tr("properties.linkWidthAndHeightSoThey")
              }
              pressed={!!selected.lockAspect}
              onClick={() => onElementChange(selected.id, { lockAspect: selected.lockAspect ? undefined : true })}
            >
              <Icon name="link" />
            </ToolButton>
          </div>
          <NumberInput
            label={tr("common.rotation")}
            suffix="°"
            value={selected.rotation}
            min={-360}
            max={360}
            step={1}
            allowMin
            onChange={(rotation) => onElementChange(selected.id, { rotation })}
          />
          {selected.type !== "image" && selected.type !== "adjustment" && (
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("properties.flip")}</span>
              <div className="flex gap-1">
                <ToolButton
                  size="sm"
                  title={tr("properties.flipLayerHorizontally")}
                  pressed={!!selected.flipX}
                  onClick={() => onElementChange(selected.id, { flipX: selected.flipX ? undefined : true })}
                >
                  <Icon name="flipH" />
                </ToolButton>
                <ToolButton
                  size="sm"
                  title={tr("properties.flipLayerVertically")}
                  pressed={!!selected.flipY}
                  onClick={() => onElementChange(selected.id, { flipY: selected.flipY ? undefined : true })}
                >
                  <Icon name="flipV" />
                </ToolButton>
              </div>
            </div>
          )}
          {(hasDistort(selected) || hasWarp(selected)) && (
            <Button
              full
              onClick={() => onElementChange(selected.id, { distort: undefined, warp: undefined })}
              title={tr("properties.removeSkewDistortionPerspectiveAndWarp")}
            >
              {tr("properties.clearSkewDistortWarp")}
            </Button>
          )}
          <Toggle
            label={tr("properties.visible")}
            checked={selected.visible}
            onChange={(visible) => onElementChange(selected.id, { visible })}
          />
          <Slider
            label={tr("properties.layerOpacity")}
            value={selected.opacity ?? 100}
            min={0}
            max={100}
            suffix="%"
            resetTo={100}
            onChange={(opacity) =>
              onElementChange(selected.id, { opacity: opacity === 100 ? undefined : opacity })
            }
          />
        </Group>
      );
    }

    if (selected.type === "text" || selected.type === "number") {
      if (category === "character") {
        return (
          <CharacterFields
            typography={selected.typography}
            fontOptions={fontOptions}
            onChange={patchTypography}
          />
        );
      }
      if (category === "paragraph") {
        return (
          <ParagraphFields
            typography={selected.typography}
            mode={isPathText(selected) ? "path" : isPointText(selected) ? "point" : "paragraph"}
            onChange={patchTypography}
            boxWidth={selected.width / MM_PER_PT}
          />
        );
      }
    }

    if (selected.type === "text" && category === "text") {
      return (
        <div ref={contentRef} className="flex flex-col gap-3">
          <TextArea
            label={tr("properties.content")}
            value={selected.text}
            hint={selected.typography.tabs?.length ? tr("properties.lineBreaksAndTabs") : tr("properties.lineBreaksArePreserved")}
            onChange={(text) => onElementChange(selected.id, { text })}
            onCaret={(field) => trackCaret(selected.id, field)}
            onKeyDown={(e) => {
              // With tab stops set, Tab types a tab, as in a layout program (Shift+Tab still leaves the field).
              if (e.key !== "Tab" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || !selected.typography.tabs?.length) return;
              e.preventDefault();
              const field = e.currentTarget;
              trackCaret(selected.id, field);
              const { text, cursor } = insertAtCaret(selected.text, "\t", caretFor(selected.id));
              onElementChange(selected.id, { text });
              restoreCaret(selected.id, cursor);
            }}
            spellCheck={spelling ? false : undefined}
            lang={spelling?.language}
          />
          {spelling && spelling.count(selected.id) > 0 && (
            <button
              type="button"
              onClick={() => spelling.onReview(selected.id)}
              className="-mt-1.5 self-start text-[11px] text-[var(--danger)] hover:underline"
              title={tr("properties.openTheSpellingPanelOnThis")}
            >
              {tr("properties.idWordToCheckWords", { id: spelling.count(selected.id) })}
            </button>
          )}
          {selected.textPath ? (
            <Group title={tr("properties.typeOnPath")}>
              <PathTypeFields
                textPath={selected.textPath}
                align={selected.typography.align}
                overflows={pathOverflows(selected)}
                onChange={(patch) => onElementChange(selected.id, { textPath: { ...selected.textPath, ...patch } } as Partial<LabelElement>)}
                onRelease={() => onReleaseTextPath?.(selected.id)}
              />
            </Group>
          ) : (
          <SegmentedControl
            label={tr("properties.textBox")}
            value={selected.textMode === "point" ? ("point" as const) : ("paragraph" as const)}
            options={[
              { label: tr("properties.point"), value: "point" as const, title: tr("properties.noBoxTheTextRunsAs") },
              { label: tr("common.paragraph"), value: "paragraph" as const, title: tr("properties.theTextWrapsInsideABox") },
            ]}
            onChange={(mode) =>
              onElementChange(selected.id, { textMode: mode === "point" ? "point" : undefined } as Partial<LabelElement>)
            }
          />
          )}
          {!selected.textPath && (
            <Group title={tr("properties.warp")}>
              <WarpTextFields warp={selected.warp} onChange={(change) => onElementChange(selected.id, { warp: changeWarp(selected, change) })} />
            </Group>
          )}
        </div>
      );
    }

    if (selected.type === "barcode" && category === "barcode") {
      return (
        <BarcodeFields
          element={selected}
          design={design}
          previewNumber={previewNumber}
          onChange={(patch) => onElementChange(selected.id, patch as Partial<LabelElement>)}
        />
      );
    }

    if (selected.type === "number" && category === "numbering") {
      return (
        <Group>
          <div className="grid grid-cols-2 gap-2">
            <TextInput
              label={tr("common.prefix")}
              value={selected.prefix}
              placeholder="GH"
              onChange={(prefix) => onElementChange(selected.id, { prefix })}
            />
            <TextInput
              label={tr("properties.suffix")}
              value={selected.suffix}
              onChange={(suffix) => onElementChange(selected.id, { suffix })}
            />
          </div>
          <NumberInput
            label={tr("properties.padToDigits")}
            value={selected.padTo}
            min={0}
            max={12}
            step={1}
            integer
            allowMin
            hint={tr("properties.n3RendersLabel7As007")}
            onChange={(padTo) => onElementChange(selected.id, { padTo })}
          />
          <Group title={tr("properties.warp")}>
            <WarpTextFields warp={selected.warp} onChange={(change) => onElementChange(selected.id, { warp: changeWarp(selected, change) })} />
          </Group>
        </Group>
      );
    }

    if (selected.type === "image" && category === "image") {
      const cropped = isCropped(selected.crop);
      return (
        <Group>
          <div className="flex gap-1.5">
            <Button full onClick={() => onReplaceImage(selected.id)}>
              <Icon name="image" size={13} />
              {selected.src ? tr("properties.replaceImage") : tr("properties.chooseImage")}
            </Button>
          </div>
          <SegmentedControl
            label={tr("common.fit")}
            value={selected.fit}
            options={[
              { label: tr("properties.contain"), value: "contain" as const, title: tr("properties.showTheWholeImage") },
              { label: tr("properties.cover"), value: "cover" as const, title: tr("properties.fillTheBoxCropping") },
              { label: tr("properties.stretch"), value: "fill" as const, title: tr("properties.stretchToTheBox") },
            ]}
            onChange={(fit) => onElementChange(selected.id, { fit })}
          />
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("common.crop")}</span>
            <div className="grid grid-cols-2 gap-1.5">
              <Button disabled={!selected.src} onClick={() => onStartCrop(selected.id)}>
                <Icon name="crop" size={13} /> {tr("properties.cropC")}
              </Button>
              <Button disabled={!cropped} onClick={() => onClearCrop(selected.id)}>
                {tr("common.clearCrop")}
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("properties.flip")}</span>
            <div className="flex gap-1">
              <ToolButton
                title={tr("common.flipHorizontal")}
                pressed={!!selected.flipX}
                onClick={() =>
                  onElementChange(selected.id, { flipX: !selected.flipX } as Partial<LabelElement>)
                }
              >
                <Icon name="flipH" />
              </ToolButton>
              <ToolButton
                title={tr("common.flipVertical")}
                pressed={!!selected.flipY}
                onClick={() =>
                  onElementChange(selected.id, { flipY: !selected.flipY } as Partial<LabelElement>)
                }
              >
                <Icon name="flipV" />
              </ToolButton>
            </div>
          </div>
          <Disclosure label={tr("properties.imageSource")}>
            <TextInput
              label={tr("common.source")}
              value={selected.src.startsWith("data:") ? "(embedded image)" : selected.src}
              placeholder={tr("properties.myArtworkJpg")}
              hint={tr("properties.aFileInPublicOrA")}
              onChange={(src) => {
                if (src !== "(embedded image)") onElementChange(selected.id, { src });
              }}
            />
          </Disclosure>
        </Group>
      );
    }

    if (category === "adjustment" && selected.type === "adjustment") {
      return (
        <AdjustmentEditor
          adjustment={selected.adjustment}
          onChange={(adjustment) => onElementChange(selected.id, { adjustment } as Partial<LabelElement>)}
          clip={!!selected.clip}
          onClipChange={(clip) => onElementChange(selected.id, { clip: clip || undefined } as Partial<LabelElement>)}
          onSampleBelow={onSampleBelow ? () => onSampleBelow(selected.id) : undefined}
          size={{ width: selected.width, height: selected.height }}
        />
      );
    }

    if (category === "smart" && selected.type === "smart" && smart) {
      return <SmartObjectPanel design={design} element={selected} actions={smart} />;
    }

    if (category === "blending") {
      return (
        <BlendingEditor
          style={selected.layerStyle}
          opacity={selected.opacity ?? 100}
          onOpacityChange={(opacity) => onElementChange(selected.id, { opacity: opacity === 100 ? undefined : opacity })}
          onChange={(layerStyle) => onElementChange(selected.id, { layerStyle })}
          stylesAllowed={!isAdjustmentLayer(selected)}
          onBlendingOptions={onBlendingOptions ? (page) => onBlendingOptions(selected.id, page) : undefined}
        />
      );
    }

    if (category === "effects" && supportsEffects(selected)) {
      return <EffectsEditor layerName={selected.name} effects={selected.effects ?? []} {...fx} />;
    }

    if (selected.type === "shape") {
      if (category === "shape") {
        const current = selected.shape ?? "rectangle";
        return (
          <Group>
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[var(--text-dim)]">{tr("common.shape")}</span>
              <div role="group" aria-label={tr("common.shape")} className="grid grid-cols-7 gap-1">
                {SHAPES.map((sh) => (
                  <ToolButton
                    key={sh.kind}
                    size="sm"
                    title={sh.label}
                    pressed={current === sh.kind}
                    onClick={() => onElementChange(selected.id, { shape: sh.kind as ShapeKind } as Partial<LabelElement>)}
                  >
                    <Icon name={SHAPE_ICONS[sh.kind]} size={14} />
                  </ToolButton>
                ))}
              </div>
            </div>
            {(current === "polygon" || current === "star") && (
              <NumberInput
                label={current === "star" ? tr("properties.points") : tr("properties.sides")}
                value={selected.sides ?? (current === "star" ? 5 : DEFAULT_SIDES)}
                min={3}
                max={64}
                step={1}
                integer
                allowMin
                onChange={(sides) => onElementChange(selected.id, { sides } as Partial<LabelElement>)}
              />
            )}
            {(current === "star" || current === "burst") && (
              <Slider
                label={tr("properties.innerRadius")}
                value={selected.innerRadius ?? DEFAULT_INNER_RADIUS}
                min={5}
                max={95}
                suffix="%"
                resetTo={DEFAULT_INNER_RADIUS}
                onChange={(innerRadius) => onElementChange(selected.id, { innerRadius } as Partial<LabelElement>)}
              />
            )}
          </Group>
        );
      }
      if (category === "fill") {
        return <FillInput value={selected.fill} onChange={(fill) => onElementChange(selected.id, { fill })} />;
      }
      if (category === "border") {
        return (
          <BorderEditor
            border={selected.border}
            unit={unit}
            onChange={(patch) =>
              onElementChange(selected.id, {
                border: { ...selected.border, ...patch },
              } as Partial<LabelElement>)
            }
          />
        );
      }
    }
    return null;
  };

  return (
    <div className="flex flex-col">
      {selectedGroup && kind === "group" && (
        <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-3 py-1.5">
          <Icon name="folder" size={13} />
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-[var(--text)]">
            {selectedGroup.name}
          </span>
        </div>
      )}

      {selected && kind !== "multi" && (
        <div className="flex items-center gap-1 border-b border-[var(--border)] px-3 py-1.5">
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-[var(--text)]">
            {selected.name}
          </span>
          <ToolButton size="sm" title={tr("properties.duplicateLayerCtrlD")} onClick={() => onDuplicateElement(selected.id)}>
            <Icon name="copy" size={13} />
          </ToolButton>
          <ToolButton size="sm" title={tr("properties.deleteLayerDel")} onClick={() => onDeleteElement(selected.id)}>
            <Icon name="trash" size={13} />
          </ToolButton>
        </div>
      )}

      {missingFamily && (
        <p
          role="status"
          className="mx-3 mt-2.5 flex items-start gap-1.5 rounded-[var(--radius)] bg-[var(--danger-soft)] px-2 py-1.5 text-[11px] leading-snug text-[var(--danger)]"
        >
          <span aria-hidden="true">⚠</span>
          <span>
            {trRich("properties.missingfamilyIsNotInstalledHereThis", { missingFamily }, { strong: (c) => <strong className="font-semibold">{c}</strong> })}
          </span>
        </p>
      )}

      {categories.length > 1 && (
        <div
          role="tablist"
          aria-label={tr("properties.propertyCategories")}
          className="flex gap-0.5 overflow-x-auto border-b border-[var(--border)] px-2 py-1.5"
        >
          {categories.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              id={`prop-tab-${c.id}`}
              aria-selected={category === c.id}
              aria-controls="prop-tabpanel"
              onClick={() => onCategoryChange(c.id)}
              className={`shrink-0 rounded-[5px] px-1.5 py-1 text-[11px] font-medium transition-colors ${
                category === c.id
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}

      <div
        id="prop-tabpanel"
        role="tabpanel"
        aria-labelledby={`prop-tab-${category}`}
        className="flex flex-col gap-3 p-3.5"
      >
        {body()}
      </div>
    </div>
  );
};

export default Properties;
