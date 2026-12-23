import { useState } from "react";
import type { LabelDesign } from "../types";
import type { HomePrefs, HomeSort, ProjectsLoad, SavedPreset } from "../lib/home";
import { COMMON_PRESETS, editedAgo, hideProject, homeProjects, isStarter, moveProject, orderedProjects, ownProjects, sizeLabel } from "../lib/home";
import type { ProblemActions } from "./HomeProjectStates";
import { ProjectsAllHidden, ProjectsEmpty, ProjectsError, ProjectsLoading, ProjectsNotice } from "./HomeProjectStates";
import { PX_PER_MM } from "../lib/units";
import type { MenuEntry } from "./Menu";
import type { PresetChoice } from "./NewProjectDialog";
import Label from "./Label";
import { Button, InlineSelect } from "./controls";
import { Icon } from "./icons";
import { tr } from "../i18n";

interface HomeScreenProps {
  designs: LabelDesign[];
  activeDesign: LabelDesign;
  previewNumber: number;
  prefs: HomePrefs;
  onPrefs: (next: HomePrefs) => void;
  saved: SavedPreset[];
  onOpen: (id: string) => void;
  onNewProject: (choice?: PresetChoice) => void;
  onImport: () => void;
  onDelete: (id: string) => void;
  onSettings: () => void;
  onContinue: () => void;
  /** Open a menu of actions at a screen point. */
  onMenu: (x: number, y: number, items: MenuEntry[], label: string) => void;
  /** Where reading the saved projects stands. Unset: read. */
  load?: ProjectsLoad;
  /** What can be done when they could not be read. */
  problem?: Pick<ProblemActions, "onRetry" | "onRecover" | "onSaveDamaged" | "onDismiss">;
}

const READY: ProjectsLoad = { state: "ready" };

const THUMB_W = 216;
const THUMB_H = 150;

/** A live, scaled-down render of a design — the same Label that prints. */
const Thumbnail = ({ design, number }: { design: LabelDesign; number: number }) => {
  const scale = Math.min((THUMB_W - 24) / (design.width * PX_PER_MM), (THUMB_H - 24) / (design.height * PX_PER_MM));
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none flex items-center justify-center overflow-hidden bg-[var(--surface-2)]"
      style={{ height: THUMB_H }}
    >
      <div className="shadow-[0_4px_14px_rgba(0,0,0,0.25)]">
        <Label design={design} number={number} scale={scale} />
      </div>
    </div>
  );
};

const SORTS: { label: string; value: HomeSort }[] = [
  { get label() { return tr("homeScreen.lastEdited"); }, value: "recent" },
  { get label() { return tr("common.name"); }, value: "name" },
  { get label() { return tr("homeScreen.myOrder"); }, value: "custom" },
];

/**
 * The landing page: start a new project (common sizes and saved presets one
 * click away) or reopen a recent one. Previews can be reordered by dragging
 * or from each card's menu, and removed from Home without deleting anything.
 */
