import type { TextContrast } from "../lib/color/textContrast";
import { passesNormalText, shownRatio, textContrast } from "../lib/color/textContrast";
import { numberText } from "../i18n/format";
import { tr } from "../i18n";

/** One side: the colour as text on a white (or black) tile, its ratio, and Pass or Fail for normal text. */
const Side = ({ color, ratio, on }: { color: string; ratio: number; on: "white" | "black" }) => {
  const pass = passesNormalText(ratio);
  const value = numberText(shownRatio(ratio));
  const name = on === "white" ? tr("contrastReadout.onWhiteName", { value, pass }) : tr("contrastReadout.onBlackName", { value, pass });
  return (
    <span className="flex items-center gap-1" role="img" aria-label={name} title={name} data-contrast={on} data-pass={pass}>
      <span
        aria-hidden="true"
        className="flex h-[15px] w-[20px] shrink-0 items-center justify-center rounded-[3px] border border-[var(--border-strong)] text-[9px] font-semibold leading-none"
        style={{ backgroundColor: on === "white" ? "#ffffff" : "#000000", color }}
      >
        {tr("common.typeSpecimen")}
      </span>
      <span aria-hidden="true" className="tabular-nums text-[var(--text-dim)]">
        {tr("contrastReadout.ratio", { value })}
      </span>
      <span
        aria-hidden="true"
        className={`rounded-[3px] px-1 py-px text-[9.5px] font-semibold leading-none ${
          pass ? "bg-[color-mix(in_srgb,var(--ok)_16%,transparent)] text-[var(--ok)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"
        }`}
      >
        {pass ? `✓ ${tr("contrastReadout.pass")}` : `✗ ${tr("contrastReadout.fail")}`}
      </span>
    </span>
  );
};

/**
 * Under a colour field: the colour's WCAG contrast as text on white and on
 * black, each with a Pass or Fail for normal text (AA, 4.5:1) — whether the
 * colour is usable for type, at a glance. Nothing for what isn't a colour.
 */
export const ContrastReadout = ({ color }: { color: string }) => {
  const c: TextContrast | null = textContrast(color);
  if (!c) return null;
  return (
    <div
      role="group"
      aria-label={tr("contrastReadout.textContrast")}
      title={tr("contrastReadout.hint")}
      data-testid="contrast-readout"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px]"
    >
      <Side color={c.hex} ratio={c.onWhite} on="white" />
      <Side color={c.hex} ratio={c.onBlack} on="black" />
    </div>
  );
};
