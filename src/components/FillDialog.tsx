/**
 * Edit ▸ Fill… (Shift+F5), as in Photoshop: one dialog for every kind of
 * fill — foreground, background, any colour, black, 50% grey, white,
 * patterns with scripted layouts, and Content-Aware — with the blending
 * settings beside them. Also serves Fill Path (with feather and anti-alias).
 *
 * The dialog edits a copy of the shared fill settings; OK applies and
 * remembers them, so the Paint Bucket and the next fill start from here.
 */
import { useEffect, useId, useMemo, useState } from "react";
import type { PatternKind, PatternSpec } from "../types";
import { Modal } from "./Dialogs";
import { Button, NumberInput } from "./controls";
import { Amount, Check, Choice, Fieldset, rowLabel, Swatch } from "./styleControls";
import { DEFAULT_PATTERN, PATTERNS } from "../lib/gradients";
import type { ContentAwareSettings, FillBlendMode, FillContents, FillPatternSettings, FillSettings, PatternScript, PatternTiling, ShiftAxis } from "../lib/fill/settings";
import { FILL_BLEND_MODES, FILL_CONTENTS, PATTERN_SCRIPTS, ROTATION_ADAPTATIONS, solidColorOf, tilingOf } from "../lib/fill/settings";
import type { CustomPattern, PatternTile } from "../lib/fill/patterns";
import { pickCustomPattern, presetTile, renderPattern, sameTiling } from "../lib/fill/patterns";
import type { Rgba } from "../lib/fill/blend";
import { decodeToRgba, encodeRgbaPng } from "../lib/selection/pixels";
import { tr } from "../i18n";
import { fixed } from "../i18n/format";

export interface PathFillExtras {
  /** mm */
  featherMm: number;
  antiAlias: boolean;
}

export interface FillDialogProps {
  title?: string;
  initial: FillSettings;
  colors: { foreground: string; background: string };
  patterns: CustomPattern[];
  /** What the fill lands on, in words ("the selection on “Layer 1”"). */
  targetLabel: string;
  /** The fill paints a layer mask (in greys). */
  maskTarget?: boolean;
  hasSelection: boolean;
  canAi: boolean;
  /** Fill Path: offer feather and anti-alias. */
  path?: boolean;
  onDefinePattern: (name: string) => Promise<CustomPattern | null>;
  onDeletePattern: (id: string) => void;
  /** Rename a library pattern; false (the reason is shown by the editor) when the name can't be used. */
  onRenamePattern: (id: string, name: string) => boolean;
  /** Keep this tiling with a library pattern, to lay it out the same way again later; null forgets it. */
  onSaveTiling: (id: string, tiling: PatternTiling | null) => boolean;
  /** Open the preset library on its patterns (rename, group, export, import). Leaves this dialog. */
  onOpenLibrary?: () => void;
  onApply: (settings: FillSettings, extras: PathFillExtras) => void;
  onClose: () => void;
}

const PREVIEW_W = 252;
const PREVIEW_H = 126;

/** Decoded tiles of the library patterns previewed lately, by their picture. */
const tileCache = new Map<string, Rgba>();
const rememberTile = (src: string, img: Rgba) => {
  tileCache.set(src, img);
  while (tileCache.size > 6) tileCache.delete(tileCache.keys().next().value as string);
};

/**
 * A small live picture of the pattern as these settings lay it out — about
 * four tiles across, so offsets, shifts and what the seams look like show.
 */
