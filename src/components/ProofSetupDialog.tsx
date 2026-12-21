import { useRef, useState } from "react";
import type { ReactNode } from "react";
import type { LabelDesign } from "../types";
import { Modal } from "./Dialogs";
import { Button, ColorInput, Select, Slider, Toggle } from "./controls";
import type { Deficiency } from "../lib/color/cvd";
import { VISIONS, VISION_LABELS, VISION_MENU_LABELS } from "../lib/color/cvd";
import type { VisionIssue } from "../lib/color/visionCheck";
import { SEVERITY_MIN } from "../lib/color/prefs";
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

/** Two colours side by side: a pair as designed, or as a viewer sees it. Text pairs show the type on its backdrop. */
const PairSwatch = ({ a, b, text, label }: { a: string; b: string; text: boolean; label: string }) =>
  text ? (
    <span role="img" aria-label={label} title={label} className="inline-flex h-6 w-9 shrink-0 items-center justify-center rounded-[4px] border border-[var(--border-strong)] text-[13px] font-bold" style={{ backgroundColor: b, color: a }}>
      {tr("proofSetupDialog.typeSample")}
    </span>
  ) : (
    <span role="img" aria-label={label} title={label} className="inline-flex h-6 shrink-0 overflow-hidden rounded-[4px] border border-[var(--border-strong)]">
      <span className="h-full w-[18px]" style={{ backgroundColor: a }} />
      <span className="h-full w-[18px]" style={{ backgroundColor: b }} />
    </span>
  );

const viewersList = (clashes: { vision: Deficiency }[]) => clashes.map((c) => VISION_LABELS[c.vision]).join(", ");

/** One finding of the colour vision check: the pair, who can't tell it apart, where, and what to do about it. */
const VisionRow = ({
  issue,
  onSelect,
  onFix,
  onIgnore,
}: {
  issue: VisionIssue;
  onSelect: (ids: string[]) => void;
  onFix: (issue: VisionIssue) => void;
  onIgnore: (id: string) => void;
}) => {
  const worst = issue.clashes[0];
  const text = issue.kind === "text";
  const names = issue.layers.map((l) => l.name).join(", ");
  const what =
    issue.kind === "text"
      ? tr("proofSetupDialog.visionKindText", { names })
      : issue.kind === "coded"
        ? tr("proofSetupDialog.visionKindCoded", { names })
        : tr("proofSetupDialog.visionKindData", { names });
  return (
    <li className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] p-2 text-[11px] text-[var(--text-dim)]" data-testid="vision-issue">
      <div className="flex items-center gap-2">
        <PairSwatch a={issue.a} b={issue.b} text={text} label={tr("proofSetupDialog.visionAsDesigned", { a: issue.a.toUpperCase(), b: issue.b.toUpperCase() })} />
        <span aria-hidden="true">→</span>
        <PairSwatch a={worst.a} b={worst.b} text={text} label={tr("proofSetupDialog.visionAsSeenBy", { vision: VISION_LABELS[worst.vision] })} />
        <span className={`min-w-0 flex-1 font-medium ${issue.level === "same" ? "text-[var(--danger)]" : "text-[var(--text)]"}`}>
          {tr("proofSetupDialog.visionLevel", { same: issue.level === "same", viewers: viewersList(issue.clashes) })}
        </span>
      </div>
      <p className="leading-snug">{what}</p>
      <p className="tabular-nums leading-snug text-[var(--text-faint)]">
        {tr("proofSetupDialog.visionNumbers", {
          normal: Math.round(issue.normal),
          seen: issue.clashes.map((c) => `${VISION_LABELS[c.vision]} ${Math.round(c.delta)}`).join(" · "),
        })}
        {issue.contrast ? ` · ${tr("proofSetupDialog.visionContrast", { normal: issue.contrast.normal.toFixed(1), worst: issue.contrast.worst.toFixed(1) })}` : ""}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={() => onSelect(issue.layers.map((l) => l.id))} title={tr("proofSetupDialog.visionSelectTitle", { names })}>
          {tr("proofSetupDialog.visionSelect")}
        </Button>
        {issue.fix && (
          <Button
            onClick={() => onFix(issue)}
            title={tr("proofSetupDialog.visionFixTitle", { from: issue.fix.from.toUpperCase(), to: issue.fix.to.toUpperCase(), data: issue.fix.where === "data" })}
          >
            <span className="inline-flex items-center gap-1.5">
              <Swatch color={issue.fix.from} />
              <span aria-hidden="true">→</span>
              <Swatch color={issue.fix.to} />
              {tr("proofSetupDialog.visionUse", { to: issue.fix.to.toUpperCase() })}
            </span>
          </Button>
        )}
        <Button variant="ghost" onClick={() => onIgnore(issue.id)} title={tr("proofSetupDialog.visionIgnoreTitle")}>
          {tr("proofSetupDialog.visionIgnore")}
        </Button>
      </div>
      {!issue.fix && (
        <p className="leading-snug text-[var(--text-faint)]">{issue.fromCells ? tr("proofSetupDialog.visionFromCells") : tr("proofSetupDialog.visionNoFix")}</p>
      )}
    </li>
  );
};

