/**
 * Camera Raw ▸ Edit: Detail, Optics, Geometry, Effects and Calibration.
 */
import { CAMERA_RAW_LIMITS } from "../../lib/filters/cameraRaw";
import { computeUpright } from "../../lib/filters/cameraRawRender";
import type { CameraRawUpright } from "../../types";
import { Button, Select } from "../controls";
import { EditPanel } from "./EditPanels";
import type { PanelProps } from "./EditPanels";
import { Check, CRSlider, DropperIcon, DualRange, Group, Hint, PickButton } from "./ui";
import { GREEN_HUES, GRAY_TRACK, hsl, PURPLE_HUES, TINT_TRACK } from "./util";
import type { S } from "./util";
import { tr } from "../../i18n";

const P = CAMERA_RAW_LIMITS.percent;
const SG = CAMERA_RAW_LIMITS.signed;

/* ---------- Detail ---------- */

export const DetailPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const d = s.detail;
  const set = <G extends keyof S["detail"]>(group: G, key: keyof S["detail"][G]) => (v: number) =>
    edit((c) => ({ ...c, detail: { ...c.detail, [group]: { ...c.detail[group], [key]: v } } }));
  return (
    <EditPanel {...props} panel="detail" title={tr("common.detail")}>
      <Group label={tr("cameraRaw.morePanels.sharpening")} hideLabel>
        <CRSlider label={tr("cameraRaw.morePanels.sharpening")} value={d.sharpening.amount} {...CAMERA_RAW_LIMITS.sharpenAmount} resetTo={0} onChange={set("sharpening", "amount")} />
        <CRSlider label={tr("common.radius")} value={d.sharpening.radius} {...CAMERA_RAW_LIMITS.sharpenRadius} resetTo={1} onChange={set("sharpening", "radius")} />
        <CRSlider label={tr("common.detail")} value={d.sharpening.detail} {...P} resetTo={25} onChange={set("sharpening", "detail")} />
        <CRSlider
          label={tr("cameraRaw.morePanels.masking")}
          value={d.sharpening.masking}
          {...P}
          resetTo={0}
          onChange={set("sharpening", "masking")}
          onActive={(on) => ctx.setActiveSlider(on ? "masking" : null)}
        />
        <Hint>{tr("cameraRaw.morePanels.holdAltWhileDraggingMaskingTo")}</Hint>
      </Group>
      <Group label={tr("cameraRaw.morePanels.noiseReduction")} hideLabel>
        <CRSlider label={tr("cameraRaw.morePanels.noiseReduction")} value={d.noise.luminance} {...P} resetTo={0} onChange={set("noise", "luminance")} />
        <CRSlider label={tr("common.detail")} value={d.noise.detail} {...P} resetTo={50} onChange={set("noise", "detail")} />
        <CRSlider label={tr("common.contrast")} value={d.noise.contrast} {...P} resetTo={0} onChange={set("noise", "contrast")} />
      </Group>
      <Group label={tr("cameraRaw.morePanels.colorNoiseReduction")} hideLabel>
        <CRSlider label={tr("cameraRaw.morePanels.colorNoiseReduction")} value={d.color.amount} {...P} resetTo={0} onChange={set("color", "amount")} />
        <CRSlider label={tr("common.detail")} value={d.color.detail} {...P} resetTo={50} onChange={set("color", "detail")} />
        <CRSlider label={tr("cameraRaw.morePanels.smoothness")} value={d.color.smoothness} {...P} resetTo={50} onChange={set("color", "smoothness")} />
      </Group>
    </EditPanel>
  );
};

/* ---------- Optics ---------- */

const hueScaleTrack = ([a, b]: [number, number]) => `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1].map((t) => hsl(a + (b - a) * t, 80, 55)).join(", ")})`;

