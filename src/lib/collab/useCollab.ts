/**
 * Collaboration in the editor: the account, the shared project that is
 * open, and everything between it and the editor's own state.
 *
 * Opening a shared project puts its document in the editor in place of this
 * person's own workspace — which stays in the browser's storage, untouched,
 * and comes back when the project is left (or ends: removed, deleted,
 * signed out). While it is open:
 * - nothing is written to the workspace in storage, and there is no
 *   autosave: the project lives on the server;
 * - every change to the work goes to the server, and everyone else's comes
 *   in (see session.ts) — checked like a file being opened (sanitize.ts);
 * - someone who may only view can't change the work: the change is refused
 *   before it happens, with a note saying why;
 * - where this person is and what they have selected goes to everyone else.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AppState, LabelDesign } from "../../types";
import type { Change, Doc } from "./changes";
import { applyChanges, diffDocs } from "./changes";
import type { ProjectSummary } from "./client";
import { api, CollabError, getAccountState, setAccountState, socketUrl, useAccountState } from "./client";
import type { Presence, Role } from "./protocol";
import { canEdit } from "./protocol";
import { sanitizeChanges } from "./sanitize";
import type { EndReason, SessionInfo, Store } from "./session";
import { CollabSession } from "./session";
import { loadState, normalizeState } from "../storage";
import { DEFAULT_PRINT, NO_BORDER } from "../defaults";
import { newId } from "../units";
import { getPointerMm, subscribe as subscribePointer } from "../pointerStore";
import { artboardsOf } from "../artboards";
import { tr } from "../../i18n";
import { useUnsavedWork } from "../../components/useUnsavedWork";

/** What the hook needs of the editor. */
export interface CollabEditor {
  liveApp: () => AppState;
  loadProject: (doc: { state: AppState; selections: Record<string, never> }, opts: { label: string; history: "reset" | "step" }) => AppState;
  applyRemote: (change: { app: (app: AppState) => AppState; designs: (designs: LabelDesign[]) => LabelDesign[] }) => void;
  setEditGuard: (guard: ((prev: AppState, next: AppState) => boolean) | null) => void;
  setPersisting: (on: boolean) => void;
}

export interface CollabDeps {
  editor: CollabEditor;
  state: AppState;
  activeDesign: LabelDesign;
  selectedIds: string[];
  tool: string;
  notify: (tone: "info" | "error", message: string) => void;
  /** A shared project was opened: show the editor (not Home). */
  onOpened?: () => void;
  /** Ask the person to sign in (a link to join arrived while signed out). */
  onNeedSignIn?: () => void;
}

/** The shared part of the editor's state. */
export const docOf = (app: AppState): Doc => ({ designs: app.designs as unknown as Doc["designs"], print: app.print as unknown as Doc["print"] });

const applyToApp = (app: AppState, changes: readonly Change[]): AppState => {
  if (changes.length === 0) return app;
  const next = applyChanges(docOf(app), changes);
  return { ...app, designs: next.designs as unknown as LabelDesign[], print: next.print as unknown as AppState["print"] };
};

/** A blank design: what a shared project shows if everyone deleted every design at once. */
const blankDesign = (name: string): LabelDesign => ({ id: newId(), name, width: 100, height: 60, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, elements: [], fonts: [] });

const PENDING_JOIN = "label-number-generator:collab:join";

/** Re-render with a session store's value (or `fallback` while there is no session). */
export const useStore = <T,>(store: Store<T> | null | undefined, fallback: T): T =>
  useSyncExternalStore(
    useCallback((listener: () => void) => (store ? store.subscribe(listener) : () => {}), [store]),
    () => (store ? store.get() : fallback),
    () => fallback
  );

