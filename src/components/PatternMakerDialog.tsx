import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Modal } from "./Dialogs";
import { Button, SegmentedControl, Select, Slider, TextInput, Toggle } from "./controls";
import type { BlendStyle, MadePattern, MirrorAxes, Offset, PatternMakerSettings, PatternSource, RepeatType } from "../lib/fill/patternMaker";
import { DEFAULT_MAKER, OFFSETS, makePattern } from "../lib/fill/patternMaker";
import { renderPattern } from "../lib/fill/patterns";
import { DEFAULT_FILL } from "../lib/fill/settings";
import { context2d } from "../lib/selection/pixels";
import { tr } from "../i18n";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";

const smallHeading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";
const hint = "text-[11px] leading-snug text-[var(--text-faint)]";

/** The preview, px. */
const PREVIEW_W = 520;
const PREVIEW_H = 380;

export type SourceKind = "selection" | "layer" | "label";

export interface PatternMakerProps {
  /** What the pattern can be made from: the selection (when there is one), a layer (named), the whole label. */
  sources: { selection: boolean; layer: { id: string; name: string } | null };
  /** Read the chosen picture. Null where it can't be read. */
  capture: (from: { kind: "selection" | "label" } | { kind: "layer"; id: string }) => Promise<PatternSource | null>;
  /** Patterns in the library, for the suggested name. */
  count: number;
  /** Save to the library (and, with `fillNow`, go on to Edit ▸ Fill with it). Whoever saves closes the dialog. */
  onSave: (name: string, made: MadePattern, fillNow: boolean) => void;
  onClose: () => void;
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <h3 className={smallHeading}>{title}</h3>
    {children}
  </div>
);

/**
 * Edit ▸ Pattern Maker…: a seamless repeating tile made from the selection,
 * a layer or the whole label — repeated as a grid, in offset (brick) rows,
 * in dropped columns (half-drop) or mirrored — with its edges blended into
 * what they meet in that repeat, and the lighting evened out if asked.
 * The preview repeats it as Edit ▸ Fill will; Save puts it in the pattern
 * library, ready for Edit ▸ Fill and the Paint Bucket.
 */
