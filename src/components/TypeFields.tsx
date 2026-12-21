/**
 * The character and paragraph controls for type, shared by the Character
 * panel and the Properties panel's Character and Paragraph categories, and
 * the controls for type on a path.
 */
import type { ReactNode } from "react";
import type { TextAlign, TextPath, Typography, Warp, WarpStyle } from "../types";
import { WARP_STYLES } from "../lib/transform";
import type { WarpChange } from "../lib/warpText";
import { warpSettings } from "../lib/warpText";
import { FONT_WEIGHTS } from "../lib/fonts";
import { splitStack } from "../lib/fontAvailability";
import { TYPE_LIMITS } from "../lib/typography";
import { Button, ColorInput, NumberInput, SegmentedControl, Select, Slider, Toggle } from "./controls";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { tr } from "../i18n";

/** How the type is set: in a box that wraps it, from a point, or along a path. */
export type TypeMode = "paragraph" | "point" | "path";

type Change = (patch: Partial<Typography>) => void;

const rowLabel = "text-[11px] font-medium text-[var(--text-dim)]";

/** One of a row of on/off buttons (styles, alignment). */
const RowButton = ({ label, pressed, onClick, children }: { label: string; pressed: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    aria-pressed={pressed}
    onClick={onClick}
    className={`flex h-7 flex-1 items-center justify-center rounded-[5px] text-[12px] transition-colors ${
      pressed
        ? "bg-[var(--accent)] text-[var(--accent-text)]"
        : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
    }`}
  >
    {children}
  </button>
);

const ButtonRow = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-col gap-1.5">
    <span className={rowLabel}>{label}</span>
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
      {children}
    </div>
  </div>
);

/** Bold is the weight, not a switch of its own: on is 700 and up. */
const BOLD_FROM = 600;

export const CharacterFields = ({
  typography: t,
  fontOptions,
  onChange,
}: {
  typography: Typography;
  fontOptions: { label: string; value: string }[];
  onChange: Change;
}) => (
  <>
    <Select
      label={tr("typeFields.font")}
      value={t.fontFamily}
      options={
        fontOptions.some((o) => o.value === t.fontFamily)
          ? fontOptions
          : [{ label: splitStack(t.fontFamily)[0] ?? tr("common.custom"), value: t.fontFamily }, ...fontOptions]
      }
      onChange={(fontFamily) => onChange({ fontFamily })}
    />
    <div className="grid grid-cols-2 gap-2">
      <Select label={tr("typeFields.weight")} value={t.fontWeight} options={FONT_WEIGHTS} onChange={(fontWeight) => onChange({ fontWeight })} />
      <NumberInput
        label={tr("common.size")}
        suffix="pt"
        value={t.fontSize}
        min={0}
        max={TYPE_LIMITS.fontSize[1]}
        step={0.5}
        onChange={(fontSize) => onChange({ fontSize })}
      />
    </div>
    <div className="grid grid-cols-2 gap-2">
      <NumberInput
        label={tr("typeFields.lineHeight")}
        suffix="×"
        value={t.lineHeight}
        min={0}
        max={TYPE_LIMITS.lineHeight[1]}
        step={0.05}
        onChange={(lineHeight) => onChange({ lineHeight })}
      />
      <NumberInput
        label={tr("typeFields.tracking")}
        suffix="pt"
        value={t.letterSpacing}
        min={TYPE_LIMITS.letterSpacing[0]}
        max={TYPE_LIMITS.letterSpacing[1]}
        step={0.1}
        allowMin
        onChange={(letterSpacing) => onChange({ letterSpacing })}
      />
    </div>
    <ButtonRow label={tr("common.style")}>
      <RowButton
        label={tr("typeFields.bold")}
        pressed={t.fontWeight >= BOLD_FROM}
        onClick={() => onChange({ fontWeight: t.fontWeight >= BOLD_FROM ? 400 : 700 })}
      >
        <span className="font-bold">B</span>
      </RowButton>
      <RowButton label={tr("typeFields.italic")} pressed={t.italic} onClick={() => onChange({ italic: !t.italic })}>
        <span className="font-serif italic">I</span>
      </RowButton>
      <RowButton label={tr("typeFields.underline")} pressed={t.underline} onClick={() => onChange({ underline: !t.underline })}>
        <span className="underline">U</span>
      </RowButton>
      <RowButton label={tr("typeFields.strikethrough")} pressed={!!t.strikethrough} onClick={() => onChange({ strikethrough: !t.strikethrough })}>
        <span className="line-through">S</span>
      </RowButton>
      <RowButton
        label={tr("typeFields.allCaps")}
        pressed={t.textTransform === "uppercase"}
        onClick={() => onChange({ textTransform: t.textTransform === "uppercase" ? "none" : "uppercase" })}
      >
        <span>TT</span>
      </RowButton>
      <RowButton label={tr("typeFields.smallCaps")} pressed={!!t.smallCaps} onClick={() => onChange({ smallCaps: !t.smallCaps })}>
        <span>
          T<span className="text-[9px]">T</span>
        </span>
      </RowButton>
    </ButtonRow>
    <ColorInput label={tr("typeFields.textColour")} value={t.color} onChange={(color) => onChange({ color })} />
    <div className="grid grid-cols-2 gap-2">
      <NumberInput
        label={tr("typeFields.baselineShift")}
        suffix="pt"
        value={t.baselineShift ?? 0}
        min={TYPE_LIMITS.baselineShift[0]}
        max={TYPE_LIMITS.baselineShift[1]}
        step={0.5}
        allowMin
        onChange={(baselineShift) => onChange({ baselineShift })}
      />
      <Select
        label={tr("typeFields.capitalisation")}
        value={t.textTransform}
        options={[
          { label: tr("typeFields.asTyped"), value: "none" as const },
          { label: tr("typeFields.uppercase"), value: "uppercase" as const },
          { label: tr("typeFields.lowercase"), value: "lowercase" as const },
          { label: tr("typeFields.capitalise"), value: "capitalize" as const },
        ]}
        onChange={(textTransform) => onChange({ textTransform })}
      />
    </div>
  </>
);