const PatternPreview = ({ settings, custom }: { settings: FillPatternSettings; custom?: CustomPattern }) => {
  const ref = settings.pattern;
  const src = ref.type === "custom" ? custom?.src : undefined;
  const [decoded, setDecoded] = useState<{ src: string; img: Rgba | null } | null>(() => (src && tileCache.has(src) ? { src, img: tileCache.get(src) as Rgba } : null));
  useEffect(() => {
    if (!src || tileCache.has(src)) return;
    let live = true;
    void decodeToRgba(src).then((img) => {
      if (img) rememberTile(src, img);
      if (live) setDecoded({ src, img });
    });
    return () => {
      live = false;
    };
  }, [src]);
  const customImg = src ? (tileCache.get(src) ?? (decoded?.src === src ? decoded.img : null)) : null;

  const url = useMemo(() => {
    const W = PREVIEW_W;
    const H = PREVIEW_H;
    let tile: PatternTile;
    let perMm: number;
    if (ref.type === "preset") {
      const mm = Math.max(0.2, ref.spec.scale) * (settings.scale / 100);
      perMm = W / (mm * 4);
      tile = { img: presetTile(ref.spec, Math.max(8, Math.min(256, mm * perMm))), widthMm: ref.spec.scale, heightMm: ref.spec.scale, seamless: true };
    } else {
      if (!custom || !customImg) return null;
      perMm = W / (Math.max(custom.widthMm, custom.heightMm) * (settings.scale / 100) * 4);
      tile = { img: customImg, widthMm: custom.widthMm, heightMm: custom.heightMm };
    }
    const img = renderPattern({
      width: W,
      height: H,
      toLabel: { a: 1 / perMm, b: 0, c: 0, d: 1 / perMm, e: 0, f: 0 },
      tile,
      settings,
      bounds: { x0: 0, y0: 0, x1: W, y1: H },
    });
    return encodeRgbaPng(img);
  }, [settings, ref, custom, customImg]);
  if (!url) {
    return <span className="text-[10.5px] text-[var(--text-faint)]">{src && !decoded ? tr("fillDialog.drawingThePreview") : tr("fillDialog.thisBrowserCantDrawAPreview")}</span>;
  }
  return (
    <img
      src={url}
      alt={tr("fillDialog.patternPreview")}
      width={PREVIEW_W}
      height={PREVIEW_H}
      className="checker-bg rounded-[4px] border border-[var(--border)]"
      style={{ imageRendering: "auto" }}
    />
  );
};

const thumbOf = (spec: PatternSpec, kind: PatternKind) =>
  encodeRgbaPng(presetTile({ ...spec, kind, background: spec.background === "none" ? "#ffffff" : spec.background }, 24));

