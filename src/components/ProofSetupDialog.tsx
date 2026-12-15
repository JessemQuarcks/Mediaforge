import { useRef, useState } from "react";
import type { ReactNode } from "react";
import type { LabelDesign } from "../types";
import { Modal } from "./Dialogs";
import { Button, ColorInput, Select, Toggle } from "./controls";
import { INTENT_LABELS } from "../lib/color/condition";
import { designColors } from "../lib/color/designColors";
import { GamutContext } from "../lib/color/gamutContext";
import type { ColorPrefs } from "../lib/color/prefs";
import { WORKING_SPACE_NAME } from "../lib/color/srgbProfile";
import type { ColorManagement } from "../lib/color/useColorManagement";
import { tr } from "../i18n";

const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="mb-2 mt-4 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)] first:mt-0">{children}</h3>
);

const Note = ({ children }: { children: ReactNode }) => <p className="mt-1.5 text-[11px] leading-snug text-[var(--text-faint)]">{children}</p>;

const Swatch = ({ color }: { color: string }) => (
  <span aria-hidden="true" className="inline-block h-5 w-5 shrink-0 rounded-[4px] border border-[var(--border-strong)]" style={{ backgroundColor: color }} />
);

/**
 * View ▸ Proof Setup…: the print condition the canvas proofs against (a
 * built-in one or a loaded ICC profile), how colours are brought into it,
 * and the design's colours that won't print, each with the nearest colour
 * that will. Everything applies as it is changed.
 */
