import type { ReactNode } from "react";
import type { ProjectsLoad } from "../lib/home";
import { Button } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";

/**
 * What Home's Recent projects shows when it has no grid of projects to
 * show: a placeholder while they are read, an invitation when there are
 * none yet, and what went wrong — and what to do — when they could not be
 * read. Each fills the place the grid would, so the page never jumps and
 * never stands empty.
 */

/** The height of a project card's picture (HomeScreen's THUMB_H): a placeholder is exactly a card. */
const THUMB_H = 150;

const panel = "flex flex-col items-center rounded-[calc(var(--radius)+2px)] border px-6 py-10 text-center";

/** How many placeholder cards stand in for the projects being read: a row or so, whatever the width. */
const PLACEHOLDERS = 4;

/** Cards the shape of project cards, pulsing gently: the projects are being read. */
export const ProjectsLoading = () => (
  <div role="status" aria-live="polite" aria-busy="true" data-testid="projects-loading">
    <span className="sr-only">{tr("homeStates.loadingYourProjects")}</span>
    <ul aria-hidden="true" className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] gap-4">
      {Array.from({ length: PLACEHOLDERS }, (_, i) => (
        <li
          key={i}
          className="flex flex-col overflow-hidden rounded-[calc(var(--radius)+2px)] border border-[var(--border)] bg-[var(--surface)]"
          // Each a beat behind the last, so the row reads as one wave rather than a blink.
          style={{ opacity: 1 - i * 0.18 }}
        >
          <div className="home-skeleton flex items-center justify-center bg-[var(--surface-2)]" style={{ height: THUMB_H, animationDelay: `${i * 120}ms` }}>
            <span className="block h-[62%] w-[58%] rounded-[3px] bg-[var(--surface-3)]" />
          </div>
          <div className="flex flex-col gap-2 border-t border-[var(--border)] px-3 py-2.5">
            <span className="home-skeleton block h-3 w-3/5 rounded-full bg-[var(--surface-3)]" style={{ animationDelay: `${i * 120}ms` }} />
            <span className="home-skeleton block h-2.5 w-2/5 rounded-full bg-[var(--surface-2)]" style={{ animationDelay: `${i * 120}ms` }} />
          </div>
        </li>
      ))}
    </ul>
  </div>
);

