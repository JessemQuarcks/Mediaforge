import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Modal } from "./Dialogs";
import { Button, ColorInput, SegmentedControl, Select, Slider, TextInput, Toggle } from "./controls";
import type { HarmonyRule, HarmonySettings, WheelKind } from "../lib/color/palette";
import {
  RULES,
  clearNudges,
  defaultHarmony,
  fromWheelHue,
  harmonyColors,
  hexToWheel,
  isNudged,
  moveSwatch,
  ruleInfo,
  setRule,
  setSwatchHex,
  setWheel,
  swatchPosition,
  wheelAt,
  wheelPoint,
} from "../lib/color/palette";
import type { ExtractedColor, Pixels } from "../lib/color/extract";
import { MAX_COLORS, MIN_COLORS, colorAt, extractPalette } from "../lib/color/extract";
import { maxChroma, oklabToLinear } from "../lib/color/oklch";
import { toEncoded } from "../lib/color/spaces";
import { context2d, decodeToRgba, loadImage } from "../lib/selection/pixels";
import { tr } from "../i18n";
import { readPicture } from "../lib/pictureFiles";

const smallHeading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";
const hint = "text-[11px] leading-snug text-[var(--text-faint)]";

/** The wheel's size, CSS px. */
const WHEEL = 232;
/** The picture preview's box, CSS px. */
const PREVIEW_W = 400;
const PREVIEW_H = 270;
/** A picture opened from disk is read at most this big along its longer side. */
const FILE_PX = 900;

export type PaletteTab = "harmony" | "image";
export type PaletteSourceKind = "layer" | "selection" | "label" | "file";

export interface PaletteDialogProps {
  /** The colour a scheme starts from: the selected layer's, or the foreground colour. */
  initialColor: string;
  initialTab?: PaletteTab;
  /** What colours can be pulled from in the editor: the selection (when there is one), a layer (named), the whole label. */
  sources: { selection: boolean; layer: { id: string; name: string } | null };
  /** Read the chosen picture. Null where it can't be read. */
  capture: (from: { kind: "selection" | "label" } | { kind: "layer"; id: string }) => Promise<Pixels | null>;
  /** The library's collections, for where the colours go. */
  collections: { id: string; name: string; swatches: number }[];
  /** Put the colours in the library: an existing collection, or a new one. Whoever saves closes the dialog. */
  onSave: (into: { collectionId: string } | { newName: string }, name: string, colors: string[]) => void;
  onClose: () => void;
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <h3 className={smallHeading}>{title}</h3>
    {children}
  </div>
);

/* -------------------------------------------------------------------------
 * The wheel
 * ---------------------------------------------------------------------- */

/** The disc of every hue (round) and colourfulness (out), at one lightness. */
const paintWheel = (canvas: HTMLCanvasElement, light: number, wheel: WheelKind) => {
  const ctx = context2d(canvas);
  if (!ctx) return;
  const size = canvas.width;
  // Per hue, worked out once: its OKLCH hue and the most chroma it can have at this lightness.
  const BINS = 720;
  const okHue = new Float64Array(BINS);
  const most = new Float64Array(BINS);
  for (let i = 0; i < BINS; i += 1) {
    okHue[i] = (fromWheelHue((i * 360) / BINS, wheel) * Math.PI) / 180;
    most[i] = maxChroma(light, (okHue[i] * 180) / Math.PI);
  }
  const img = ctx.createImageData(size, size);
  const r = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5 - r) / r;
      const dy = (y + 0.5 - r) / r;
      const d = Math.hypot(dx, dy);
      if (d > 1) continue;
      const at = wheelAt(dx, dy)!;
      const bin = Math.round((at.hue / 360) * BINS) % BINS;
      const c = at.sat * most[bin];
      const lin = oklabToLinear(light, c * Math.cos(okHue[bin]), c * Math.sin(okHue[bin]));
      const k = (y * size + x) * 4;
      img.data[k] = Math.round(toEncoded(Math.min(1, Math.max(0, lin[0]))) * 255);
      img.data[k + 1] = Math.round(toEncoded(Math.min(1, Math.max(0, lin[1]))) * 255);
      img.data[k + 2] = Math.round(toEncoded(Math.min(1, Math.max(0, lin[2]))) * 255);
      // A soft rim rather than a jagged one.
      img.data[k + 3] = Math.round(255 * Math.min(1, (1 - d) * r + 0.5));
    }
  }
  ctx.putImageData(img, 0, 0);
};