const HomeScreen = ({
  designs,
  activeDesign,
  previewNumber,
  prefs,
  onPrefs,
  saved,
  onOpen,
  onNewProject,
  onImport,
  onDelete,
  onSettings,
  onContinue,
  onMenu,
  load = READY,
  problem,
}: HomeScreenProps) => {
  // The untouched sample the editor opens with is not a project of the user's: alone, it leaves Home empty.
  const own = ownProjects(designs);
  const shown = homeProjects(own, prefs);
  const total = orderedProjects(own, prefs).length;
  const hiddenCount = own.filter((d) => prefs.hidden.includes(d.id)).length;
  const loading = load.state === "loading";
  const failed = load.state === "error" ? load : null;
  const problemActions: ProblemActions = {
    onRetry: problem?.onRetry ?? (() => undefined),
    onDismiss: problem?.onDismiss ?? (() => undefined),
    onRecover: problem?.onRecover,
    onSaveDamaged: problem?.onSaveDamaged,
    onImport,
    onNewProject: () => onNewProject(),
  };
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const quick = COMMON_PRESETS.slice(0, 6);

  const move = (id: string, to: number) => onPrefs(moveProject(own, prefs, id, to));

  const cardMenu = (design: LabelDesign, index: number): MenuEntry[] => [
    { label: tr("common.open"), onSelect: () => onOpen(design.id) },
    { kind: "separator" },
    { label: tr("homeScreen.moveToTheFront"), onSelect: () => move(design.id, 0), disabled: index === 0 },
    { label: tr("homeScreen.moveEarlier"), onSelect: () => move(design.id, index - 1), disabled: index === 0 },
    { label: tr("homeScreen.moveLater"), onSelect: () => move(design.id, index + 1), disabled: index >= total - 1 },
    { kind: "separator" },
    { label: tr("homeScreen.removeFromHome"), onSelect: () => onPrefs(hideProject(prefs, design.id)) },
    {
      label: tr("homeScreen.deleteProject"),
      onSelect: () => onDelete(design.id),
      danger: true,
      disabled: designs.length <= 1,
    },
  ];

  return (
    <main aria-label={tr("common.home")} className="home-screen flex min-h-0 flex-1 flex-col overflow-y-auto">
      <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-5">
        <span
          aria-hidden="true"
          className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--accent)] text-[11px] font-bold text-[var(--accent-text)]"
        >
          #
        </span>
        <h1 className="text-[13px] font-semibold">{tr("homeScreen.labelStudio")}</h1>
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="ghost" onClick={onImport} title={tr("homeScreen.openASavedDesignFileOr")}>
            <Icon name="folderOpen" size={13} /> {tr("homeScreen.openFile")}
          </Button>
          <Button variant="ghost" onClick={onSettings} title={tr("homeScreen.chooseHowManyProjectsShowHere")}>
            <Icon name="gear" size={13} /> {tr("homeScreen.homeSettings")}
          </Button>
          <Button onClick={onContinue} title={tr("homeScreen.backToName", { name: activeDesign.name })}>
            {tr("homeScreen.continueEditing")}
          </Button>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-7">
        {/* ---------- start ---------- */}
        <section aria-labelledby="home-new" className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 id="home-new" className="text-[15px] font-semibold">
              {tr("homeScreen.startANewProject")}
            </h2>
            <Button variant="primary" onClick={() => onNewProject()}>
              <Icon name="plus" size={13} /> {tr("homeScreen.newProject")}
            </Button>
          </div>
          <ul aria-label={tr("homeScreen.quickStart")} className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
            {[
              ...saved.slice(0, 4).map((p) => ({
                id: `saved:${p.id}`,
                label: p.label,
                tag: tr("homeScreen.saved"),
                s: p.settings,
                choice: { kind: "saved", id: p.id } as PresetChoice,
              })),
              ...quick.map((p) => ({
                id: p.key,
                label: p.label,
                tag: "",
                s: p.settings,
                choice: { kind: "common", key: p.key } as PresetChoice,
              })),
            ].map((tile) => {
              const k = 46 / Math.max(tile.s.width, tile.s.height);
              return (
                <li key={tile.id}>
                  <button
                    type="button"
                    onClick={() => onNewProject(tile.choice)}
                    className="flex h-full w-full flex-col items-center gap-2 rounded-[calc(var(--radius)+2px)] border border-[var(--border)] bg-[var(--surface)] px-3 pb-2.5 pt-3.5 text-center transition-colors hover:border-[var(--accent)] hover:bg-[var(--surface-2)]"
                  >
                    <span aria-hidden="true" className="flex h-12 items-center justify-center">
                      <span
                        className="block border border-[var(--border-strong)]"
                        style={{
                          width: tile.s.width * k,
                          height: tile.s.height * k,
                          background: tile.s.background,
                          borderRadius: Math.min(tile.s.cornerRadius * k, (Math.min(tile.s.width, tile.s.height) * k) / 2),
                        }}
                      />
                    </span>
                    <span className="text-[11.5px] font-medium leading-tight text-[var(--text)]">{tile.label}</span>
                    <span className="text-[10.5px] text-[var(--text-faint)]">
                      {tile.tag ? `${tile.tag} · ` : ""}
                      {sizeLabel(tile.s)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* ---------- recent ---------- */}
        <section aria-labelledby="home-recent" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="home-recent" className="text-[15px] font-semibold">
              {tr("homeScreen.recentProjects")}
            </h2>
            {/* A count of nothing, and a way to sort it, say nothing: they wait for projects. */}
            {!loading && own.length > 0 && (
              <span className="text-[11px] text-[var(--text-faint)]">
                {tr("homeScreen.showingCountOfTotalHiddencountHidden", { count: shown.length < total ? shown.length : "", total, count2: shown.length < total, hiddenCount: hiddenCount > 0 ? hiddenCount : "", hasHiddenCount: hiddenCount > 0 })}
              </span>
            )}
            {!loading && shown.length > 1 && (
              <div className="ml-auto">
                <InlineSelect<HomeSort>
                  label={tr("homeScreen.sort")}
                  value={prefs.sort}
                  options={SORTS}
                  onChange={(sort) => onPrefs({ ...prefs, sort })}
                  width="7.5rem"
                />
              </div>
            )}
          </div>

          {failed && own.length > 0 && !loading && <ProjectsNotice problem={failed} actions={problemActions} />}

          {loading ? (
            <ProjectsLoading />
          ) : failed && own.length === 0 ? (
            <ProjectsError problem={failed} actions={problemActions} />
          ) : own.length === 0 ? (
            <ProjectsEmpty onNewProject={() => onNewProject()} onImport={onImport} onSample={designs.some(isStarter) ? onContinue : undefined} />
          ) : shown.length === 0 ? (
            <ProjectsAllHidden hiddenCount={hiddenCount} onShow={() => onPrefs({ ...prefs, hidden: [] })} />
          ) : (
            <ul
              aria-label={tr("homeScreen.projects")}
              className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] gap-4"
              onDragOver={(e) => dragId && e.preventDefault()}
            >
              {shown.map((design, index) => {
                const layers = design.elements.length;
                return (
                  <li
                    key={design.id}
                    draggable
                    aria-label={design.name}
                    onDragStart={(e) => {
                      setDragId(design.id);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", design.id);
                    }}
                    onDragOver={(e) => {
                      if (!dragId) return;
                      e.preventDefault();
                      if (dropAt !== index) setDropAt(index);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragId && dragId !== design.id) move(dragId, index);
                      setDragId(null);
                      setDropAt(null);
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setDropAt(null);
                    }}
                    className={`group relative flex flex-col overflow-hidden rounded-[calc(var(--radius)+2px)] border bg-[var(--surface)] transition-[border-color,opacity,box-shadow] ${
                      dropAt === index && dragId && dragId !== design.id
                        ? "border-[var(--accent)] shadow-[0_0_0_2px_var(--accent-soft)]"
                        : "border-[var(--border)] hover:border-[var(--border-strong)]"
                    } ${dragId === design.id ? "opacity-40" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => onOpen(design.id)}
                      aria-label={tr("homeScreen.openName", { name: design.name })}
                      // A button lays its content out from the start edge unless told to: stretched, the picture fills the card.
                      className="flex flex-col items-stretch text-left"
                    >
                      <Thumbnail design={design} number={previewNumber} />
                      <span className="flex flex-col gap-0.5 border-t border-[var(--border)] px-3 py-2">
                        <span className="truncate text-[12px] font-medium text-[var(--text)]">
                          {design.name}
                          {design.id === activeDesign.id && (
                            <span className="ml-1.5 rounded-[3px] bg-[var(--accent-soft)] px-1 text-[9.5px] font-semibold text-[var(--accent)]">
                              {tr("homeScreen.openTag")}
                            </span>
                          )}
                        </span>
                        <span className="truncate text-[10.5px] text-[var(--text-faint)]">
                          {tr("homeScreen.designLayersLayerUpdatedat", { design: sizeLabel(design), layers, updatedAt: design.updatedAt ? editedAgo(design.updatedAt) : "", updatedAt2: !!(design.updatedAt) })}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={tr("homeScreen.actionsForName", { name: design.name })}
                      title={tr("homeScreen.moveRemoveFromHomeOrDelete")}
                      onClick={(e) => {
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        onMenu(r.left, r.bottom + 4, cardMenu(design, index), tr("homeScreen.nameActions", { name: design.name }));
                      }}
                      className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-[5px] bg-[var(--surface)] text-[var(--text-dim)] opacity-70 shadow transition-opacity hover:text-[var(--text)] group-hover:opacity-100 focus:opacity-100"
                    >
                      <Icon name="more" size={13} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {!loading && shown.length > 0 && shown.length < total && (
            <p className="text-[11px] text-[var(--text-faint)]">
              {tr("homeScreen.totalMoreNotShown", { total: total - shown.length })}
              <button type="button" className="underline hover:text-[var(--text)]" onClick={onSettings}>
                {tr("homeScreen.showMoreInHomeSettings")}
              </button>
              .
            </p>
          )}
        </section>
      </div>
    </main>
  );
};

export default HomeScreen;
