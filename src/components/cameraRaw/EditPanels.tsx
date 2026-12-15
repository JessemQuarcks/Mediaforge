/**
 * Camera Raw ▸ Edit: Profile, Basic, Curve, Color Mixer (B&W Mix), Point
 * Color and Color Grading. The rest of the panels are in MorePanels.tsx.
 */
import { useState } from "react";
import type { CameraRawBands, CameraRawCurvePoint, CameraRawGradeWheel, CameraRawHue, CameraRawPointColor } from "../../types";
import { CAMERA_RAW_HUES, CAMERA_RAW_LIMITS, CAMERA_RAW_PROFILE_GROUPS, CAMERA_RAW_PROFILES, cameraRawProfile, CURVE_LINEAR, panelChanged, resetPanel } from "../../lib/filters/cameraRaw";
import { autoTone, autoWhiteBalance } from "../../lib/filters/cameraRawRender";
import type { CameraRawPanel } from "../../lib/filters/cameraRaw";
import { Button, SegmentedControl, Select } from "../controls";
import type { PanelCtx } from "./context";
import { ColorWheel } from "./ColorWheel";
import { ParametricGraph, PointCurveEditor } from "./CurveEditor";
import { Check, CRSlider, DropperIcon, Group, Hint, Panel, PickButton, TatIcon } from "./ui";
import { GRAY_TRACK, hsl, hueTrack, lumTrack, parametricTable, RAINBOW, rgbCss, rgbToHsl, satTrack, TEMP_TRACK, TINT_TRACK } from "./util";
import type { S, TatTarget } from "./util";
import { tr } from "../../i18n";

export interface PanelProps {
  ctx: PanelCtx;
  open: boolean;
  onToggle: () => void;
}

/** A panel wired to its changed dot, reset and eye. */
export const EditPanel = ({ ctx, panel, title, open, onToggle, children, actions }: PanelProps & { panel: CameraRawPanel; title: string; children: React.ReactNode; actions?: React.ReactNode }) => (
  <Panel
    title={title}
    open={open}
    onToggle={onToggle}
    changed={panelChanged(ctx.s, panel)}
    onReset={() => ctx.edit((c) => resetPanel(c, panel), "step")}
    onHold={(held) => ctx.hold(held ? panel : null)}
    actions={actions}
  >
    {children}
  </Panel>
);

const BASIC = CAMERA_RAW_LIMITS.basic;

/* ---------- Profile ---------- */