export const OpticsPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const o = s.optics;
  const df = o.defringe;
  const setDf = (patch: Partial<S["optics"]["defringe"]>, mode: "coalesce" | "step" = "coalesce") => edit((c) => ({ ...c, optics: { ...c.optics, defringe: { ...c.optics.defringe, ...patch } } }), mode);
  return (
    <EditPanel {...props} panel="optics" title={tr("cameraRaw.morePanels.optics")}>
      <Check label={tr("cameraRaw.morePanels.removeChromaticAberration")} checked={o.removeChromaticAberration} onChange={(removeChromaticAberration) => edit((c) => ({ ...c, optics: { ...c.optics, removeChromaticAberration } }), "step")} />
      <CRSlider label={tr("common.distortion")} value={o.distortion} {...SG} resetTo={0} signed onChange={(distortion) => edit((c) => ({ ...c, optics: { ...c.optics, distortion } }))} />
      <Group label={tr("cameraRaw.morePanels.vignette")} hideLabel>
        <CRSlider label={tr("cameraRaw.morePanels.vignette")} value={o.vignette.amount} {...SG} resetTo={0} signed onChange={(amount) => edit((c) => ({ ...c, optics: { ...c.optics, vignette: { ...c.optics.vignette, amount } } }))} />
        <CRSlider label={tr("cameraRaw.morePanels.midpoint")} value={o.vignette.midpoint} {...P} resetTo={50} disabled={o.vignette.amount === 0} onChange={(midpoint) => edit((c) => ({ ...c, optics: { ...c.optics, vignette: { ...c.optics.vignette, midpoint } } }))} />
      </Group>
      <Group label={tr("cameraRaw.morePanels.defringe")}>
        <div className="flex items-center gap-2">
          <PickButton label={tr("cameraRaw.morePanels.fringeSelector")} pressed={ctx.picker?.kind === "fringe"} onClick={() => ctx.togglePicker({ kind: "fringe" })} title={tr("cameraRaw.morePanels.fringeSelectorClickAPurpleOr")}>
            <DropperIcon />
          </PickButton>
          <Hint>{tr("cameraRaw.morePanels.clickAColouredFringeOnAn")}</Hint>
        </div>
        <CRSlider label={tr("cameraRaw.morePanels.purpleAmount")} value={df.purpleAmount} {...CAMERA_RAW_LIMITS.defringeAmount} resetTo={0} onChange={(purpleAmount) => setDf({ purpleAmount })} />
        <DualRange label={tr("cameraRaw.morePanels.purpleHue")} value={df.purpleHue} minGap={10} resetTo={[30, 70]} track={hueScaleTrack(PURPLE_HUES)} onChange={(purpleHue) => setDf({ purpleHue })} />
        <CRSlider label={tr("cameraRaw.morePanels.greenAmount")} value={df.greenAmount} {...CAMERA_RAW_LIMITS.defringeAmount} resetTo={0} onChange={(greenAmount) => setDf({ greenAmount })} />
        <DualRange label={tr("cameraRaw.morePanels.greenHue")} value={df.greenHue} minGap={10} resetTo={[40, 60]} track={hueScaleTrack(GREEN_HUES)} onChange={(greenHue) => setDf({ greenHue })} />
      </Group>
    </EditPanel>
  );
};

/* ---------- Geometry ---------- */

const UPRIGHTS: { id: CameraRawUpright; label: string; title: string }[] = [
  { id: "off", get label() { return tr("common.off"); }, get title() { return tr("cameraRaw.morePanels.noUprightCorrection"); } },
  { id: "auto", get label() { return tr("common.auto"); }, get title() { return tr("cameraRaw.morePanels.balancedLevelAspectAndPerspective"); } },
  { id: "level", get label() { return tr("cameraRaw.morePanels.level"); }, get title() { return tr("cameraRaw.morePanels.levelTheHorizonOnly"); } },
  { id: "vertical", get label() { return tr("common.vertical"); }, get title() { return tr("cameraRaw.morePanels.levelAndMakeVerticalsUpright"); } },
  { id: "full", get label() { return tr("common.full"); }, get title() { return tr("cameraRaw.morePanels.levelVerticalsAndHorizontals"); } },
  { id: "guided", get label() { return tr("cameraRaw.morePanels.guided"); }, get title() { return tr("cameraRaw.morePanels.drawUpToFourLinesThat"); } },
];