const ALIGNS: { value: TextAlign; label: string; icon: IconName }[] = [
  { value: "left", get label() { return tr("typeFields.alignLeft"); }, icon: "textLeft" },
  { value: "center", get label() { return tr("typeFields.centre"); }, icon: "textCenter" },
  { value: "right", get label() { return tr("typeFields.alignRight"); }, icon: "textRight" },
  { value: "justify", get label() { return tr("typeFields.justify"); }, icon: "textJustify" },
];

export const ParagraphFields = ({
  typography: t,
  mode = "paragraph",
  onChange,
}: {
  typography: Typography;
  mode?: TypeMode;
  onChange: Change;
}) => {
  const amount = (label: string, key: "indentLeft" | "indentRight" | "indentFirst" | "spaceBefore" | "spaceAfter") => {
    const [min, max] = key.startsWith("indent") ? TYPE_LIMITS.indent : TYPE_LIMITS.space;
    return (
      <NumberInput
        label={label}
        suffix="pt"
        value={t[key] ?? 0}
        min={min}
        max={max}
        step={0.5}
        allowMin
        onChange={(value) => onChange({ [key]: value })}
      />
    );
  };
  return (
    <>
      <ButtonRow label={tr("common.align")}>
        {/* Type on a path has nothing to justify against. */}
        {ALIGNS.filter((a) => mode !== "path" || a.value !== "justify").map((a) => (
          <RowButton key={a.value} label={a.label} pressed={t.align === a.value} onClick={() => onChange({ align: a.value })}>
            <Icon name={a.icon} />
          </RowButton>
        ))}
      </ButtonRow>
      {mode === "paragraph" && (
        <SegmentedControl
          label={tr("typeFields.verticalAlign")}
          value={t.verticalAlign}
          options={[
            { label: tr("common.top"), value: "top" as const },
            { label: tr("typeFields.middle"), value: "middle" as const },
            { label: tr("common.bottom"), value: "bottom" as const },
          ]}
          onChange={(verticalAlign) => onChange({ verticalAlign })}
        />
      )}
      {mode === "path" ? (
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {tr("typeFields.typeOnAPathIsOne")}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {amount(tr("typeFields.indentLeft"), "indentLeft")}
            {amount(tr("typeFields.indentRight"), "indentRight")}
          </div>
          {amount(tr("typeFields.firstLineIndent"), "indentFirst")}
          <div className="grid grid-cols-2 gap-2">
            {amount(tr("typeFields.spaceBefore"), "spaceBefore")}
            {amount(tr("typeFields.spaceAfter"), "spaceAfter")}
          </div>
        </>
      )}
    </>
  );
};