/** A few labels, fanned out: what will be here. */
const LabelsArt = () => (
  <svg aria-hidden="true" width="132" height="84" viewBox="0 0 132 84" fill="none" className="text-[var(--border-strong)]">
    <rect x="14" y="20" width="62" height="44" rx="4" transform="rotate(-9 45 42)" fill="var(--surface-2)" stroke="currentColor" strokeWidth="1.5" />
    <rect x="56" y="18" width="62" height="44" rx="4" transform="rotate(8 87 40)" fill="var(--surface-2)" stroke="currentColor" strokeWidth="1.5" />
    <rect x="30" y="14" width="72" height="52" rx="5" fill="var(--surface)" stroke="currentColor" strokeWidth="1.5" />
    <path d="M40 28h34M40 37h22" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="76" y="48" width="18" height="10" rx="2" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.2" />
    <path d="M110 12v10M105 17h10" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

/** No projects yet: what Home is for, and the ways to begin. */
export const ProjectsEmpty = ({
  onNewProject,
  onImport,
  onSample,
}: {
  onNewProject: () => void;
  onImport: () => void;
  /** Open the sample label the editor starts with, when it is there to open. */
  onSample?: () => void;
}) => (
  <div className={`${panel} gap-4 border-dashed border-[var(--border-strong)] bg-[var(--surface)]`} data-testid="projects-empty">
    <LabelsArt />
    <div className="flex max-w-md flex-col gap-1.5">
      <h3 className="text-[14px] font-semibold text-[var(--text)]">{tr("homeStates.noProjectsYet")}</h3>
      <p className="text-[12px] leading-relaxed text-[var(--text-dim)]">{tr("homeStates.startOneAndItIsKept")}</p>
    </div>
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button variant="primary" onClick={onNewProject}>
        <Icon name="plus" size={13} /> {tr("homeStates.startANewProject")}
      </Button>
      <Button onClick={onImport}>
        <Icon name="folderOpen" size={13} /> {tr("homeScreen.openFile")}
      </Button>
    </div>
    {onSample && (
      <p className="text-[11px] text-[var(--text-faint)]">
        {tr("homeStates.notSureWhereToStart")}{" "}
        <button type="button" className="text-[var(--accent)] underline-offset-2 hover:underline" onClick={onSample}>
          {tr("homeStates.lookAroundTheSampleLabel")}
        </button>
      </p>
    )}
  </div>
);

/** Every project has been removed from Home: say so, and offer them back. */
export const ProjectsAllHidden = ({ hiddenCount, onShow }: { hiddenCount: number; onShow: () => void }) => (
  <div className={`${panel} gap-3 border-dashed border-[var(--border)]`} data-testid="projects-hidden">
    <p className="text-[12px] text-[var(--text-dim)]">{tr("homeStates.yourProjectsAreHiddenFromHome", { hiddenCount })}</p>
    <Button onClick={onShow}>{tr("homeScreen.showHiddencountHidden", { hiddenCount })}</Button>
  </div>
);

export interface ProblemActions {
  /** Read the projects again. */
  onRetry: () => void;
  onImport: () => void;
  onNewProject: () => void;
  /** File ▸ Autosave & recovery…, when there are autosaved versions to go back to. */
  onRecover?: () => void;
  /** Save the copy that could not be read to a file, when there is one. */
  onSaveDamaged?: () => void;
  /** Let the problem go (a damaged copy put aside is dropped). */
  onDismiss: () => void;
}

type Problem = Extract<ProjectsLoad, { state: "error" }>;

const problemTitle = (p: Problem): string =>
  p.reason === "damaged" ? tr("homeStates.yourSavedProjectsCouldntBeRead") : p.reason === "blocked" ? tr("homeStates.thisBrowserIsBlockingStorage") : tr("homeStates.theAutosaveCouldntBeRead");

const problemText = (p: Problem, canRecover: boolean): string =>
  p.reason === "damaged"
    ? tr("homeStates.damagedExplanation", { canRecover })
    : p.reason === "blocked"
      ? tr("homeStates.blockedExplanation")
      : tr("homeStates.autosaveExplanation", { detail: p.detail ?? "", hasDetail: !!p.detail });

/** The ways out of a problem, the most useful first. */
const problemButtons = (p: Problem, a: ProblemActions, primaryFirst: boolean): ReactNode[] => {
  const out: ReactNode[] = [];
  const first = (key: string, label: string, onClick: () => void) =>
    out.push(
      <Button key={key} variant={primaryFirst && out.length === 0 ? "primary" : "default"} onClick={onClick}>
        {label}
      </Button>
    );
  // A damaged copy reads the same however often it is tried: what helps is an older version, or the copy itself.
  if (p.reason !== "damaged") first("retry", tr("homeStates.tryAgain"), a.onRetry);
  if (a.onRecover) first("recover", tr("homeStates.restoreFromAutosave"), a.onRecover);
  if (p.reason === "damaged" && a.onSaveDamaged) first("save", tr("homeStates.downloadTheDamagedCopy"), a.onSaveDamaged);
  return out;
};

/** The projects could not be read, and there are none to show: what happened, and what can be done. */
export const ProjectsError = ({ problem, actions }: { problem: Problem; actions: ProblemActions }) => (
  <div role="alert" className={`${panel} gap-4 border-[var(--danger)] bg-[var(--surface)]`} data-testid="projects-error">
    <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
      <Icon name="warning" size={20} />
    </span>
    <div className="flex max-w-lg flex-col gap-1.5">
      <h3 className="text-[14px] font-semibold text-[var(--text)]">{problemTitle(problem)}</h3>
      <p className="text-[12px] leading-relaxed text-[var(--text-dim)]">{problemText(problem, !!actions.onRecover)}</p>
    </div>
    <div className="flex flex-wrap items-center justify-center gap-2">
      {problemButtons(problem, actions, true)}
      <Button onClick={actions.onImport}>
        <Icon name="folderOpen" size={13} /> {tr("homeScreen.openFile")}
      </Button>
      <Button onClick={actions.onNewProject}>
        <Icon name="plus" size={13} /> {tr("homeStates.startANewProject")}
      </Button>
    </div>
    {problem.reason === "damaged" && (
      <button type="button" className="text-[11px] text-[var(--text-faint)] underline-offset-2 hover:text-[var(--text)] hover:underline" onClick={actions.onDismiss}>
        {tr("homeStates.discardTheDamagedCopy")}
      </button>
    )}
  </div>
);

/** Something could not be read, but there are projects to show: said above them, in a line. */
export const ProjectsNotice = ({ problem, actions }: { problem: Problem; actions: ProblemActions }) => (
  <div
    role="alert"
    data-testid="projects-notice"
    className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius)] border border-[var(--danger)] bg-[var(--danger-soft)] px-3 py-2"
  >
    <span aria-hidden="true" className="text-[var(--danger)]">
      <Icon name="warning" size={14} />
    </span>
    <p className="min-w-[14rem] flex-1 text-[11.5px] leading-snug text-[var(--text)]">
      <strong className="font-semibold">{problemTitle(problem)}.</strong> {tr("homeStates.noticeProjectsBelow", { reason: problem.reason })}
    </p>
    <div className="flex flex-wrap items-center gap-1.5">
      {problemButtons(problem, actions, false)}
      <Button variant="ghost" onClick={actions.onDismiss}>
        {tr("homeStates.dismiss")}
      </Button>
    </div>
  </div>
);