interface Marker {
  hue: number;
  sat: number;
  color: string;
  label: string;
}

/**
 * The colour wheel with a marker for each swatch: drag one (or focus it and
 * use the arrow keys — left and right turn it, up and down move it out and
 * in) to move it. The disc is drawn at the selected swatch's lightness.
 */
const ColorWheel = ({
  markers,
  selected,
  light,
  wheel,
  onSelect,
  onMove,
}: {
  markers: Marker[];
  selected: number;
  light: number;
  wheel: WheelKind;
  onSelect: (i: number) => void;
  onMove: (i: number, to: { hue: number; sat: number }) => void;
}) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  // The disc follows the lightness a moment behind, so a slider dragged quickly stays smooth.
  const shownLight = useDeferredValue(Math.round(light * 100) / 100);
  useEffect(() => {
    const c = canvas.current;
    if (c) paintWheel(c, shownLight, wheel);
  }, [shownLight, wheel]);

  const at = (clientX: number, clientY: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    return wheelAt(((clientX - rect.left) / rect.width) * 2 - 1, ((clientY - rect.top) / rect.height) * 2 - 1);
  };
  const r = WHEEL / 2;
  const px = (m: { hue: number; sat: number }) => {
    // A colour a little past the rim (pure blue) is shown on it.
    const p = wheelPoint(m.hue, Math.min(1, m.sat));
    return { x: r + p.x * r, y: r + p.y * r };
  };

  return (
    <div
      ref={box}
      className="relative shrink-0 touch-none select-none"
      style={{ width: WHEEL, height: WHEEL }}
      onPointerMove={(e) => {
        if (dragging.current === null) return;
        const to = at(e.clientX, e.clientY);
        if (to) onMove(dragging.current, to);
      }}
      onPointerUp={() => (dragging.current = null)}
      onPointerCancel={() => (dragging.current = null)}
    >
      <canvas ref={canvas} width={WHEEL * 2} height={WHEEL * 2} aria-hidden="true" data-testid="palette-wheel" className="absolute inset-0 h-full w-full rounded-full" />
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0" width={WHEEL} height={WHEEL}>
        {markers.map((m, i) => {
          const p = px(m);
          return <line key={i} x1={r} y1={r} x2={p.x} y2={p.y} stroke="rgba(255,255,255,0.85)" strokeWidth={i === 0 ? 2 : 1.25} />;
        })}
      </svg>
      {markers.map((m, i) => {
        const p = px(m);
        const size = i === 0 ? 22 : 16;
        return (
          <button
            key={i}
            type="button"
            role="slider"
            aria-label={m.label}
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(m.hue)}
            aria-valuetext={tr("palette.markerValue", { hue: Math.round(m.hue), sat: Math.round(Math.min(1, m.sat) * 100), hex: m.color.toUpperCase() })}
            data-testid={`palette-marker-${i}`}
            className={`absolute rounded-full border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.45)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              selected === i ? "border-white" : "border-white/70"
            }`}
            style={{ left: p.x - size / 2, top: p.y - size / 2, width: size, height: size, backgroundColor: m.color, cursor: "grab", zIndex: selected === i ? 2 : 1 }}
            onPointerDown={(e) => {
              e.preventDefault();
              (e.currentTarget as HTMLElement).focus();
              onSelect(i);
              dragging.current = i;
              try {
                box.current?.setPointerCapture(e.pointerId);
              } catch {
                // Capture is a nicety: the drag still follows over the wheel.
              }
            }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 10 : 2;
              const moves: Record<string, { hue: number; sat: number }> = {
                ArrowLeft: { hue: m.hue - step, sat: m.sat },
                ArrowRight: { hue: m.hue + step, sat: m.sat },
                ArrowUp: { hue: m.hue, sat: Math.min(1, Math.min(1, m.sat) + step / 100) },
                ArrowDown: { hue: m.hue, sat: Math.max(0, Math.min(1, m.sat) - step / 100) },
              };
              const to = moves[e.key];
              if (!to) return;
              e.preventDefault();
              onSelect(i);
              onMove(i, { hue: ((to.hue % 360) + 360) % 360, sat: to.sat });
            }}
          />
        );
      })}
    </div>
  );
};