export const useCollab = ({ editor, state, activeDesign, selectedIds, tool, notify, onOpened, onNeedSignIn }: CollabDeps) => {
  const account = useAccountState();
  const [session, setSession] = useState<CollabSession | null>(null);
  const sessionRef = useRef<CollabSession | null>(null);
  sessionRef.current = session;
  const info = useStore<SessionInfo | null>(session?.info, null);
  const latest = useRef({ editor, notify, onOpened, onNeedSignIn });
  latest.current = { editor, notify, onOpened, onNeedSignIn };

  /** Leave the shared project's document for this person's own workspace, as storage kept it. */
  const restoreWorkspace = useCallback(() => {
    const { editor: e } = latest.current;
    e.setEditGuard(null);
    const saved = loadState();
    if (saved) e.loadProject({ state: saved, selections: {} }, { label: tr("collab.backToYourWork"), history: "reset" });
    e.setPersisting(true);
  }, []);

  const endedMessage = (reason: EndReason): string | null => {
    switch (reason) {
      case "removed":
        return tr("collab.session.removed");
      case "deleted":
        return tr("collab.session.deleted");
      case "signed-out":
      case "unauthorized":
        return tr("collab.session.signedOut");
      case "forbidden":
      case "not-found":
        return tr("collab.session.notFound");
      case "version":
        return tr("collab.session.version");
      case "left":
        return null;
      default:
        return tr("collab.session.ended");
    }
  };

  /** Open a shared project in place of the workspace. */
  const openProject = useCallback(
    (projectId: string) => {
      const acct = getAccountState();
      if (!acct.token) {
        latest.current.onNeedSignIn?.();
        return;
      }
      sessionRef.current?.leave();
      const { editor: e } = latest.current;
      // Off before the project's document arrives: the workspace in storage stays as it is.
      e.setPersisting(false);
      let opened = false;
      const s: CollabSession = new CollabSession(socketUrl(acct.server), acct.token, projectId, {
        live: () => docOf(latest.current.editor.liveApp()),
        welcome: (doc, welcome) => {
          const normalized = normalizeState({ version: 1, designs: doc.designs, print: doc.print, activeId: doc.designs[0]?.id });
          const app: AppState = normalized ?? { version: 1, designs: [blankDesign(welcome.project?.name ?? "")], activeId: null, print: { ...DEFAULT_PRINT } };
          latest.current.editor.loadProject({ state: { ...app, activeId: app.designs[0]?.id ?? null }, selections: {} }, { label: tr("collab.openedProject"), history: "reset" });
          opened = true;
          setAccountState({ activeProject: projectId });
          latest.current.onOpened?.();
          latest.current.notify("info", welcome.role === "viewer" ? tr("collab.openedViewOnly", { name: welcome.project?.name ?? "" }) : tr("collab.openedName", { name: welcome.project?.name ?? "" }));
        },
        remote: (changes) => {
          const ed = latest.current.editor;
          const checked = sanitizeChanges(ed.liveApp(), changes);
          const forHistory = checked.filter((c) => c.t !== "pset");
          ed.applyRemote({
            app: (app) => applyToApp(app, checked),
            designs: (designs) => applyChanges({ designs: designs as unknown as Doc["designs"], print: {} }, forHistory).designs as unknown as LabelDesign[],
          });
          // Everyone deleted every design at once: start a blank one, for everyone.
          const now = ed.liveApp();
          if (!now.designs.some((d) => !d.smartContentOf) && canEdit(s.role)) {
            const blank = blankDesign(s.info.get().project?.name ?? "");
            ed.applyRemote({ app: (app) => ({ ...app, designs: [blank, ...app.designs], activeId: blank.id }), designs: (ds) => ds });
            s.localChanged();
          }
          return checked;
        },
        role: (role: Role) => latest.current.notify("info", canEdit(role) ? tr("collab.youCanNowEdit") : tr("collab.youCanNowOnlyView")),
        ended: (reason) => {
          if (sessionRef.current === s) setSession(null);
          setAccountState({ activeProject: null });
          // Back to this person's own work — or, if the project never opened, saving simply resumes.
          if (opened) restoreWorkspace();
          else {
            latest.current.editor.setEditGuard(null);
            latest.current.editor.setPersisting(true);
          }
          const message = endedMessage(reason);
          if (message) latest.current.notify(reason === "left" ? "info" : "error", message);
        },
        problem: (kind) =>
          latest.current.notify(
            "error",
            kind === "view-only" ? tr("collab.viewOnlyChangeUndone") : kind === "too-large" ? tr("collab.tooLargeToShare") : tr("collab.changeRefused")
          ),
      });
      setSession(s);
    },
    [restoreWorkspace]
  );

  const leave = useCallback(() => {
    sessionRef.current?.leave();
  }, []);

  /** Make the document on screen (with its artboards) a shared project, owned by this person, and open it. */
  const shareCurrent = useCallback(
    async (name: string): Promise<ProjectSummary> => {
      const app = latest.current.editor.liveApp();
      const active = app.designs.find((d) => d.id === app.activeId) ?? app.designs[0];
      const designs = artboardsOf(app.designs, active).filter((d) => !d.smartContentOf);
      const { project } = await api.createProject(name, { designs: designs as unknown as Doc["designs"], print: app.print as unknown as Doc["print"] });
      openProject(project.id);
      return project;
    },
    [openProject]
  );

  /* ---------- view only ---------- */

  const role = info?.role ?? null;
  const live = !!session && info?.status !== "ended";
  const lastRefusal = useRef(0);
  useEffect(() => {
    if (!live || canEdit(role)) {
      editor.setEditGuard(null);
      return;
    }
    editor.setEditGuard((prev, next) => {
      if (prev.designs === next.designs && prev.print === next.print) return true;
      if (diffDocs(docOf(prev), docOf(next)).length === 0) return true;
      const now = Date.now();
      if (now - lastRefusal.current > 4000) {
        lastRefusal.current = now;
        latest.current.notify("info", tr("collab.viewOnlyCantChange"));
      }
      return false;
    });
    return () => editor.setEditGuard(null);
  }, [live, role, editor]);

  /* ---------- the editor's changes go out ---------- */

  useEffect(() => {
    session?.localChanged();
  }, [session, state.designs, state.print]);

  /* ---------- where this person is ---------- */

  const presence = useRef<Presence>({ designId: null, cursor: null, selection: [], tool: "" });
  useEffect(() => {
    if (!session) return;
    presence.current = { ...presence.current, designId: activeDesign.id, selection: selectedIds.slice(0, 200), tool };
    session.setPresence(presence.current);
  }, [session, activeDesign.id, selectedIds, tool]);
  useEffect(() => {
    if (!session) return;
    return subscribePointer(() => {
      const at = getPointerMm();
      presence.current = { ...presence.current, cursor: at ? { x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100 } : null };
      session.setPresence(presence.current);
    });
  }, [session]);

  /* ---------- coming back ---------- */

  // The project open when the page was left opens again; an invite link in the address joins its project.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    const joinToken = url.searchParams.get("join");
    if (joinToken) {
      url.searchParams.delete("join");
      window.history.replaceState(null, "", url.toString());
      try {
        sessionStorage.setItem(PENDING_JOIN, joinToken);
      } catch {
        // Kept for this load only.
      }
    }
    const acct = getAccountState();
    if (!acct.token) {
      if (joinToken) latest.current.onNeedSignIn?.();
      return;
    }
    if (!joinToken && acct.activeProject) openProject(acct.activeProject);
  }, [openProject]);

  /** Join with a link token (from the address, or pasted), once signed in. */
  const join = useCallback(
    async (token: string) => {
      const { project } = await api.join(token);
      openProject(project.id);
      return project;
    },
    [openProject]
  );

  // Signed in with a link waiting: join it.
  useEffect(() => {
    if (!account.token) return;
    let pending: string | null = null;
    try {
      pending = sessionStorage.getItem(PENDING_JOIN);
      sessionStorage.removeItem(PENDING_JOIN);
    } catch {
      pending = null;
    }
    if (!pending) return;
    join(pending).catch((error: unknown) => latest.current.notify("error", error instanceof CollabError ? error.message : tr("collab.errors.linkInvalid")));
  }, [account.token, join]);

  // Signed out (here or elsewhere): the shared project closes.
  useEffect(() => {
    if (!account.token) sessionRef.current?.leave();
  }, [account.token]);

  // Edits made while the connection is down live only here until it comes back: leaving now loses them.
  useUnsavedWork(() => (sessionRef.current?.unsent() ? { what: tr("unsavedWork.sharedEditsNotSent"), document: null } : null));

  // Leaving the page: what was waiting to be sent goes first.
  useEffect(() => {
    const flush = () => sessionRef.current?.flush();
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  return useMemo(
    () => ({
      account,
      session,
      info,
      live,
      role,
      canEdit: !live || canEdit(role),
      openProject,
      leave,
      shareCurrent,
      join,
    }),
    [account, session, info, live, role, openProject, leave, shareCurrent, join]
  );
};

export type Collab = ReturnType<typeof useCollab>;
