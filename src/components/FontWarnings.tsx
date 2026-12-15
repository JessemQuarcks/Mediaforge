import type { FontWarning } from "../lib/fontAvailability";
import { tr } from "../i18n";

interface FontWarningsProps {
  warnings: FontWarning[];
}

/**
 * Surfaces families the machine cannot render. A substitution is silent by
 * nature — nothing flashes, the text just has different metrics — so it needs
 * to be stated plainly before a run is committed to paper.
 */
const FontWarnings = ({ warnings }: FontWarningsProps) => {
  if (warnings.length === 0) return null;

  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--danger)] bg-[var(--danger-soft)] px-2.5 py-2"
    >
      <p className="flex items-start gap-1.5 text-[11px] font-semibold text-[var(--danger)]">
        <span aria-hidden="true">⚠</span>
        {warnings.length === 1
          ? tr("fontWarnings.n1FontIsNotInstalledHere")
          : tr("fontWarnings.countFontsAreNotInstalledHere", { count: warnings.length })}
      </p>

      <ul className="flex flex-col gap-1.5">
        {warnings.map((warning) => (
          <li key={warning.stack} className="text-[11px] leading-snug">
            <span className="font-medium text-[var(--text)]">{warning.requested}</span>
            <span className="text-[var(--text-dim)]">
              {warning.substitute ? (
                <> {tr("fontWarnings.printingAsSubstitute", { substitute: warning.substitute })}</>
              ) : (
                <> {tr("fontWarnings.printingInASystemDefault")}</>
              )}
            </span>
            <span className="mt-0.5 block text-[var(--text-faint)]">
              {warning.elements.length === 1
                ? warning.elements[0]
                : tr("fontWarnings.countElements", { count: warning.elements.length })}
            </span>
          </li>
        ))}
      </ul>

      <p className="text-[11px] leading-snug text-[var(--text-faint)]">
        {tr("fontWarnings.substitutedTextHasDifferentWidthsSo")}
      </p>
    </div>
  );
};

export default FontWarnings;
