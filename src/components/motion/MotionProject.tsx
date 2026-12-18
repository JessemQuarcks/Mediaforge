import type { LabelDesign } from "../../types";
import { displayUrl } from "../../lib/displayUrl";
import { hasMotion, motionOf, timecode } from "../../lib/motion/motion";
import type { MediaItem } from "../../lib/motion/media";
import { Icon } from "../icons";
import { tr } from "../../i18n";

const head = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";
const add = "flex h-7 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] font-medium text-[var(--text-dim)] hover:border-[var(--border-strong)] hover:text-[var(--text)]";

/**
 * The project area: the compositions (each design is one) and the media in
 * use, with the ways to bring more in.
 */
const MotionProject = ({
  compositions,
  activeId,
  media,
  onOpen,
  onNew,
  onImport,
  onAddMedia,
  onAddLayer,
}: {
  compositions: LabelDesign[];
  activeId: string;
  media: MediaItem[];
  onOpen: (id: string) => void;
  /** A new composition: opens the menu of sizes at the button. */
  onNew: (event: React.MouseEvent) => void;
  onImport: () => void;
  /** Put a picture already in the project on the composition, as a new layer. */
  onAddMedia: (item: MediaItem) => void;
  onAddLayer: (type: "text" | "shape") => void;
}) => (
  <section aria-label={tr("motion.project")} className="flex h-full min-h-0 flex-col bg-[var(--surface)]">
    <header className="flex shrink-0 items-center border-b border-[var(--border)] px-3 py-1.5">
      <h2 className={head}>{tr("motion.project")}</h2>
    </header>
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2.5">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <h3 className={head}>{tr("motion.compositions")}</h3>
          <button type="button" aria-label={tr("motion.newComposition")} title={tr("motion.newComposition")} onClick={onNew} className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]">
            <Icon name="plus" size={12} />
          </button>
        </div>
        <ul aria-label={tr("motion.compositions")} className="flex flex-col gap-px">
          {compositions.map((d) => {
            const m = motionOf(d);
            return (
              <li key={d.id}>
                <button
                  type="button"
                  aria-current={d.id === activeId ? "true" : undefined}
                  onClick={() => onOpen(d.id)}
                  className={`flex w-full items-center gap-2 rounded-[5px] px-1.5 py-1 text-left ${d.id === activeId ? "bg-[var(--accent-soft)] text-[var(--text)]" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)]"}`}
                >
                  <Icon name={hasMotion(d) ? "play" : "image"} size={12} />
                  <span className="min-w-0 flex-1 truncate text-[11.5px]">{d.name}</span>
                  <span className="shrink-0 text-[10px] tabular-nums text-[var(--text-faint)]">{timecode(m.duration, m.fps)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex flex-col gap-1.5">
        <h3 className={head}>{tr("motion.addToComposition")}</h3>
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" className={add} onClick={onImport}>
            <Icon name="image" size={12} /> {tr("motion.importMedia")}
          </button>
          <button type="button" className={add} onClick={() => onAddLayer("text")}>
            <Icon name="text" size={12} /> {tr("common.text")}
          </button>
          <button type="button" className={add} onClick={() => onAddLayer("shape")}>
            <Icon name="shape" size={12} /> {tr("common.shape")}
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-col gap-1">
        <h3 className={head}>{tr("motion.media")}</h3>
        {media.length === 0 ? (
          <p className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("motion.noMediaYet")}</p>
        ) : (
          <ul aria-label={tr("motion.media")} className="grid grid-cols-2 gap-1.5">
            {media.map((m) => (
              <li key={m.src}>
                <button
                  type="button"
                  aria-label={tr("motion.addNameToTheComposition", { name: m.name })}
                  title={tr("motion.addNameToTheComposition", { name: m.name })}
                  onClick={() => onAddMedia(m)}
                  className="flex w-full flex-col gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-1 text-left hover:border-[var(--border-strong)]"
                >
                  <span className="flex h-14 items-center justify-center overflow-hidden rounded-[4px] bg-[var(--surface-3)]">
                    <img src={displayUrl(m.src)} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="min-w-0 flex-1 truncate text-[10.5px] text-[var(--text-dim)]">{m.name}</span>
                    <span className="shrink-0 text-[9.5px] tabular-nums text-[var(--text-faint)]">×{m.uses}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  </section>
);

export default MotionProject;