export const GeometryPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const g = s.geometry;
  const set = (key: "vertical" | "horizontal" | "rotate" | "aspect" | "scale" | "offsetX" | "offsetY") => (v: number) => edit((c) => ({ ...c, geometry: { ...c.geometry, [key]: v } }));
  const upright = (mode: CameraRawUpright) => {
    if (mode === "guided") {
      const img = ctx.analysis();
      edit((c) => ({ ...c, geometry: { ...c.geometry, upright: "guided", uprightMatrix: img && c.geometry.guides.length ? computeUpright(img, "guided", c.geometry.guides) : null } }), "step");
      if (ctx.picker?.kind !== "guided") ctx.togglePicker({ kind: "guided" });
      return;
    }
    if (ctx.picker?.kind === "guided") ctx.togglePicker({ kind: "guided" });
    const img = ctx.analysis();
    const matrix = mode === "off" || !img ? null : computeUpright(img, mode);
    edit((c) => ({ ...c, geometry: { ...c.geometry, upright: mode, uprightMatrix: matrix } }), "step");
    if (mode !== "off" && !matrix) ctx.notify(tr("cameraRaw.morePanels.uprightFoundNothingToCorrect"));
  };
  return (
    <EditPanel {...props} panel="geometry" title={tr("cameraRaw.morePanels.geometry")}>
      <div role="group" aria-label={tr("cameraRaw.morePanels.upright")} className="grid grid-cols-3 gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
        {UPRIGHTS.map((u) => (
          <button
            key={u.id}
            type="button"
            title={u.title}
            aria-pressed={g.upright === u.id}
            onClick={() => upright(u.id)}
            className={`rounded-[5px] px-1 py-1 text-[10.5px] font-medium ${g.upright === u.id ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"}`}
          >
            {u.label}
          </button>
        ))}
      </div>
      {g.upright === "guided" && (
        <div className="flex items-center gap-2">
          <PickButton label={tr("cameraRaw.morePanels.guidedUprightTool")} pressed={ctx.picker?.kind === "guided"} onClick={() => ctx.togglePicker({ kind: "guided" })}>
            {tr("cameraRaw.morePanels.drawGuides")}
          </PickButton>
          <span className="text-[10.5px] text-[var(--text-faint)]">
            {g.guides.length} / {CAMERA_RAW_LIMITS.guides} guides
          </span>
          {g.guides.length > 0 && (
            <Button variant="ghost" onClick={() => edit((c) => ({ ...c, geometry: { ...c.geometry, guides: [], uprightMatrix: null } }), "step")}>
              {tr("common.clear")}
            </Button>
          )}
        </div>
      )}
      {g.upright === "guided" && <Hint>{tr("cameraRaw.morePanels.dragAlongLinesInThePicture")}</Hint>}
      <Check label={tr("cameraRaw.morePanels.showGrid")} checked={ctx.showGrid} onChange={ctx.setShowGrid} />
      <Group label={tr("cameraRaw.morePanels.manualTransformations")} hideLabel>
        <CRSlider label={tr("common.vertical")} value={g.vertical} {...SG} resetTo={0} signed onChange={set("vertical")} />
        <CRSlider label={tr("common.horizontal")} value={g.horizontal} {...SG} resetTo={0} signed onChange={set("horizontal")} />
        <CRSlider label={tr("common.rotate")} value={g.rotate} {...CAMERA_RAW_LIMITS.rotate} resetTo={0} signed suffix="°" onChange={set("rotate")} />
        <CRSlider label={tr("cameraRaw.morePanels.aspect")} value={g.aspect} {...SG} resetTo={0} signed onChange={set("aspect")} />
        <CRSlider label={tr("common.scale")} value={g.scale} {...CAMERA_RAW_LIMITS.scale} resetTo={100} onChange={set("scale")} />
        <CRSlider label={tr("common.offsetX")} value={g.offsetX} {...SG} resetTo={0} signed onChange={set("offsetX")} />
        <CRSlider label={tr("common.offsetY")} value={g.offsetY} {...SG} resetTo={0} signed onChange={set("offsetY")} />
      </Group>
      <Check label={tr("cameraRaw.morePanels.constrainCrop")} checked={g.constrainCrop} onChange={(constrainCrop) => edit((c) => ({ ...c, geometry: { ...c.geometry, constrainCrop } }), "step")} title={tr("cameraRaw.morePanels.scaleUpSoNoEmptyEdges")} />
    </EditPanel>
  );
};

/* ---------- Effects ---------- */