/**
 * View ▸ Proof Setup…: the print condition the canvas proofs against (a
 * built-in one or a loaded ICC profile), how colours are brought into it,
 * and the design's colours that won't print, each with the nearest colour
 * that will — and, beside the print, the colour vision the canvas is seen
 * with and the colours that carry meaning but would look alike to a
 * colour-blind viewer, each with where it is and a colour that would tell
 * it apart. Everything applies as it is changed.
 */
const ProofSetupDialog = ({
  prefs,
  onChange,
  color,
  design,
  onPullBack,
  vision,
  onVisionFix,
  onVisionIgnore,
  onVisionRestore,
  onSelectLayers,
  onClose,
}: {
  prefs: ColorPrefs;
  onChange: (patch: Partial<ColorPrefs>) => void;
  color: ColorManagement;
  design: LabelDesign;
  /** Swap these colours of the design for those (as one undo step). */
  onPullBack: (to: Map<string, string>) => void;
  /** The colour vision check: its findings, how many are ignored, and the print condition compared through (when proofing). */
  vision: { issues: VisionIssue[]; ignored: number; printedOn: string | null };
  onVisionFix: (issue: VisionIssue) => void;
  onVisionIgnore: (id: string) => void;
  onVisionRestore: () => void;
  /** Select these layers (and leave the dialog). */
  onSelectLayers: (ids: string[]) => void;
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
    <Modal title={tr("proofSetupDialog.proofSetup")} onClose={onClose} width="38rem">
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

      <Heading>{tr("proofSetupDialog.colourVision")}</Heading>
      <div className="grid grid-cols-2 items-end gap-3">
        <Select
          label={tr("proofSetupDialog.simulateOnTheCanvas")}
          value={prefs.vision}
          options={VISIONS.map((v) => ({ label: VISION_MENU_LABELS[v], value: v }))}
          onChange={(v) => onChange({ vision: v })}
        />
        <Slider
          label={tr("proofSetupDialog.severity")}
          value={prefs.visionSeverity}
          min={SEVERITY_MIN}
          max={100}
          step={10}
          suffix="%"
          resetTo={100}
          onChange={(visionSeverity) => onChange({ visionSeverity })}
        />
      </div>
      <Note>{tr("proofSetupDialog.severityNote")}</Note>

      <Heading>{tr("proofSetupDialog.coloursThatLookAlike")}</Heading>
      <Note>{vision.printedOn ? tr("proofSetupDialog.visionCheckedPrinted", { name: vision.printedOn }) : tr("proofSetupDialog.visionWhatIsChecked")}</Note>
      {vision.issues.length === 0 ? (
        <p className="mt-2 text-xs text-[var(--text-dim)]" data-testid="vision-clear">
          {tr("proofSetupDialog.visionClear")}
        </p>
      ) : (
        <ul className="mt-2 flex max-h-72 flex-col gap-1.5 overflow-y-auto" aria-label={tr("proofSetupDialog.coloursThatLookAlike")}>
          {vision.issues.map((issue) => (
            <VisionRow key={issue.id} issue={issue} onSelect={onSelectLayers} onFix={onVisionFix} onIgnore={onVisionIgnore} />
          ))}
        </ul>
      )}
      {vision.ignored > 0 && (
        <div className="mt-2 flex items-center gap-2 text-[11px] text-[var(--text-faint)]">
          <span>{tr("proofSetupDialog.visionIgnoredCount", { count: vision.ignored })}</span>
          <Button variant="ghost" onClick={onVisionRestore}>
            {tr("proofSetupDialog.visionShowAgain")}
          </Button>
        </div>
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