/** Presets and defined patterns as a grid of tiles, as Photoshop's picker shows them. */
const PatternPicker = ({
  settings,
  patterns,
  onChange,
  onDelete,
  onPickCustom,
  onRename,
  onSaveTiling,
  onOpenLibrary,
}: {
  settings: FillPatternSettings;
  patterns: CustomPattern[];
  onChange: (p: FillPatternSettings["pattern"]) => void;
  /** Pick a library pattern: its saved tiling, if any, comes with it. */
  onPickCustom: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => boolean;
  onSaveTiling: (id: string, tiling: PatternTiling | null) => boolean;
  onOpenLibrary?: () => void;
}) => {
  const id = useId();
  const [renaming, setRenaming] = useState<string | null>(null);
  const ref = settings.pattern;
  const spec: PatternSpec = ref.type === "preset" ? ref.spec : DEFAULT_PATTERN;
  const thumbs = useMemo(() => PATTERNS.map((p) => ({ ...p, url: thumbOf(spec, p.kind) })), [spec.foreground, spec.background]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosenCustom = ref.type === "custom" ? patterns.find((p) => p.id === ref.id) : undefined;
  return (
    <div className="flex items-start gap-2">
      <span id={id} className={`${rowLabel} pt-1.5`}>
        {tr("common.pattern")}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div role="radiogroup" aria-labelledby={id} className="grid grid-cols-8 gap-1">
          {thumbs.map((p) => {
            const on = ref.type === "preset" && ref.spec.kind === p.kind;
            return (
              <button
                key={p.kind}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={p.label}
                title={p.label}
                onClick={() => onChange({ type: "preset", spec: { ...spec, kind: p.kind } })}
                className={`aspect-square rounded-[4px] border-2 ${on ? "border-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--border-strong)]"}`}
                style={{ backgroundImage: `url("${p.url}")`, backgroundSize: "cover" }}
              />
            );
          })}
          {patterns.map((p) => {
            const on = ref.type === "custom" && ref.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={tr("fillDialog.definedPatternName", { name: p.name })}
                title={tr("fillDialog.nameWidthmmHeightmmMmHasA", { name: p.name, widthMm: fixed(p.widthMm, 1), heightMm: fixed(p.heightMm, 1), tiling: !!(p.tiling) })}
                onClick={() => {
                  setRenaming(null);
                  onPickCustom(p.id);
                }}
                className={`aspect-square rounded-[4px] border-2 ${on ? "border-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--border-strong)]"}`}
                style={{ backgroundImage: `url("${p.src}")`, backgroundSize: "contain", backgroundRepeat: "no-repeat", backgroundPosition: "center", backgroundColor: "#ffffff" }}
              />
            );
          })}
        </div>
        {chosenCustom && (
          <div className="flex flex-col gap-1 text-[11px] text-[var(--text-dim)]">
            {renaming !== null ? (
              <div className="flex items-center gap-1.5">
                <input
                  autoFocus
                  aria-label={tr("fillDialog.patternName")}
                  value={renaming}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setRenaming(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      // Not the dialog's OK.
                      e.preventDefault();
                      if (onRename(chosenCustom.id, renaming)) setRenaming(null);
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      setRenaming(null);
                    }
                  }}
                  className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11.5px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
                <button type="button" className="hover:underline" onClick={() => onRename(chosenCustom.id, renaming) && setRenaming(null)}>
                  {tr("fillDialog.saveName")}
                </button>
                <button type="button" className="hover:underline" onClick={() => setRenaming(null)}>
                  {tr("common.cancel")}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span className="truncate" data-testid="chosen-pattern">
                  {tr("fillDialog.nameWidthmmHeightmmMm", { name: chosenCustom.name, widthMm: fixed(chosenCustom.widthMm, 1), heightMm: fixed(chosenCustom.heightMm, 1) })}
                </span>
                <button type="button" className="hover:underline" onClick={() => setRenaming(chosenCustom.name)}>
                  {tr("common.rename")}
                </button>
                <button type="button" className="text-[var(--danger,#dc2626)] hover:underline" onClick={() => onDelete(chosenCustom.id)}>
                  {tr("fillDialog.deletePattern")}
                </button>
              </div>
            )}
            {(() => {
              const now = tilingOf(settings);
              const saved = chosenCustom.tiling;
              const upToDate = sameTiling(saved, now);
              return (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span data-testid="saved-tiling" className="text-[10.5px] text-[var(--text-faint)]">
                    {!saved
                      ? tr("fillDialog.noTilingSavedWithThisPattern")
                      : upToDate
                        ? tr("fillDialog.theseAreTheSettingsSavedWith")
                        : tr("fillDialog.changedFromTheTilingSavedWith")}
                  </span>
                  {!upToDate && (
                    <button
                      type="button"
                      className="hover:underline"
                      title={tr("fillDialog.keepTheLayoutScaleAngleOffsets")}
                      onClick={() => onSaveTiling(chosenCustom.id, now)}
                    >
                      {saved ? tr("fillDialog.updateSavedTiling") : tr("fillDialog.saveTilingWithPattern")}
                    </button>
                  )}
                  {saved && !upToDate && (
                    <button type="button" className="hover:underline" onClick={() => onPickCustom(chosenCustom.id)}>
                      {tr("fillDialog.useSaved")}
                    </button>
                  )}
                  {saved && (
                    <button type="button" className="hover:underline" onClick={() => onSaveTiling(chosenCustom.id, null)}>
                      {tr("fillDialog.forget")}
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        )}
        {onOpenLibrary && (
          <button
            type="button"
            className="self-start text-[10.5px] text-[var(--text-dim)] hover:underline"
            title={tr("fillDialog.openThePresetLibraryOnIts")}
            onClick={onOpenLibrary}
          >
            {tr("fillDialog.managePatterns")}
          </button>
        )}
      </div>
    </div>
  );
};

const FillDialog = ({
  title = tr("common.fill"),
  initial,
  colors,
  patterns,
  targetLabel,
  maskTarget = false,
  hasSelection,
  canAi,
  path = false,
  onDefinePattern,
  onDeletePattern,
  onRenamePattern,
  onSaveTiling,
  onOpenLibrary,
  onApply,
  onClose,
}: FillDialogProps) => {
  const [s, setS] = useState<FillSettings>(initial);
  const [extras, setExtras] = useState<PathFillExtras>({ featherMm: 0, antiAlias: true });
  const [patternName, setPatternName] = useState("");
  const [defining, setDefining] = useState(false);
  const set = (patch: Partial<FillSettings>) => setS((v) => ({ ...v, ...patch }));
  const setPattern = (patch: Partial<FillPatternSettings>) => setS((v) => ({ ...v, pattern: { ...v.pattern, ...patch } }));
  const setCa = (patch: Partial<ContentAwareSettings>) => setS((v) => ({ ...v, contentAware: { ...v.contentAware, ...patch } }));
  const ref = s.pattern.pattern;
  const spec = ref.type === "preset" ? ref.spec : null;
  const setSpec = (patch: Partial<PatternSpec>) => spec && setPattern({ pattern: { type: "preset", spec: { ...spec, ...patch } } });
  const solid = solidColorOf(s.contents, { ...colors, color: s.color });
  const contentAware = s.contents === "content-aware";
  const aiEngine = contentAware && s.contentAware.engine === "ai";
  const scattered = s.pattern.script === "random" || s.pattern.script === "spiral";
  const chosenPattern = ref.type === "custom" ? patterns.find((p) => p.id === ref.id) : undefined;
  const blocked = contentAware && !path && !hasSelection ? tr("fillDialog.contentAwareReplacesASelectionSelect") : aiEngine && path ? tr("fillDialog.theAiEngineFillsSelectionsNot") : null;

  return (
    <Modal title={title} onClose={onClose} width="30rem">
      <form
        className="flex max-h-[78vh] flex-col gap-3 overflow-y-auto pr-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked) return;
          onApply(s, extras);
          onClose();
        }}
      >
        <p className="text-[11px] text-[var(--text-faint)]">
          {tr("fillDialog.fillsTargetlabelInGreysWhiteReveals", { targetLabel, maskTarget })}
        </p>

        <Fieldset legend={tr("fillDialog.contents")}>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Choice<FillContents> label={tr("fillDialog.contents")} value={s.contents} options={FILL_CONTENTS} onChange={(contents) => set({ contents })} />
            </div>
            {solid && (
              <span
                aria-label={tr("fillDialog.fillColourSolid", { solid })}
                role="img"
                className="h-7 w-9 shrink-0 rounded-[4px] border border-[var(--border-strong)]"
                style={{ background: solid }}
              />
            )}
          </div>
          {s.contents === "color" && (
            <div className="flex items-center gap-2">
              <span className={rowLabel}>{tr("common.colour")}</span>
              <Swatch label={tr("fillDialog.fillColour")} value={s.color} onChange={(color) => set({ color })} />
              <span className="text-[11px] tabular-nums text-[var(--text-faint)]">{s.color}</span>
            </div>
          )}
          {(s.contents === "foreground" || s.contents === "background") && (
            <p className="pl-[6rem] text-[10.5px] text-[var(--text-faint)]">
              {tr("fillDialog.theToolbarsContentsColourAltBackspace", { contents: s.contents })}
            </p>
          )}
        </Fieldset>

        {s.contents === "pattern" && (
          <Fieldset legend={tr("fillDialog.patternOptions")}>
            <PatternPicker
              settings={s.pattern}
              patterns={patterns}
              onChange={(pattern) => setPattern({ pattern })}
              onPickCustom={(id) => setS((v) => ({ ...v, pattern: pickCustomPattern(patterns, id, v.pattern) }))}
              onRename={onRenamePattern}
              onSaveTiling={onSaveTiling}
              onOpenLibrary={onOpenLibrary}
              onDelete={(id) => {
                onDeletePattern(id);
                if (ref.type === "custom" && ref.id === id) setPattern({ pattern: { type: "preset", spec: { ...DEFAULT_PATTERN } } });
              }}
            />
            {spec && (
              <>
                <div className="flex items-center gap-2">
                  <span className={rowLabel}>{tr("common.colours")}</span>
                  <Swatch label={tr("common.patternColour")} value={spec.foreground} onChange={(foreground) => setSpec({ foreground })} />
                  {spec.background !== "none" && <Swatch label={tr("common.groundColour")} value={spec.background} onChange={(background) => setSpec({ background })} />}
                  <Check label={tr("common.transparentGround")} checked={spec.background === "none"} onChange={(on) => setSpec({ background: on ? "none" : "#ffffff" })} />
                </div>
                <div className="pl-[6rem]">
                  <NumberInput label={tr("fillDialog.tileSize")} suffix="mm" value={spec.scale} min={0.2} max={100} step={0.1} onChange={(scale) => setSpec({ scale })} />
                </div>
              </>
            )}
            <Choice<PatternScript> label={tr("fillDialog.script")} value={s.pattern.script} options={PATTERN_SCRIPTS} onChange={(script) => setPattern({ script })} />
            <p className="pl-[6rem] text-[10.5px] text-[var(--text-faint)]">{PATTERN_SCRIPTS.find((x) => x.value === s.pattern.script)?.hint}</p>
            <Amount label={tr("fillDialog.patternScale")} shown={tr("common.scale")} value={s.pattern.scale} min={10} max={1000} suffix="%" onChange={(scale) => setPattern({ scale })} />
            <Amount label={tr("fillDialog.patternAngle")} shown={tr("common.angle")} value={s.pattern.angle} min={-180} max={180} suffix="°" onChange={(angle) => setPattern({ angle })} />
            {!scattered && (
              <>
                <Amount label={tr("fillDialog.offsetAcross")} shown={tr("common.offsetX")} value={s.pattern.offsetX} min={-100} max={100} suffix="%" onChange={(offsetX) => setPattern({ offsetX })} />
                <Amount label={tr("fillDialog.offsetDown")} shown={tr("common.offsetY")} value={s.pattern.offsetY} min={-100} max={100} suffix="%" onChange={(offsetY) => setPattern({ offsetY })} />
                <p className="pl-[6rem] text-[10.5px] text-[var(--text-faint)]">
                  {tr("fillDialog.whereTheTilingStartsInTiles")}
                </p>
              </>
            )}
            {s.pattern.script === "brick" && (
              <>
                <Choice<ShiftAxis>
                  label={tr("fillDialog.shift")}
                  value={s.pattern.shiftAxis}
                  options={[
                    { label: tr("fillDialog.everyOtherRow"), value: "rows" },
                    { label: tr("fillDialog.everyOtherColumn"), value: "columns" },
                  ]}
                  onChange={(shiftAxis) => setPattern({ shiftAxis })}
                />
                <Amount label={tr("fillDialog.shiftAmount")} shown={tr("fillDialog.by")} value={s.pattern.shift} min={0} max={100} suffix="%" onChange={(shift) => setPattern({ shift })} />
              </>
            )}
            {!scattered && !spec && (
              <>
                <Amount label={tr("fillDialog.seamlessEdges")} shown={tr("fillDialog.seamless")} value={s.pattern.seamless} min={0} max={50} suffix="%" onChange={(seamless) => setPattern({ seamless })} />
                <p className="pl-[6rem] text-[10.5px] text-[var(--text-faint)]">
                  {s.pattern.seamless > 0
                    ? tr("fillDialog.eachTileFadesIntoItsNeighbours")
                    : tr("fillDialog.n0LeavesTheTilesEdgesAs")}
                </p>
              </>
            )}
            {scattered && (
              <>
                <Amount label={s.pattern.script === "spiral" ? tr("fillDialog.spacing") : tr("common.density")} value={s.pattern.density} min={1} max={200} suffix="%" onChange={(density) => setPattern({ density })} />
                <Amount label={tr("common.variation")} value={s.pattern.variation} min={0} max={100} suffix="%" onChange={(variation) => setPattern({ variation })} />
                <div className="pl-[6rem]">
                  <Button onClick={() => setPattern({ seed: (s.pattern.seed * 48271 + 11) % 2147483647 })} title={tr("fillDialog.layTheTilesOutDifferently")}>
                    {tr("fillDialog.shuffleLayout")}
                  </Button>
                </div>
              </>
            )}
            <div className="flex items-start gap-2">
              <span className={rowLabel}>{tr("common.preview")}</span>
              {spec || chosenPattern ? (
                <PatternPreview settings={s.pattern} custom={chosenPattern} />
              ) : (
                <span className="text-[10.5px] text-[var(--text-faint)]">{tr("fillDialog.thatPatternIsNoLongerIn")}</span>
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-[var(--border)] pt-2">
              <span className={rowLabel}>{tr("fillDialog.newPattern")}</span>
              <input
                aria-label={tr("fillDialog.newPatternName")}
                placeholder={hasSelection ? tr("fillDialog.nameFromTheSelection") : tr("fillDialog.nameFromTheWholeLabel")}
                value={patternName}
                onChange={(e) => setPatternName(e.target.value)}
                className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[11.5px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <Button
                disabled={defining}
                title={tr("fillDialog.editDefinePatternWhatIsVisible")}
                onClick={async () => {
                  setDefining(true);
                  const made = await onDefinePattern(patternName);
                  setDefining(false);
                  if (made) {
                    setPatternName("");
                    setPattern({ pattern: { type: "custom", id: made.id } });
                  }
                }}
              >
                {tr("fillDialog.define")}
              </Button>
            </div>
          </Fieldset>
        )}

        {contentAware && (
          <Fieldset legend={tr("fillDialog.contentAwareOptions")}>
            <Choice<ContentAwareSettings["engine"]>
              label={tr("fillDialog.engine")}
              value={s.contentAware.engine}
              options={[
                { label: tr("fillDialog.builtInPatchSynthesis"), value: "builtin" },
                { label: canAi ? tr("fillDialog.aiModelLocalServer") : tr("fillDialog.aiModelServerNotRunning"), value: "ai" },
              ]}
              onChange={(engine) => setCa({ engine })}
            />
            {aiEngine ? (
              <p className="pl-[6rem] text-[10.5px] text-[var(--text-faint)]">
                {canAi
                  ? tr("fillDialog.theRemovalModelRebuildsTheSelection")
                  : tr("fillDialog.startTheLocalAiServerGenerative")}
              </p>
            ) : (
              <>
                <Check
                  label={tr("fillDialog.colourAdaptation")}
                  title={tr("fillDialog.letPatchesShiftInBrightnessAnd")}
                  checked={s.contentAware.colorAdaptation}
                  onChange={(colorAdaptation) => setCa({ colorAdaptation })}
                />
                <Choice
                  label={tr("fillDialog.rotationAdaptation")}
                  value={s.contentAware.rotationAdaptation}
                  options={ROTATION_ADAPTATIONS.map((r) => ({ label: r.degrees ? `${r.label} (±${r.degrees}°)` : r.label, value: r.value }))}
                  onChange={(rotationAdaptation) => setCa({ rotationAdaptation })}
                />
                <div className="flex flex-wrap gap-x-4 gap-y-1 pl-[6rem]">
                  <Check label={tr("common.scale")} title={tr("fillDialog.letPatchesBeResizedToMatch")} checked={s.contentAware.scale} onChange={(scale) => setCa({ scale })} />
                  <Check label={tr("fillDialog.mirror")} title={tr("fillDialog.letPatchesBeFlippedForSymmetrical")} checked={s.contentAware.mirror} onChange={(mirror) => setCa({ mirror })} />
                  <Check
                    label={tr("common.sampleAllLayers")}
                    title={tr("fillDialog.learnFromEverythingVisibleOffOnly")}
                    checked={s.contentAware.sampleAll}
                    onChange={(sampleAll) => setCa({ sampleAll })}
                  />
                </div>
                <Choice
                  label={tr("fillDialog.samplingArea")}
                  value={s.contentAware.sampling}
                  options={[
                    { label: tr("fillDialog.aroundTheSelection"), value: "auto" },
                    { label: tr("fillDialog.wholeLabel"), value: "whole" },
                  ]}
                  onChange={(sampling) => setCa({ sampling })}
                />
                {s.contentAware.sampling === "auto" && (
                  <Amount label={tr("fillDialog.samplingMargin")} shown={tr("fillDialog.margin")} value={s.contentAware.samplingMargin} min={1} max={200} suffix="mm" onChange={(samplingMargin) => setCa({ samplingMargin })} />
                )}
                <Choice
                  label={tr("common.quality")}
                  value={s.contentAware.quality}
                  options={[
                    { label: tr("fillDialog.fast"), value: "fast" },
                    { label: tr("common.normal"), value: "normal" },
                    { label: tr("fillDialog.bestSlower"), value: "best" },
                  ]}
                  onChange={(quality) => setCa({ quality })}
                />
              </>
            )}
          </Fieldset>
        )}

        {!aiEngine && (
          <Fieldset legend={tr("common.blending")}>
            <Choice<FillBlendMode> label={tr("common.mode")} value={s.blendMode} options={FILL_BLEND_MODES} onChange={(blendMode) => set({ blendMode })} />
            <Amount label={tr("common.opacity")} value={s.opacity} min={1} max={100} suffix="%" onChange={(opacity) => set({ opacity })} />
            <div className="flex flex-wrap gap-x-4 gap-y-1 pl-[6rem]">
              <Check
                label={tr("fillDialog.preserveTransparency")}
                title={maskTarget ? tr("fillDialog.masksHaveNoTransparency") : tr("fillDialog.onlyChangePixelsThatAlreadyHave")}
                checked={!maskTarget && s.preserveTransparency}
                onChange={(preserveTransparency) => set({ preserveTransparency })}
              />
              {!maskTarget && (
                <Check label={tr("fillDialog.fillOnANewLayer")} title={tr("fillDialog.keepTheFillSeparateOnA")} checked={s.newLayer} onChange={(newLayer) => set({ newLayer })} />
              )}
            </div>
          </Fieldset>
        )}

        {path && !aiEngine && (
          <Fieldset legend={tr("fillDialog.rendering")}>
            <div className="pl-[6rem]">
              <NumberInput label={tr("common.featherRadius")} suffix="mm" value={extras.featherMm} min={0} max={50} step={0.1} allowMin onChange={(featherMm) => setExtras((x) => ({ ...x, featherMm }))} />
            </div>
            <div className="pl-[6rem]">
              <Check label={tr("common.antiAliased")} checked={extras.antiAlias} onChange={(antiAlias) => setExtras((x) => ({ ...x, antiAlias }))} />
            </div>
          </Fieldset>
        )}

        {blocked && (
          <p role="alert" className="text-[11px] text-[var(--danger,#dc2626)]">
            {blocked}
          </p>
        )}
        <div className="mt-1 flex justify-end gap-2">
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!!blocked}>
            OK
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default FillDialog;

/** Edit ▸ Define Pattern…: name the tile made from the selection (or the whole label). */
export const DefinePatternDialog = ({
  hasSelection,
  count,
  onDefine,
  onClose,
}: {
  hasSelection: boolean;
  /** Patterns defined so far, for the suggested name. */
  count: number;
  onDefine: (name: string) => void;
  onClose: () => void;
}) => {
  const [name, setName] = useState(tr("fillDialog.patternCount", { count: count + 1 }));
  return (
    <Modal title={tr("fillDialog.definePattern")} onClose={onClose} width="24rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onDefine(name);
          onClose();
        }}
      >
        <p className="text-[11px] text-[var(--text-faint)]">
          {hasSelection
            ? tr("fillDialog.whatIsVisibleInsideTheSelection")
            : tr("fillDialog.nothingIsSelectedSoTheWhole")}
        </p>
        <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-dim)]">
          {tr("common.name")}
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button type="submit" variant="primary">
            OK
          </Button>
        </div>
      </form>
    </Modal>
  );
};