const ProofSetupDialog = ({
  prefs,
  onChange,
  color,
  design,
  onPullBack,
  onClose,
}: {
  prefs: ColorPrefs;
  onChange: (patch: Partial<ColorPrefs>) => void;
  color: ColorManagement;
  design: LabelDesign;
  /** Swap these colours of the design for those (as one undo step). */
  onPullBack: (to: Map<string, string>) => void;
  onClose: () => void;
}) => {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { condition, conditions, settings } = color;

  const load = async (picked: File | undefined) => {
    if (!picked) return;
    setLoading(true);
    setError(await color.addProfile(picked));
    setLoading(false);
  };

  const unprintable = designColors(design).flatMap((use) => {
    const check = color.check(use.hex);
    return check && !check.inGamut ? [{ ...use, check }] : [];
  });
  const inks = (device: number[]) => (condition.space === "cmyk" ? `C ${device[0]}  M ${device[1]}  Y ${device[2]}  K ${device[3]}` : "");

  return (
    <Modal title={tr("proofSetupDialog.proofSetup")} onClose={onClose} width="34rem">
      <Heading>{tr("proofSetupDialog.workingSpace")}</Heading>
      <p className="text-xs text-[var(--text)]">{WORKING_SPACE_NAME}</p>
      <Note>
        {tr("proofSetupDialog.everyColourAndPictureInA", { workingSpaceName: WORKING_SPACE_NAME })}
      </Note>

      <Heading>{tr("proofSetupDialog.printCondition")}</Heading>
      <Select
        label={tr("proofSetupDialog.deviceToSimulate")}
        value={condition.id}
        options={conditions.map((c) => ({ label: c.kind === "icc" ? tr("proofSetupDialog.nameIccProfile", { name: c.name }) : c.name, value: c.id }))}
        onChange={(conditionId) => onChange({ conditionId })}
      />
      <Note>{condition.note}</Note>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          ref={file}
          type="file"
          accept=".icc,.icm,application/vnd.iccprofile"
          aria-label={tr("proofSetupDialog.iccProfileFile")}
          className="hidden"
          onChange={(e) => {
            void load(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button onClick={() => file.current?.click()} disabled={loading} title={tr("proofSetupDialog.theProfileOfThePressPaper")}>
          {loading ? tr("common.reading") : tr("proofSetupDialog.loadIccProfile")}
        </Button>
        {condition.kind === "icc" && (
          <Button
            variant="ghost"
            onClick={() => {
              color.removeProfile(condition.id);
              onChange({ conditionId: conditions[0].id });
            }}
          >
            {tr("proofSetupDialog.removeThisProfile")}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[11px] leading-snug text-[var(--danger)]">
          {error}
        </p>
      )}

      <div className="mt-3 grid grid-cols-2 gap-3">
        <Select
          label={tr("proofSetupDialog.renderingIntent")}
          value={settings.intent}
          options={condition.intents.map((intent) => ({ label: INTENT_LABELS[intent], value: intent }))}
          onChange={(intent) => onChange({ intent })}
        />
        <GamutContext.Provider value={null}>
          <ColorInput label={tr("proofSetupDialog.gamutWarningColour")} value={prefs.warningColor} onChange={(v) => /^#[0-9a-f]{6}$/i.test(v) && onChange({ warningColor: v.toLowerCase() })} />
        </GamutContext.Provider>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {settings.intent === "relative" && (
          <Toggle label={tr("proofSetupDialog.blackPointCompensationKeepShadowDetail")} checked={prefs.blackPoint} onChange={(blackPoint) => onChange({ blackPoint })} />
        )}
        <Toggle label={tr("proofSetupDialog.simulatePaperColourAndBlackInk")} checked={prefs.paper} onChange={(paper) => onChange({ paper })} />
      </div>

      <Heading>{tr("proofSetupDialog.onTheCanvas")}</Heading>
      <div className="flex flex-col gap-2">
        <Toggle label={tr("proofSetupDialog.proofColorsShowTheDesignAs")} checked={prefs.proof} onChange={(proof) => onChange({ proof })} />
        <Toggle label={tr("proofSetupDialog.gamutWarningMarkWhatWontPrint")} checked={prefs.gamutWarning} onChange={(gamutWarning) => onChange({ gamutWarning })} />
      </div>

      <Heading>{tr("proofSetupDialog.coloursInThisDesignThatWont")}</Heading>
      {unprintable.length === 0 ? (
        <p className="text-xs text-[var(--text-dim)]" data-testid="gamut-clear">
          {tr("proofSetupDialog.everyFlatColourInThisDesign")}
        </p>
      ) : (
        <>
          <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto" aria-label={tr("proofSetupDialog.coloursThatWontPrint")}>
            {unprintable.map(({ hex, count, check }) => (
              <li key={hex} className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
                <Swatch color={hex} />
                <span className="w-14 font-mono uppercase text-[var(--text)]">{hex}</span>
                <span aria-hidden="true">→</span>
                <Swatch color={check.nearest} />
                <span className="w-14 font-mono uppercase text-[var(--text)]">{check.nearest}</span>
                <span className="min-w-0 flex-1 truncate tabular-nums" title={tr("proofSetupDialog.usedCountDevice", { count, device: inks(check.device) })}>
                  {tr("proofSetupDialog.eMissCountDevice", { miss: Math.round(check.miss), count, device: inks(check.device) && `· ${inks(check.device)}` })}
                </span>
                <Button onClick={() => onPullBack(new Map([[hex, check.nearest]]))} title={tr("proofSetupDialog.useNearestTheColourThatPrints", { nearest: check.nearest.toUpperCase(), hex: hex.toUpperCase() })}>
                  {tr("proofSetupDialog.pullBack")}
                </Button>
              </li>
            ))}
          </ul>
          <Note>{tr("proofSetupDialog.pullingAColourBackSwapsIt", { name: condition.name })}</Note>
        </>
      )}

      <div className="mt-4 flex justify-end gap-2">
        {unprintable.length > 1 && (
          <Button onClick={() => onPullBack(new Map(unprintable.map((u) => [u.hex, u.check.nearest])))}>{tr("proofSetupDialog.pullAllCountBack", { count: unprintable.length })}</Button>
        )}
        <Button variant="primary" onClick={onClose}>
          {tr("common.done")}
        </Button>
      </div>
    </Modal>
  );
};

export default ProofSetupDialog;