const DEFAULT_OFFSET: Record<TextAlign, number> = { left: 0, center: 50, right: 100, justify: 0 };

/** Where type sits on its path, which side it runs on, and the way back to ordinary text. */
export const PathTypeFields = ({
  textPath,
  align,
  onChange,
  onRelease,
  overflows,
}: {
  textPath: TextPath;
  align: TextAlign;
  onChange: (patch: Partial<TextPath>) => void;
  onRelease: () => void;
  /** The type is longer than the path has room for: the rest is not drawn. */
  overflows?: boolean;
}) => (
  <>
    {overflows && (
      <p role="status" data-testid="path-overflow" className="text-[11px] leading-snug text-[var(--danger)]">
        {tr("typeFields.pathOverflow")}
      </p>
    )}
    <Slider
      label={tr("typeFields.positionOnPath")}
      suffix="%"
      min={0}
      max={100}
      step={0.5}
      value={textPath.offset ?? DEFAULT_OFFSET[align]}
      resetTo={DEFAULT_OFFSET[align]}
      onChange={(offset) => onChange({ offset: offset === DEFAULT_OFFSET[align] ? undefined : offset })}
    />
    <Toggle label={tr("typeFields.flipToTheOtherSide")} checked={!!textPath.flip} onChange={(flip) => onChange({ flip: flip || undefined })} />
    <p className="text-[11px] leading-snug text-[var(--text-faint)]">
      {tr("typeFields.thePathBelongsToThisLayer")}
    </p>
    <Button onClick={onRelease} title={tr("typeFields.takeTheTypeOffItsPath")}>
      {tr("typeFields.releaseFromPath")}
    </Button>
  </>
);

/* -------------------------------------------------------------------------
 * Warp
 * ---------------------------------------------------------------------- */

type PresetStyle = Exclude<WarpStyle, "custom">;

/**
 * Warp for a type layer: a style, the way it runs, how far it bends and how
 * much it leans. Every change is drawn as it is made, and the type stays
 * type — the words can be changed at any time and keep the warp.
 */
export const WarpTextFields = ({ warp, onChange }: { warp: Warp | undefined; onChange: (change: WarpChange) => void }) => {
  const { style, bend, horizontal, vertical, axis } = warpSettings(warp);
  const preset = style !== null && style !== "custom";
  const percent = (label: string, value: number, key: "bend" | "horizontal" | "vertical") => (
    <Slider label={label} suffix="%" min={-100} max={100} step={1} value={value} resetTo={0} onChange={(v) => onChange({ [key]: v })} />
  );
  return (
    <div className="flex flex-col gap-3" data-testid="warp-text">
      <Select
        label={tr("typeFields.warpStyle")}
        value={style ?? "none"}
        options={[
          { label: tr("common.none"), value: "none" },
          // A warp shaped by hand in Free Transform is shown for what it is; choosing a style replaces it.
          ...WARP_STYLES.filter((w) => w.value !== "custom" || style === "custom").map((w) => ({
            label: w.value === "custom" ? tr("typeFields.warpCustom") : w.label,
            value: w.value,
          })),
        ]}
        onChange={(next) => {
          if (next === "custom") return;
          onChange({ style: next === "none" ? null : (next as PresetStyle) });
        }}
      />
      {preset && (
        <>
          <SegmentedControl
            label={tr("typeFields.warpDirection")}
            value={axis}
            options={[
              { label: tr("typeFields.warpHorizontal"), value: "horizontal" as const, title: tr("typeFields.warpHorizontalTitle") },
              { label: tr("typeFields.warpVertical"), value: "vertical" as const, title: tr("typeFields.warpVerticalTitle") },
            ]}
            onChange={(next) => onChange({ axis: next })}
          />
          {percent(tr("typeFields.warpBend"), bend, "bend")}
          {percent(tr("typeFields.warpHorizontalDistortion"), horizontal, "horizontal")}
          {percent(tr("typeFields.warpVerticalDistortion"), vertical, "vertical")}
        </>
      )}
      <p className="text-[11px] leading-snug text-[var(--text-faint)]">
        {style === "custom" ? tr("typeFields.warpCustomHint") : tr("typeFields.warpHint")}
      </p>
    </div>
  );
};