/* -------------------------------------------------------------------------
 * The dialog
 * ---------------------------------------------------------------------- */

/**
 * Edit ▸ Color Palette…: a set of colours that belong together, made two
 * ways — from one colour by a colour-wheel rule (complementary, analogous,
 * triadic, split complementary, square, monochromatic) whose points can be
 * nudged, or pulled out of a picture (a layer, the selection, the label, or
 * a photo from disk). Either way the colours go into the asset library as
 * swatches, in a collection of their own or one that is already there.
 */
const PaletteDialog = ({ initialColor, initialTab = "harmony", sources, capture, collections, onSave, onClose }: PaletteDialogProps) => {
  const [tab, setTab] = useState<PaletteTab>(initialTab);
  const [selected, setSelected] = useState(0);

  /* ---------- from a colour ---------- */
  const [harmony, setHarmony] = useState<HarmonySettings>(() => defaultHarmony(/^#[0-9a-f]{6}$/i.test(initialColor) ? initialColor : undefined));
  const schemeColors = useMemo(() => harmonyColors(harmony), [harmony]);
  const rule = ruleInfo(harmony.rule);

  /* ---------- from a picture ---------- */
  const [sourceKind, setSourceKind] = useState<PaletteSourceKind>(sources.layer ? "layer" : sources.selection ? "selection" : "label");
  const [file, setFile] = useState<{ name: string; img: Pixels } | null>(null);
  const [picture, setPicture] = useState<Pixels | null | undefined>(undefined);
  const [count, setCount] = useState(5);
  const [vivid, setVivid] = useState(false);
  /** Colours picked by hand from the picture, by place in the palette. */
  const [picked, setPicked] = useState<Record<number, string>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement>(null);

  // The picture, read once for each source (and only once the tab is open: reading the label takes a moment).
  const captureRef = useRef(capture);
  captureRef.current = capture;
  useEffect(() => {
    if (tab !== "image") return;
    if (sourceKind === "file") {
      setPicture(file?.img ?? null);
      return;
    }
    let live = true;
    setPicture(undefined);
    const from = sourceKind === "layer" && sources.layer ? { kind: "layer" as const, id: sources.layer.id } : { kind: sourceKind === "selection" ? ("selection" as const) : ("label" as const) };
    void captureRef.current(from).then(
      (img) => live && setPicture(img),
      () => live && setPicture(null)
    );
    return () => {
      live = false;
    };
  }, [tab, sourceKind, file, sources.layer]);

  // One object per setting, so the colours are worked out again only when a setting changes.
  const options = useMemo(() => ({ count, vivid }), [count, vivid]);
  const extractOpts = useDeferredValue(options);
  const extracted = useMemo<ExtractedColor[]>(() => (picture ? extractPalette(picture, extractOpts) : []), [picture, extractOpts]);
  // A new picture or a new count starts from what the picture gives.
  useEffect(() => setPicked({}), [picture, extractOpts]);
  const imageColors = extracted.map((e, i) => picked[i] ?? e.color);

  // The picture, fitted to the preview.
  const fit = picture ? Math.min(PREVIEW_W / picture.width, PREVIEW_H / picture.height) : 1;
  useEffect(() => {
    const c = previewCanvas.current;
    if (!c || !picture) return;
    const ctx = context2d(c);
    if (!ctx) return;
    const full = document.createElement("canvas");
    full.width = picture.width;
    full.height = picture.height;
    const fctx = context2d(full);
    if (!fctx) return;
    const data = fctx.createImageData(picture.width, picture.height);
    data.data.set(picture.data);
    fctx.putImageData(data, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(full, 0, 0, c.width, c.height);
  }, [picture, fit]);

  /** Why the last picture opened couldn't be used (the one before it stays). */
  const [fileError, setFileError] = useState<string | null>(null);
  const openFile = async (f: File) => {
    setFileError(null);
    // Checked whole and readable first: a damaged or unsupported file is refused, and the picture already open stays.
    try {
      await readPicture(f);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : tr("palette.couldntReadThatPicture", { name: f.name }));
      return;
    }
    const url = URL.createObjectURL(f);
    try {
      const probe = await loadImage(url);
      if (!probe || !probe.naturalWidth) throw new Error("unreadable");
      const scale = Math.min(1, FILE_PX / Math.max(probe.naturalWidth, probe.naturalHeight));
      const img = await decodeToRgba(url, Math.max(1, Math.round(probe.naturalWidth * scale)), Math.max(1, Math.round(probe.naturalHeight * scale)));
      if (!img) throw new Error("unreadable");
      setFile({ name: f.name.replace(/\.[^.]+$/, ""), img });
      setSourceKind("file");
    } catch {
      setFileError(tr("palette.couldntReadThatPicture", { name: f.name }));
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  /* ---------- both ---------- */
  const colors = tab === "harmony" ? schemeColors : imageColors;
  const sel = Math.min(selected, Math.max(0, colors.length - 1));
  useEffect(() => {
    if (selected !== sel) setSelected(sel);
  }, [selected, sel]);

  const sourceName =
    sourceKind === "file" ? file?.name ?? "" : sourceKind === "layer" && sources.layer ? sources.layer.name : sourceKind === "selection" ? tr("palette.selection") : tr("palette.wholeLabel");
  const suggested = tab === "harmony" ? tr("palette.harmonyName", { rule: rule.label, hex: schemeColors[0].toUpperCase() }) : tr("palette.imageName", { name: sourceName });
  const [ownName, setOwnName] = useState<string | null>(null);
  const name = ownName ?? suggested;
  const [into, setInto] = useState<string>("new");
  const target = collections.find((c) => c.id === into) ?? null;

  const save = () => {
    if (!colors.length) return;
    onSave(target ? { collectionId: target.id } : { newName: name }, name, colors);
  };

  const position = swatchPosition(harmony, sel);
  const markers: Marker[] = schemeColors.map((color, i) => {
    const p = swatchPosition(harmony, i);
    return { hue: p.hue, sat: p.sat, color, label: i === 0 ? tr("palette.baseMarker") : tr("palette.marker", { n: i + 1 }) };
  });

  const sourceOptions = [
    ...(sources.layer ? [{ label: tr("palette.layer"), value: "layer" as PaletteSourceKind, title: sources.layer.name }] : []),
    ...(sources.selection ? [{ label: tr("palette.selection"), value: "selection" as PaletteSourceKind }] : []),
    { label: tr("palette.wholeLabel"), value: "label" as PaletteSourceKind },
    ...(file ? [{ label: tr("palette.picture"), value: "file" as PaletteSourceKind, title: file.name }] : []),
  ];

  return (
    <Modal title={tr("palette.title")} onClose={onClose} width="52rem">
      <div className="flex flex-col gap-4">
        <SegmentedControl
          label={tr("palette.make")}
          value={tab}
          options={[
            { label: tr("palette.fromColour"), value: "harmony" as const, title: tr("palette.fromColourTitle") },
            { label: tr("palette.fromImage"), value: "image" as const, title: tr("palette.fromImageTitle") },
          ]}
          onChange={(next) => {
            setTab(next);
            setSelected(0);
          }}
        />

        {tab === "harmony" ? (
          <div className="flex gap-5">
            <div className="flex flex-col items-center gap-2">
              <ColorWheel
                markers={markers}
                selected={sel}
                light={position.light}
                wheel={harmony.wheel}
                onSelect={setSelected}
                onMove={(i, to) => setHarmony((h) => moveSwatch(h, i, to))}
              />
              <p className={`${hint} max-w-[232px] text-center`}>{tr("palette.wheelHint")}</p>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <ColorInput label={tr("palette.baseColour")} value={schemeColors[0]} onChange={(hex) => /^#[0-9a-f]{6}$/i.test(hex) && setHarmony((h) => setSwatchHex(h, 0, hex))} />
              <div className="grid grid-cols-2 gap-2">
                <Select label={tr("palette.rule")} value={harmony.rule} options={RULES.map((r) => ({ label: r.label, value: r.rule }))} onChange={(next: HarmonyRule) => setHarmony((h) => setRule(h, next))} />
                <Select
                  label={tr("palette.wheel")}
                  value={harmony.wheel}
                  options={[
                    { label: tr("palette.wheelArtist"), value: "artist" as WheelKind },
                    { label: tr("palette.wheelLight"), value: "light" as WheelKind },
                  ]}
                  onChange={(next: WheelKind) => setHarmony((h) => setWheel(h, next))}
                />
              </div>
              {rule.spread && (
                <Slider
                  label={tr("palette.spread")}
                  suffix="°"
                  min={rule.spread.min}
                  max={rule.spread.max}
                  value={harmony.spread}
                  resetTo={rule.spread.initial}
                  onChange={(spread) => setHarmony((h) => ({ ...h, spread }))}
                />
              )}
              <Group title={sel === 0 ? tr("palette.selectedBase") : tr("palette.selectedN", { n: sel + 1 })}>
                <ColorInput label={tr("palette.colour")} value={schemeColors[sel]} onChange={(hex) => /^#[0-9a-f]{6}$/i.test(hex) && setHarmony((h) => setSwatchHex(h, sel, hex))} />
                <Slider
                  label={tr("palette.lightness")}
                  suffix="%"
                  min={2}
                  max={99}
                  value={Math.round(position.light * 100)}
                  onChange={(l) => setHarmony((h) => moveSwatch(h, sel, { light: l / 100 }))}
                />
                {isNudged(harmony) && (
                  <Button onClick={() => setHarmony(clearNudges)} title={tr("palette.resetNudgesTitle")}>
                    {tr("palette.resetNudges")}
                  </Button>
                )}
                {harmony.base.sat < 0.03 && <p className={hint}>{tr("palette.greyHint")}</p>}
              </Group>
            </div>
          </div>
        ) : (
          <div className="flex gap-5">
            <div className="flex flex-col gap-2">
              <div className="checker-bg relative flex items-center justify-center overflow-hidden rounded-[var(--radius)] border border-[var(--border)]" style={{ width: PREVIEW_W, height: PREVIEW_H }}>
                {picture ? (
                  <div className="relative" style={{ width: Math.round(picture.width * fit), height: Math.round(picture.height * fit) }}>
                    <canvas
                      ref={previewCanvas}
                      width={Math.max(1, Math.round(picture.width * fit))}
                      height={Math.max(1, Math.round(picture.height * fit))}
                      aria-label={tr("palette.picturePreview")}
                      data-testid="palette-picture"
                      className="block cursor-crosshair"
                      onClick={(e) => {
                        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        const scale = rect.width ? picture.width / rect.width : 1 / fit;
                        const color = colorAt(picture, (e.clientX - rect.left) * scale, (e.clientY - rect.top) * scale, 2);
                        if (color && sel < extracted.length) setPicked((p) => ({ ...p, [sel]: color }));
                      }}
                    />
                    {extracted.map((e, i) =>
                      picked[i] ? null : (
                        <span
                          key={i}
                          aria-hidden="true"
                          data-testid="palette-spot"
                          className={`pointer-events-none absolute flex items-center justify-center rounded-full border-2 text-[9px] font-bold text-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)] ${i === sel ? "border-white" : "border-white/70"}`}
                          style={{ left: e.x * fit - 8, top: e.y * fit - 8, width: 16, height: 16, backgroundColor: e.color }}
                        >
                          <span style={{ textShadow: "0 0 2px #000" }}>{i + 1}</span>
                        </span>
                      )
                    )}
                  </div>
                ) : (
                  <p className="px-6 text-center text-[11px] text-[var(--text-dim)]" aria-live="polite">
                    {picture === undefined ? tr("palette.reading") : tr("palette.nothingToRead")}
                  </p>
                )}
              </div>
              <p className={`${hint} max-w-[400px]`}>{tr("palette.pickHint")}</p>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <SegmentedControl label={tr("palette.source")} value={sourceKind} options={sourceOptions} onChange={setSourceKind} />
              <Button onClick={() => fileInput.current?.click()} title={tr("palette.openPictureTitle")}>
                {tr("palette.openPicture")}
              </Button>
              {fileError && (
                <p role="alert" className="text-[11px] leading-snug text-[var(--danger)]">
                  {fileError}
                </p>
              )}
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                hidden
                data-testid="palette-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void openFile(f);
                }}
              />
              <Slider label={tr("palette.count")} min={MIN_COLORS} max={MAX_COLORS} value={count} resetTo={5} onChange={setCount} />
              <Toggle label={tr("palette.vivid")} checked={vivid} onChange={setVivid} />
              <p className={hint}>{tr("palette.vividHint")}</p>
              {colors.length > 0 && (
                <Group title={tr("palette.selectedN", { n: sel + 1 })}>
                  <ColorInput
                    label={tr("palette.colour")}
                    value={colors[sel]}
                    onChange={(hex) => /^#[0-9a-f]{6}$/i.test(hex) && setPicked((p) => ({ ...p, [sel]: hex.toLowerCase() }))}
                  />
                  <Button
                    onClick={() => {
                      setHarmony((h) => ({ ...h, base: hexToWheel(colors[sel], h.wheel, h.base.hue) ?? h.base, nudges: [] }));
                      setTab("harmony");
                      setSelected(0);
                    }}
                    title={tr("palette.useAsBaseTitle")}
                  >
                    {tr("palette.useAsBase")}
                  </Button>
                </Group>
              )}
            </div>
          </div>
        )}

        {/* ---------- the palette ---------- */}
        <div role="radiogroup" aria-label={tr("palette.colours")} className="flex gap-2" data-testid="palette-swatches">
          {colors.map((c, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={i === sel}
              aria-label={i === 0 && tab === "harmony" ? tr("palette.swatchBase", { n: i + 1, hex: c.toUpperCase() }) : tr("palette.swatch", { n: i + 1, hex: c.toUpperCase() })}
              onClick={() => setSelected(i)}
              className={`flex min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--radius)] border text-left transition-shadow ${
                i === sel ? "border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : "border-[var(--border)] hover:border-[var(--border-strong)]"
              }`}
            >
              <span aria-hidden="true" className="block h-12 w-full" style={{ backgroundColor: c }} />
              <span className="flex items-baseline justify-between gap-1 px-1.5 py-1">
                <span className="font-mono text-[11px] uppercase text-[var(--text)]">{c}</span>
                {tab === "image" && extracted[i] && <span className="text-[10px] text-[var(--text-faint)]">{Math.max(1, Math.round(extracted[i].share * 100))}%</span>}
              </span>
            </button>
          ))}
          {colors.length === 0 && <p className={hint}>{tr("palette.noColours")}</p>}
        </div>

        {/* ---------- into the library ---------- */}
        <div className="grid grid-cols-2 gap-2">
          <TextInput label={tr("palette.name")} value={name} onChange={(v) => setOwnName(v)} />
          <Select
            label={tr("palette.addTo")}
            value={into}
            options={[{ label: tr("palette.newCollection"), value: "new" }, ...collections.map((c) => ({ label: tr("palette.collectionCount", { name: c.name, count: c.swatches }), value: c.id }))]}
            onChange={setInto}
          />
        </div>
        <p className={hint}>{target ? tr("palette.intoExisting", { name: target.name }) : tr("palette.intoNew")}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button variant="primary" disabled={colors.length === 0} onClick={save}>
            {tr("palette.add", { count: colors.length })}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default PaletteDialog;