const PatternMakerDialog = ({ sources, capture, count, onSave, onClose }: PatternMakerProps) => {
  const [kind, setKind] = useState<SourceKind>(sources.selection ? "selection" : sources.layer ? "layer" : "label");
  const [source, setSource] = useState<PatternSource | null | undefined>(undefined);
  const [settings, setSettings] = useState<PatternMakerSettings>(DEFAULT_MAKER);
  const set = (patch: Partial<PatternMakerSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const [repeats, setRepeats] = useState(3);
  const [outline, setOutline] = useState(true);
  const [name, setName] = useState(tr("patternMaker.defaultName", { count: count + 1 }));
  const canvas = useRef<HTMLCanvasElement>(null);

  // The picture, read once for each source.
  const captureRef = useRef(capture);
  captureRef.current = capture;
  useEffect(() => {
    let live = true;
    setSource(undefined);
    const from = kind === "layer" && sources.layer ? { kind: "layer" as const, id: sources.layer.id } : { kind: kind === "layer" ? ("label" as const) : kind };
    void captureRef.current(from).then(
      (s) => live && setSource(s),
      () => live && setSource(null)
    );
    return () => {
      live = false;
    };
  }, [kind, sources.layer]);

  // The sliders move freely; the pattern catches up as soon as it can.
  const deferred = useDeferredValue(settings);
  const made = useMemo(() => (source ? makePattern(source, deferred) : null), [source, deferred]);

  // Repeated as Edit ▸ Fill lays a library pattern: edge to edge from the origin.
  const view = useMemo(() => {
    if (!made) return null;
    const perMm = PREVIEW_W / (made.widthMm * repeats);
    const img = renderPattern({
      width: PREVIEW_W,
      height: PREVIEW_H,
      toLabel: { a: 1 / perMm, b: 0, c: 0, d: 1 / perMm, e: 0, f: 0 },
      tile: { img: made.img, widthMm: made.widthMm, heightMm: made.heightMm, seamless: true },
      settings: { ...DEFAULT_FILL.pattern, script: "none", seamless: 0, scale: 100, angle: 0, offsetX: 0, offsetY: 0 },
      bounds: { x0: 0, y0: 0, x1: PREVIEW_W, y1: PREVIEW_H },
    });
    return { img, unitW: made.widthMm * perMm, unitH: made.heightMm * perMm };
  }, [made, repeats]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !view) return;
    const ctx = context2d(c);
    if (!ctx) return;
    const data = ctx.createImageData(PREVIEW_W, PREVIEW_H);
    data.data.set(view.img.data);
    ctx.putImageData(data, 0, 0);
  }, [view]);

  const mirrorBoth = settings.repeat === "mirror" && settings.mirror === "both";
  const sourceOptions = [
    ...(sources.selection ? [{ label: tr("patternMaker.selection"), value: "selection" as SourceKind }] : []),
    ...(sources.layer ? [{ label: tr("patternMaker.layer"), value: "layer" as SourceKind, title: sources.layer.name }] : []),
    { label: tr("patternMaker.wholeLabel"), value: "label" as SourceKind },
  ];
  const save = (fillNow: boolean) => {
    if (made) onSave(name, made, fillNow);
  };
  const mm = (v: number) => (Math.round(v * 10) / 10).toString();

  return (
    <Modal title={tr("patternMaker.title")} onClose={onClose} width="60rem">
      <div className="flex gap-5">
        {/* ---------- Preview ---------- */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="checker-bg relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)]" style={{ width: PREVIEW_W, height: PREVIEW_H }}>
            <canvas ref={canvas} width={PREVIEW_W} height={PREVIEW_H} aria-label={tr("patternMaker.preview")} className={view ? "block" : "hidden"} />
            {view && outline && (
              // One repeat unit, a unit in from the corner (the tiling starts at the corner, so one sits there whole).
              <div
                aria-hidden="true"
                data-testid="repeat-outline"
                className="pointer-events-none absolute border border-dashed border-[var(--accent)]"
                style={{
                  left: view.unitW < PREVIEW_W / 2 ? view.unitW : 0,
                  top: view.unitH < PREVIEW_H / 2 ? view.unitH : 0,
                  width: view.unitW,
                  height: view.unitH,
                  boxShadow: "0 0 0 1px rgba(255,255,255,0.6)",
                }}
              />
            )}
            {!view && (
              <p className="absolute inset-0 m-auto flex items-center justify-center text-[11px] text-[var(--text-dim)]" aria-live="polite">
                {source === undefined ? tr("patternMaker.reading") : tr("patternMaker.nothingToRead")}
              </p>
            )}
          </div>
          <div className="grid grid-cols-[1fr_auto] items-end gap-4">
            <Slider label={tr("patternMaker.repeatsAcross")} value={repeats} min={1} max={10} step={0.5} resetTo={3} onChange={setRepeats} />
            <Toggle label={tr("patternMaker.showRepeatUnit")} checked={outline} onChange={setOutline} />
          </div>
          {made && (
            <p className={hint} aria-live="polite" data-testid="unit-size">
              {tr("patternMaker.unitSize", {
                width: mm(made.widthMm),
                height: mm(made.heightMm),
                px: `${made.img.width} × ${made.img.height}`,
                tiles: made.across * made.down,
              })}
            </p>
          )}
        </div>

        {/* ---------- Settings ---------- */}
        <div className="flex max-h-[36rem] w-[19rem] shrink-0 flex-col gap-4 overflow-y-auto pr-1">
          <Group title={tr("patternMaker.makeFrom")}>
            <SegmentedControl label={tr("patternMaker.source")} value={kind} options={sourceOptions} onChange={setKind} />
            {kind === "layer" && sources.layer && <p className={hint}>{tr("patternMaker.layerNote", { name: sources.layer.name })}</p>}
            <Slider label={tr("patternMaker.spacing")} value={settings.spacing} min={0} max={200} step={5} suffix="%" resetTo={0} onChange={(spacing) => set({ spacing })} />
            <p className={hint}>{tr("patternMaker.spacingHint")}</p>
          </Group>

          <Group title={tr("patternMaker.repeat")}>
            <SegmentedControl
              label={tr("patternMaker.repeatType")}
              value={settings.repeat}
              options={[
                { label: tr("patternMaker.grid"), value: "grid" as RepeatType, title: tr("patternMaker.gridHint") },
                { label: tr("patternMaker.brick"), value: "brick" as RepeatType, title: tr("patternMaker.brickHint") },
                { label: tr("patternMaker.halfDrop"), value: "halfDrop" as RepeatType, title: tr("patternMaker.halfDropHint") },
                { label: tr("patternMaker.mirror"), value: "mirror" as RepeatType, title: tr("patternMaker.mirrorHint") },
              ]}
              onChange={(repeat) => set({ repeat })}
            />
            {(settings.repeat === "brick" || settings.repeat === "halfDrop") && (
              <Select
                label={settings.repeat === "brick" ? tr("patternMaker.rowOffset") : tr("patternMaker.columnDrop")}
                value={settings.offset}
                options={OFFSETS.map((o) => ({ label: tr("patternMaker.offsetOf", { fraction: o }), value: o as Offset }))}
                onChange={(offset) => set({ offset })}
              />
            )}
            {settings.repeat === "mirror" && (
              <SegmentedControl
                label={tr("patternMaker.mirrorAxes")}
                value={settings.mirror}
                options={[
                  { label: tr("patternMaker.mirrorAcross"), value: "across" as MirrorAxes },
                  { label: tr("patternMaker.mirrorDown"), value: "down" as MirrorAxes },
                  { label: tr("patternMaker.mirrorBoth"), value: "both" as MirrorAxes },
                ]}
                onChange={(mirror) => set({ mirror })}
              />
            )}
          </Group>

          <Group title={tr("patternMaker.edges")}>
            <Slider label={tr("patternMaker.wrapBlend")} value={settings.blend} min={0} max={50} suffix="%" resetTo={DEFAULT_MAKER.blend} onChange={(blend) => set({ blend })} />
            <p className={hint}>
              {mirrorBoth
                ? tr("patternMaker.wrapBlendMirrorBoth")
                : settings.repeat === "mirror"
                  ? tr("patternMaker.wrapBlendMirror")
                  : settings.blend === 0
                    ? tr("patternMaker.wrapBlendOff")
                    : tr("patternMaker.wrapBlendHint")}
            </p>
            {!mirrorBoth && settings.blend > 0 && (
              <SegmentedControl
                label={tr("patternMaker.blendStyle")}
                value={settings.blendStyle}
                options={[
                  { label: tr("patternMaker.blendSeam"), value: "seam" as BlendStyle, title: tr("patternMaker.blendSeamHint") },
                  { label: tr("patternMaker.blendFade"), value: "fade" as BlendStyle, title: tr("patternMaker.blendFadeHint") },
                ]}
                onChange={(blendStyle) => set({ blendStyle })}
              />
            )}
            <Toggle label={tr("patternMaker.evenLighting")} checked={settings.evenLighting} onChange={(evenLighting) => set({ evenLighting })} />
            <p className={hint}>{tr("patternMaker.evenLightingHint")}</p>
          </Group>

          <Group title={tr("patternMaker.save")}>
            <TextInput label={tr("common.name")} value={name} onChange={setName} />
            <p className={hint}>{tr("patternMaker.saveHint")}</p>
          </Group>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        <ResetToDefaults
          // How the tile repeats and blends, and how the preview shows it — not what it is made from.
          atDefaults={sameSettings(settings, DEFAULT_MAKER) && repeats === 3 && outline}
          onReset={() => {
            setSettings(DEFAULT_MAKER);
            setRepeats(3);
            setOutline(true);
          }}
        />
        <Button onClick={onClose}>{tr("common.cancel")}</Button>
        <Button disabled={!made} onClick={() => save(true)} title={tr("patternMaker.saveAndFillHint")}>
          {tr("patternMaker.saveAndFill")}
        </Button>
        <Button variant="primary" disabled={!made} onClick={() => save(false)}>
          {tr("patternMaker.saveToLibrary")}
        </Button>
      </div>
    </Modal>
  );
};

export default PatternMakerDialog;
