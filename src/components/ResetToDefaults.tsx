import { Button } from "./controls";
import { tr } from "../i18n";

/**
 * "Reset to defaults", the same in every settings dialog: one click puts
 * every control back to its default value, and the button is disabled while
 * everything already is — so it is plain when there is nothing to reset.
 *
 * The dialog says whether it is at its defaults (`atDefaults`, usually
 * `sameSettings(settings, defaults)` from lib/sameSettings.ts) and what a
 * reset does (`onReset`). Resetting is an edit like any other: the dialog's
 * preview follows it, and Cancel still leaves the layer as it was.
 */
export const ResetToDefaults = ({
  atDefaults,
  onReset,
  hint,
  full = false,
  variant = "ghost",
}: {
  /** Every control is at its default value: there is nothing to reset. */
  atDefaults: boolean;
  onReset: () => void;
  /** What "defaults" are here, when that needs saying ("Photoshop's defaults", "your saved default"). */
  hint?: string;
  full?: boolean;
  /** How the button is drawn: quiet beside OK and Cancel (the default), or as a button of its own in a panel. */
  variant?: "ghost" | "default";
}) => (
  <Button variant={variant} full={full} disabled={atDefaults} onClick={onReset} title={atDefaults ? tr("resetToDefaults.everythingIsAtItsDefault") : (hint ?? tr("resetToDefaults.putEveryControlBack"))}>
    {tr("common.resetToDefaults")}
  </Button>
);
