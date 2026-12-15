/** The Satin page of the Layer Style dialog. */
import { useState } from "react";
import type { SatinStyle } from "../types";
import { Amount, AngleDial, Check, ContourPicker, Fieldset, ModeAndColor, PxAmount, StyleDefaults } from "./styleControls";
import { tr } from "../i18n";

export interface SatinPageProps {
  satin: SatinStyle;
  onChange: (satin: SatinStyle) => void;
}

const SatinPage = ({ satin, onChange }: SatinPageProps) => {
  const [note, setNote] = useState("");
  const set = (patch: Partial<SatinStyle>) => {
    setNote("");
    onChange({ ...satin, ...patch });
  };
  return (
    <div className="flex flex-col gap-3">
      <Fieldset legend={tr("common.structure")}>
        <ModeAndColor
          mode={satin.blendMode}
          color={satin.color}
          colorLabel={tr("satinPage.satinColour")}
          onMode={(blendMode) => set({ blendMode })}
          onColor={(color) => set({ color })}
        />
        <Amount label={tr("common.opacity")} value={satin.opacity} min={0} max={100} suffix="%" onChange={(opacity) => set({ opacity })} />
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Amount label={tr("common.angle")} value={satin.angle} min={-180} max={180} suffix="°" onChange={(angle) => set({ angle })} />
          </div>
          <AngleDial angle={satin.angle} onChange={(angle) => set({ angle })} label={tr("satinPage.satinDirection")} />
        </div>
        <PxAmount label={tr("common.distance")} mm={satin.distance} min={1} max={250} onChange={(distance) => set({ distance })} />
        <PxAmount label={tr("common.size")} mm={satin.size} min={0} max={250} onChange={(size) => set({ size })} />
        <ContourPicker
          label={tr("satinPage.contour")}
          value={satin.contour}
          onChange={(contour) => set({ contour })}
          antiAliased={satin.antiAliased}
          onAntiAliased={(antiAliased) => set({ antiAliased })}
        />
        <div className="pl-[6rem]">
          <Check label={tr("common.invert")} checked={satin.invert} onChange={(invert) => set({ invert })} />
        </div>
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {tr("satinPage.satinShadesTheInsideOfLayer")}
        </p>
      </Fieldset>

      <StyleDefaults styleKey="satin" name={tr("satinPage.satin")} value={satin} onChange={onChange} note={note} onNote={setNote} />
    </div>
  );
};

export default SatinPage;