export const ProfilePanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const [browse, setBrowse] = useState(false);
  const profile = cameraRawProfile(s.profile.id);
  const pick = (id: string) => {
    const p = cameraRawProfile(id);
    edit((c) => ({ ...c, profile: { id: p.id, amount: c.profile.id === p.id ? c.profile.amount : 100 }, treatment: p.mono ? "bw" : "color" }), "step");
  };
  const treat = (t: S["treatment"]) =>
    edit((c) => {
      const mono = !!cameraRawProfile(c.profile.id).mono;
      // Black & White on a colour profile switches to Monochrome, and back, as Camera Raw does.
      if (t === "bw" && !mono) return { ...c, treatment: "bw", profile: { id: "monochrome", amount: 100 } };
      if (t === "color" && mono) return { ...c, treatment: "color", profile: { id: "color", amount: 100 } };
      return { ...c, treatment: t };
    }, "step");
  return (
    <EditPanel {...props} panel="profile" title={tr("common.profile")}>
      <SegmentedControl<S["treatment"]>
        label={tr("cameraRaw.editPanels.treatment")}
        value={s.treatment}
        onChange={treat}
        options={[
          { label: tr("common.color"), value: "color" },
          { label: tr("common.blackWhite"), value: "bw" },
        ]}
      />
      <label className="flex flex-col gap-1 text-[11px] text-[var(--text-dim)]">
        {tr("common.profile")}
        <select
          aria-label={tr("common.profile")}
          value={profile.id}
          onChange={(e) => pick(e.target.value)}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[11px] text-[var(--text)]"
        >
          {CAMERA_RAW_PROFILE_GROUPS.map((g) => (
            <optgroup key={g.group} label={g.label}>
              {CAMERA_RAW_PROFILES.filter((p) => p.group === g.group).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <Hint>{profile.description}</Hint>
      <Button variant="ghost" onClick={() => setBrowse((b) => !b)}>
        {browse ? tr("cameraRaw.editPanels.closeProfileBrowser") : tr("cameraRaw.editPanels.browseProfiles")}
      </Button>
      {browse && (
        <div className="flex flex-col gap-2" aria-label={tr("cameraRaw.editPanels.profileBrowser")} role="group">
          {CAMERA_RAW_PROFILE_GROUPS.map((g) => (
            <div key={g.group} className="flex flex-col gap-1">
              <h4 className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">{g.label}</h4>
              <div className="grid grid-cols-2 gap-1">
                {CAMERA_RAW_PROFILES.filter((p) => p.group === g.group).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={p.id === profile.id}
                    title={p.description}
                    onClick={() => pick(p.id)}
                    className={`rounded border px-1.5 py-1 text-left text-[10.5px] ${
                      p.id === profile.id ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]" : "border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)]"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {profile.group !== "basic" && (
        <CRSlider
          label={tr("common.amount")}
          value={s.profile.amount}
          {...CAMERA_RAW_LIMITS.profileAmount}
          resetTo={100}
          onChange={(amount) => edit((c) => ({ ...c, profile: { ...c.profile, amount } }))}
          onActive={(on) => ctx.setActiveSlider(on ? "profileAmount" : null)}
        />
      )}
    </EditPanel>
  );
};

/* ---------- Basic ---------- */

export const BasicPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const b = s.basic;
  const set = (key: keyof S["basic"]) => (v: number) =>
    edit((c) => ({ ...c, basic: { ...c.basic, [key]: v, ...(key === "temperature" || key === "tint" ? { whiteBalance: "custom" as const } : {}) } }));
  const slider = (key: Exclude<keyof S["basic"], "whiteBalance">, label: string, track?: string) => (
    <CRSlider
      key={key}
      label={label}
      value={b[key]}
      {...(key === "exposure" ? CAMERA_RAW_LIMITS.exposure : key === "temperature" ? CAMERA_RAW_LIMITS.temperature : key === "tint" ? CAMERA_RAW_LIMITS.tint : BASIC)}
      resetTo={0}
      signed
      track={track}
      onChange={set(key)}
      onActive={(on) => ctx.setActiveSlider(on ? key : null)}
    />
  );
  const auto = () => {
    const img = ctx.analysis();
    if (!img) return ctx.notify(tr("cameraRaw.editPanels.thePictureIsStillLoading"));
    const found = autoTone(img) ?? {};
    edit((c) => ({ ...c, basic: { ...c.basic, ...found } }), "step");
    ctx.notify(Object.keys(found).length ? tr("cameraRaw.editPanels.autoToneApplied") : tr("cameraRaw.editPanels.autoFoundNothingToChange"));
  };
  const wb = (mode: S["basic"]["whiteBalance"]) => {
    if (mode === "auto") {
      const img = ctx.analysis();
      const found = img ? autoWhiteBalance(img) : { temperature: 0, tint: 0 };
      edit((c) => ({ ...c, basic: { ...c.basic, whiteBalance: "auto", ...found } }), "step");
    } else if (mode === "asShot") edit((c) => ({ ...c, basic: { ...c.basic, whiteBalance: "asShot", temperature: 0, tint: 0 } }), "step");
    else edit((c) => ({ ...c, basic: { ...c.basic, whiteBalance: "custom" } }), "step");
  };
  return (
    <EditPanel {...props} panel="basic" title={tr("common.basic")}>
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Select<S["basic"]["whiteBalance"]>
            label={tr("cameraRaw.editPanels.whiteBalance")}
            value={b.whiteBalance}
            onChange={wb}
            options={[
              { label: tr("cameraRaw.editPanels.asShot"), value: "asShot" },
              { label: tr("common.auto"), value: "auto" },
              { label: tr("common.custom"), value: "custom" },
            ]}
          />
        </div>
        <PickButton label={tr("cameraRaw.editPanels.whiteBalanceToolI")} pressed={ctx.picker?.kind === "wb"} onClick={() => ctx.togglePicker({ kind: "wb" })} title={tr("cameraRaw.editPanels.whiteBalanceToolIClickSomething")}>
          <DropperIcon />
        </PickButton>
      </div>
      {slider("temperature", tr("cameraRaw.editPanels.temperature"), TEMP_TRACK)}
      {slider("tint", tr("common.tint"), TINT_TRACK)}
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">{tr("cameraRaw.editPanels.tone")}</span>
        <Button variant="ghost" onClick={auto} title={tr("cameraRaw.editPanels.setExposureContrastAndTonesFor")}>
          {tr("common.auto")}
        </Button>
      </div>
      {slider("exposure", tr("common.exposure"), GRAY_TRACK)}
      {slider("contrast", tr("common.contrast"))}
      {slider("highlights", tr("common.highlights"))}
      {slider("shadows", tr("common.shadows"))}
      {slider("whites", tr("common.whites"))}
      {slider("blacks", tr("common.blacks"))}
      <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">{tr("cameraRaw.editPanels.presence")}</span>
      {slider("texture", tr("common.texture"))}
      {slider("clarity", tr("cameraRaw.editPanels.clarity"))}
      {slider("dehaze", tr("cameraRaw.editPanels.dehaze"))}
      {slider("vibrance", tr("common.vibrance"), "linear-gradient(to right, #888, #e0a030)")}
      {slider("saturation", tr("common.saturation"), "linear-gradient(to right, #888, #e04040)")}
    </EditPanel>
  );
};

/* ---------- Curve ---------- */

type CurveView = "parametric" | "rgb" | "red" | "green" | "blue";
const CURVE_VIEWS: { id: CurveView; label: string; color: string }[] = [
  { id: "parametric", get label() { return tr("cameraRaw.editPanels.parametric"); }, color: "#ddd" },
  { id: "rgb", label: "RGB", color: "#eee" },
  { id: "red", get label() { return tr("common.red"); }, color: "#ff5050" },
  { id: "green", get label() { return tr("common.green"); }, color: "#50d050" },
  { id: "blue", get label() { return tr("common.blue"); }, color: "#5080ff" },
];

const TatButton = ({ ctx, target, label = tr("cameraRaw.editPanels.targetedAdjustmentToolT") }: { ctx: PanelCtx; target: TatTarget; label?: string }) => (
  <PickButton
    label={label}
    pressed={ctx.picker?.kind === "tat" && ctx.picker.target === target}
    onClick={() => ctx.togglePicker({ kind: "tat", target })}
    title={tr("cameraRaw.editPanels.labelDragUpOrDownOn", { label, isParametric: target === "parametric" })}
  >
    <TatIcon />
  </PickButton>
);

export const CurvePanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const [view, setView] = useState<CurveView>("parametric");
  const c = s.curve;
  const p = c.parametric;
  const setP = (key: "highlights" | "lights" | "darks" | "shadows") => (v: number) => edit((cur) => ({ ...cur, curve: { ...cur.curve, parametric: { ...cur.curve.parametric, [key]: v } } }));
  const setPoints = (ch: Exclude<CurveView, "parametric">) => (points: CameraRawCurvePoint[], mode: "step" | "live") =>
    edit((cur) => ({ ...cur, curve: { ...cur.curve, [ch]: points } }), mode);
  const info = CURVE_VIEWS.find((v) => v.id === view)!;
  return (
    <EditPanel {...props} panel="curve" title={tr("common.curve")}>
      <div role="group" aria-label={tr("cameraRaw.editPanels.curveChannel")} className="flex gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
        {CURVE_VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={view === v.id}
            onClick={() => setView(v.id)}
            className={`flex-1 rounded-[5px] px-1 py-1 text-[10.5px] font-medium ${view === v.id ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"}`}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === "parametric" ? (
        <>
          <div className="flex items-center justify-between">
            <Hint>{tr("cameraRaw.editPanels.dragTheTrianglesToMoveWhere")}</Hint>
            <TatButton ctx={ctx} target="parametric" />
          </div>
          <ParametricGraph
            table={parametricTable(p)}
            splits={p.splits}
            hist={ctx.hist}
            onSplits={(splits, mode) => edit((cur) => ({ ...cur, curve: { ...cur.curve, parametric: { ...cur.curve.parametric, splits } } }), mode)}
          />
          <CRSlider label={tr("common.highlights")} value={p.highlights} {...BASIC} resetTo={0} signed onChange={setP("highlights")} />
          <CRSlider label={tr("cameraRaw.editPanels.lights")} value={p.lights} {...BASIC} resetTo={0} signed onChange={setP("lights")} />
          <CRSlider label={tr("cameraRaw.editPanels.darks")} value={p.darks} {...BASIC} resetTo={0} signed onChange={setP("darks")} />
          <CRSlider label={tr("common.shadows")} value={p.shadows} {...BASIC} resetTo={0} signed onChange={setP("shadows")} />
        </>
      ) : (
        <>
          <PointCurveEditor label={tr("cameraRaw.editPanels.labelCurve", { label: info.label })} points={c[view]} color={info.color} hist={ctx.hist} onChange={setPoints(view)} />
          <Button variant="ghost" onClick={() => edit((cur) => ({ ...cur, curve: { ...cur.curve, [view]: CURVE_LINEAR } }), "step")}>
            {tr("cameraRaw.editPanels.resetLabelCurve", { label: info.label })}
          </Button>
        </>
      )}
      <CRSlider
        label={tr("cameraRaw.editPanels.refineSaturation")}
        value={c.refineSaturation}
        {...CAMERA_RAW_LIMITS.refineSaturation}
        resetTo={100}
        onChange={(refineSaturation) => edit((cur) => ({ ...cur, curve: { ...cur.curve, refineSaturation } }))}
      />
    </EditPanel>
  );
};

/* ---------- Color Mixer / B&W Mix ---------- */

type MixKey = "hue" | "saturation" | "luminance";
const MIX_TABS: { id: MixKey | "all"; label: string }[] = [
  { id: "hue", get label() { return tr("common.hue"); } },
  { id: "saturation", get label() { return tr("common.saturation"); } },
  { id: "luminance", get label() { return tr("cameraRaw.editPanels.luminance"); } },
  { id: "all", get label() { return tr("common.all"); } },
];
const trackFor = (key: MixKey | "bw", hue: number) => (key === "hue" ? hueTrack(hue) : key === "saturation" ? satTrack(hue) : lumTrack(hue));

export const MixerPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const [tab, setTab] = useState<MixKey | "all">("hue");
  const [color, setColor] = useState<CameraRawHue>("red");
  const m = s.mixer;
  const bw = s.treatment === "bw";
  const setBand = (key: MixKey | "bw", band: CameraRawHue) => (v: number) => edit((c) => ({ ...c, mixer: { ...c.mixer, [key]: { ...c.mixer[key], [band]: v } as CameraRawBands } }));
  const bands = (key: MixKey | "bw", labelPrefix = "") =>
    CAMERA_RAW_HUES.map((h) => (
      <CRSlider key={h.key} label={`${labelPrefix}${h.label}`} value={m[key][h.key]} {...CAMERA_RAW_LIMITS.band} resetTo={0} signed track={trackFor(key, h.hue)} onChange={setBand(key, h.key)} />
    ));
  if (bw)
    return (
      <EditPanel {...props} panel="mixer" title={tr("cameraRaw.editPanels.bWMix")}>
        <div className="flex items-center justify-between">
          <Hint>{tr("cameraRaw.editPanels.howLightEachColourTurnsIn")}</Hint>
          <TatButton ctx={ctx} target="bw" />
        </div>
        {bands("bw")}
      </EditPanel>
    );
  const tatTarget: TatTarget = tab === "all" ? "hue" : tab;
  const hueDef = CAMERA_RAW_HUES.find((h) => h.key === color)!;
  return (
    <EditPanel {...props} panel="mixer" title={tr("cameraRaw.editPanels.colorMixer")}>
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <SegmentedControl<S["mixer"]["mode"]>
            label={tr("cameraRaw.editPanels.adjust")}
            value={m.mode}
            onChange={(mode) => edit((c) => ({ ...c, mixer: { ...c.mixer, mode } }), "step")}
            options={[
              { label: "HSL", value: "hsl" },
              { label: tr("common.color"), value: "color" },
            ]}
          />
        </div>
        <TatButton ctx={ctx} target={m.mode === "hsl" ? tatTarget : "hue"} />
      </div>
      {m.mode === "hsl" ? (
        <>
          <div role="tablist" aria-label={tr("cameraRaw.editPanels.colorMixer")} className="flex gap-0.5 border-b border-[var(--border)]">
            {MIX_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`-mb-px border-b-2 px-2 py-1 text-[11px] ${tab === t.id ? "border-[var(--accent)] text-[var(--text)]" : "border-transparent text-[var(--text-dim)] hover:text-[var(--text)]"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab === "all" ? (
            (["hue", "saturation", "luminance"] as MixKey[]).map((k) => (
              <Group key={k} label={MIX_TABS.find((t) => t.id === k)!.label}>
                {bands(k)}
              </Group>
            ))
          ) : (
            <Group label={MIX_TABS.find((t) => t.id === tab)!.label} hideLabel>
              {bands(tab)}
            </Group>
          )}
        </>
      ) : (
        <>
          <div role="group" aria-label={tr("common.color")} className="flex justify-between">
            {CAMERA_RAW_HUES.map((h) => (
              <button
                key={h.key}
                type="button"
                aria-label={h.label}
                aria-pressed={color === h.key}
                title={h.label}
                onClick={() => setColor(h.key)}
                className={`h-5 w-5 rounded-full border-2 ${color === h.key ? "border-white" : "border-transparent"}`}
                style={{ background: h.swatch }}
              />
            ))}
          </div>
          <CRSlider label={tr("common.hue")} value={m.hue[color]} {...CAMERA_RAW_LIMITS.band} resetTo={0} signed track={hueTrack(hueDef.hue)} onChange={setBand("hue", color)} />
          <CRSlider label={tr("common.saturation")} value={m.saturation[color]} {...CAMERA_RAW_LIMITS.band} resetTo={0} signed track={satTrack(hueDef.hue)} onChange={setBand("saturation", color)} />
          <CRSlider label={tr("cameraRaw.editPanels.luminance")} value={m.luminance[color]} {...CAMERA_RAW_LIMITS.band} resetTo={0} signed track={lumTrack(hueDef.hue)} onChange={setBand("luminance", color)} />
        </>
      )}
    </EditPanel>
  );
};

/* ---------- Point Color ---------- */

export const PointColorPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const list = s.pointColor;
  const sel = list.find((p) => p.id === ctx.pointSel) ?? list[list.length - 1] ?? null;
  const set = (key: keyof Omit<CameraRawPointColor, "id" | "r" | "g" | "b">) => (v: number) =>
    edit((c) => ({ ...c, pointColor: c.pointColor.map((p) => (p.id === sel?.id ? { ...p, [key]: v } : p)) }));
  const h = sel ? rgbToHsl(sel.r, sel.g, sel.b).h : 0;
  return (
    <EditPanel {...props} panel="pointColor" title={tr("cameraRaw.editPanels.pointColor")}>
      <div className="flex items-center gap-2">
        <PickButton
          label={tr("cameraRaw.editPanels.sampleAColor")}
          pressed={ctx.picker?.kind === "pointColor"}
          disabled={list.length >= CAMERA_RAW_LIMITS.pointColors && ctx.picker?.kind !== "pointColor"}
          onClick={() => ctx.togglePicker({ kind: "pointColor" })}
          title={tr("cameraRaw.editPanels.clickThePictureToSampleA")}
        >
          <DropperIcon />
        </PickButton>
        <div role="group" aria-label={tr("cameraRaw.editPanels.swatches")} className="flex flex-wrap gap-1">
          {list.map((p, i) => (
            <button
              key={p.id}
              type="button"
              aria-label={tr("cameraRaw.editPanels.swatchI", { i: i + 1 })}
              aria-pressed={sel?.id === p.id}
              onClick={() => ctx.setPointSel(p.id)}
              className={`h-5 w-5 rounded border-2 ${sel?.id === p.id ? "border-white" : "border-transparent"}`}
              style={{ background: rgbCss(p) }}
            />
          ))}
        </div>
      </div>
      {!sel ? (
        <Hint>{tr("cameraRaw.editPanels.pickTheEyedropperAndClickA", { pointColors: CAMERA_RAW_LIMITS.pointColors })}</Hint>
      ) : (
        <>
          <CRSlider label={tr("cameraRaw.editPanels.hueShift")} value={sel.hueShift} {...CAMERA_RAW_LIMITS.signed} resetTo={0} signed track={hueTrack(h)} onChange={set("hueShift")} />
          <CRSlider label={tr("cameraRaw.editPanels.satShift")} value={sel.satShift} {...CAMERA_RAW_LIMITS.signed} resetTo={0} signed track={satTrack(h)} onChange={set("satShift")} />
          <CRSlider label={tr("cameraRaw.editPanels.lumShift")} value={sel.lumShift} {...CAMERA_RAW_LIMITS.signed} resetTo={0} signed track={lumTrack(h)} onChange={set("lumShift")} />
          <CRSlider label={tr("cameraRaw.editPanels.variance")} value={sel.variance} {...CAMERA_RAW_LIMITS.signed} resetTo={0} signed onChange={set("variance")} />
          <Group label={tr("common.range")}>
            <CRSlider label={tr("cameraRaw.editPanels.hueRange")} value={sel.hueRange} {...CAMERA_RAW_LIMITS.percent} resetTo={50} onChange={set("hueRange")} />
            <CRSlider label={tr("cameraRaw.editPanels.satRange")} value={sel.satRange} {...CAMERA_RAW_LIMITS.percent} resetTo={50} onChange={set("satRange")} />
            <CRSlider label={tr("cameraRaw.editPanels.lumRange")} value={sel.lumRange} {...CAMERA_RAW_LIMITS.percent} resetTo={50} onChange={set("lumRange")} />
          </Group>
          <Check label={tr("cameraRaw.editPanels.visualizeRange")} checked={ctx.visualizeRange} onChange={ctx.setVisualizeRange} title={tr("cameraRaw.editPanels.greyOutTheColoursThisSwatch")} />
          <Button
            variant="ghost"
            onClick={() => {
              edit((c) => ({ ...c, pointColor: c.pointColor.filter((p) => p.id !== sel.id) }), "step");
              ctx.setPointSel(null);
            }}
          >
            {tr("cameraRaw.editPanels.deleteSwatch")}
          </Button>
        </>
      )}
    </EditPanel>
  );
};

/* ---------- Color Grading ---------- */

type GradeView = "threeWay" | "shadows" | "midtones" | "highlights" | "global";
type WheelKey = Exclude<GradeView, "threeWay">;
const WHEEL_LABEL: Record<WheelKey, string> = { get shadows() { return tr("common.shadows"); }, get midtones() { return tr("common.midtones"); }, get highlights() { return tr("common.highlights"); }, get global() { return tr("cameraRaw.editPanels.global"); } };

export const GradingPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const [view, setView] = useState<GradeView>("threeWay");
  const g = s.grading;
  const setWheel = (key: WheelKey, patch: Partial<CameraRawGradeWheel>, mode: "coalesce" | "step" | "live" = "coalesce") =>
    edit((c) => ({ ...c, grading: { ...c.grading, [key]: { ...c.grading[key], ...patch } } }), mode);
  const wheel = (key: WheelKey, size: number) => (
    <ColorWheel label={WHEEL_LABEL[key]} hue={g[key].hue} saturation={g[key].saturation} size={size} onChange={(hue, saturation, mode) => setWheel(key, { hue, saturation }, mode)} />
  );
  const lum = (key: WheelKey, label: string) => (
    <CRSlider label={label} value={g[key].luminance} {...CAMERA_RAW_LIMITS.signed} resetTo={0} signed track={GRAY_TRACK} onChange={(luminance) => setWheel(key, { luminance })} />
  );
  return (
    <EditPanel {...props} panel="grading" title={tr("cameraRaw.editPanels.colorGrading")}>
      <div role="group" aria-label={tr("cameraRaw.editPanels.colorGradingView")} className="flex gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
        {(["threeWay", "shadows", "midtones", "highlights", "global"] as GradeView[]).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => setView(v)}
            className={`flex-1 rounded-[5px] px-0.5 py-1 text-[10px] font-medium ${view === v ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"}`}
          >
            {v === "threeWay" ? tr("cameraRaw.editPanels.n3Way") : WHEEL_LABEL[v]}
          </button>
        ))}
      </div>
      {view === "threeWay" ? (
        <>
          <div className="flex flex-col items-center gap-1">
            <span className="text-[10.5px] text-[var(--text-dim)]">{tr("common.midtones")}</span>
            {wheel("midtones", 120)}
          </div>
          {lum("midtones", tr("cameraRaw.editPanels.midtonesLuminance"))}
          <div className="grid grid-cols-2 gap-2">
            {(["shadows", "highlights"] as WheelKey[]).map((k) => (
              <div key={k} className="flex flex-col items-center gap-1">
                <span className="text-[10.5px] text-[var(--text-dim)]">{WHEEL_LABEL[k]}</span>
                {wheel(k, 96)}
              </div>
            ))}
          </div>
          {lum("shadows", tr("cameraRaw.editPanels.shadowsLuminance"))}
          {lum("highlights", tr("cameraRaw.editPanels.highlightsLuminance"))}
        </>
      ) : (
        <>
          {wheel(view, 160)}
          <Hint>{tr("cameraRaw.editPanels.dragTheCentreDotOutTo")}</Hint>
          <CRSlider label={tr("common.hue")} value={g[view].hue} {...CAMERA_RAW_LIMITS.hue360} resetTo={0} track={RAINBOW} onChange={(hue) => setWheel(view, { hue })} />
          <CRSlider label={tr("common.saturation")} value={g[view].saturation} {...CAMERA_RAW_LIMITS.percent} resetTo={0} track={`linear-gradient(to right, #888, ${hsl(g[view].hue, 90, 50)})`} onChange={(saturation) => setWheel(view, { saturation })} />
          {lum(view, tr("cameraRaw.editPanels.luminance"))}
        </>
      )}
      <CRSlider label={tr("common.blending")} value={g.blending} {...CAMERA_RAW_LIMITS.percent} resetTo={50} onChange={(blending) => edit((c) => ({ ...c, grading: { ...c.grading, blending } }))} />
      <CRSlider label={tr("cameraRaw.editPanels.balance")} value={g.balance} {...CAMERA_RAW_LIMITS.signed} resetTo={0} signed onChange={(balance) => edit((c) => ({ ...c, grading: { ...c.grading, balance } }))} />
    </EditPanel>
  );
};
