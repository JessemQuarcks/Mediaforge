import type { EditMode } from "../lib/modes";
import { MODE_HINTS, MODE_LABELS, SWITCHER_MODES } from "../lib/modes";
import { shortcutLabel, useKeymap } from "../lib/shortcuts";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { tr } from "../i18n";

const MODE_ICONS: Record<EditMode, IconName> = {
  pixel: "pixels",
  vector: "pen",
  retouch: "spotHeal",
  motion: "play",
  all: "layers",
};

const tip = (mode: EditMode, key: string | undefined) => (key ? tr("modeSwitcher.hintKey", { hint: MODE_HINTS[mode], key }) : MODE_HINTS[mode]);

/**
 * The mode switcher in the menu bar: Pixel, Vector and Retouch, and — set a
 * little apart — All tools. Picking one arranges the whole editor for it.
 */
const ModeSwitcher = ({ mode, onMode }: { mode: EditMode; onMode: (mode: EditMode) => void }) => {
  const keymap = useKeymap();
  const button = (m: EditMode, withLabel: boolean) => {
    const active = mode === m;
    return (
      <button
        key={m}
        type="button"
        aria-pressed={active}
        aria-label={MODE_LABELS[m]}
        data-tip={tip(m, shortcutLabel(`mode.${m}`, keymap))}
        onClick={() => onMode(m)}
        className={`tip flex h-6 items-center gap-1.5 rounded-[5px] text-[11.5px] font-medium transition-colors ${withLabel ? "px-2" : "w-6 justify-center"} ${
          active ? "bg-[var(--accent)] text-[var(--accent-text)]" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
        }`}
      >
        <Icon name={MODE_ICONS[m]} size={12} />
        {/* The words go first when the menu bar runs out of room; the icons and tooltips stay. */}
        {withLabel && <span className="max-lg:hidden">{MODE_LABELS[m]}</span>}
      </button>
    );
  };
  return (
    <div role="group" aria-label={tr("modeSwitcher.mode")} data-tour="modes" className="ml-2 flex shrink-0 items-center gap-0.5 rounded-[7px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
      {SWITCHER_MODES.map((m) => button(m, true))}
      <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--border)]" />
      {button("all", false)}
    </div>
  );
};

export default ModeSwitcher;