export const EffectsPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const gr = s.effects.grain;
  const v = s.effects.vignette;
  const setG = (key: keyof S["effects"]["grain"]) => (val: number) => edit((c) => ({ ...c, effects: { ...c.effects, grain: { ...c.effects.grain, [key]: val } } }));
  const setV = (key: Exclude<keyof S["effects"]["vignette"], "style">) => (val: number) => edit((c) => ({ ...c, effects: { ...c.effects, vignette: { ...c.effects.vignette, [key]: val } } }));
  return (
    <EditPanel {...props} panel="effects" title={tr("common.effects")}>
      <Group label={tr("common.grain")} hideLabel>
        <CRSlider label={tr("common.grain")} value={gr.amount} {...P} resetTo={0} onChange={setG("amount")} />
        <CRSlider label={tr("common.size")} value={gr.size} {...P} resetTo={25} disabled={gr.amount === 0} onChange={setG("size")} />
        <CRSlider label={tr("cameraRaw.morePanels.roughness")} value={gr.roughness} {...P} resetTo={50} disabled={gr.amount === 0} onChange={setG("roughness")} />
      </Group>
      <Group label={tr("cameraRaw.morePanels.vignetting")} hideLabel>
        <Select<S["effects"]["vignette"]["style"]>
          label={tr("common.style")}
          value={v.style}
          onChange={(style) => edit((c) => ({ ...c, effects: { ...c.effects, vignette: { ...c.effects.vignette, style } } }), "step")}
          options={[
            { label: tr("cameraRaw.morePanels.highlightPriority"), value: "highlightPriority" },
            { label: tr("cameraRaw.morePanels.colorPriority"), value: "colorPriority" },
            { label: tr("cameraRaw.morePanels.paintOverlay"), value: "paintOverlay" },
          ]}
        />
        <CRSlider label={tr("cameraRaw.morePanels.vignetting")} value={v.amount} {...SG} resetTo={0} signed track={GRAY_TRACK} onChange={setV("amount")} />
        <CRSlider label={tr("cameraRaw.morePanels.midpoint")} value={v.midpoint} {...P} resetTo={50} onChange={setV("midpoint")} />
        <CRSlider label={tr("common.roundness")} value={v.roundness} {...SG} resetTo={0} signed onChange={setV("roundness")} />
        <CRSlider label={tr("common.feather")} value={v.feather} {...P} resetTo={50} onChange={setV("feather")} />
        <CRSlider label={tr("common.highlights")} value={v.highlights} {...P} resetTo={0} disabled={v.style === "paintOverlay"} onChange={setV("highlights")} />
      </Group>
    </EditPanel>
  );
};

/* ---------- Calibration ---------- */

const PRIMARY: { key: "red" | "green" | "blue"; label: string; hue: number }[] = [
  { key: "red", get label() { return tr("cameraRaw.morePanels.redPrimary"); }, hue: 0 },
  { key: "green", get label() { return tr("cameraRaw.morePanels.greenPrimary"); }, hue: 120 },
  { key: "blue", get label() { return tr("cameraRaw.morePanels.bluePrimary"); }, hue: 230 },
];

export const CalibrationPanel = (props: PanelProps) => {
  const { ctx } = props;
  const { s, edit } = ctx;
  const cal = s.calibration;
  return (
    <EditPanel {...props} panel="calibration" title={tr("cameraRaw.morePanels.calibration")}>
      <Group label={tr("common.shadows")}>
        <CRSlider label={tr("common.tint")} value={cal.shadowsTint} {...SG} resetTo={0} signed track={TINT_TRACK} onChange={(shadowsTint) => edit((c) => ({ ...c, calibration: { ...c.calibration, shadowsTint } }))} />
      </Group>
      {PRIMARY.map((p) => (
        <Group key={p.key} label={p.label}>
          <CRSlider
            label={tr("common.hue")}
            value={cal[p.key].hue}
            {...SG}
            resetTo={0}
            signed
            track={`linear-gradient(to right, ${hsl(p.hue - 40, 80, 50)}, ${hsl(p.hue, 80, 50)}, ${hsl(p.hue + 40, 80, 50)})`}
            onChange={(hue) => edit((c) => ({ ...c, calibration: { ...c.calibration, [p.key]: { ...c.calibration[p.key], hue } } }))}
          />
          <CRSlider
            label={tr("common.saturation")}
            value={cal[p.key].saturation}
            {...SG}
            resetTo={0}
            signed
            track={`linear-gradient(to right, #888, ${hsl(p.hue, 90, 50)})`}
            onChange={(saturation) => edit((c) => ({ ...c, calibration: { ...c.calibration, [p.key]: { ...c.calibration[p.key], saturation } } }))}
          />
        </Group>
      ))}
    </EditPanel>
  );
};
