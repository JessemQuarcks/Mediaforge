/**
 * A shared project, open: the live connection to its room on the
 * collaboration server.
 *
 * - Edits go both ways through a `SyncCore`: the editor's own, a few times
 *   a second; everyone else's, as they arrive.
 * - If the connection drops, it comes back by itself (sooner, then less
 *   often). Edits made meanwhile aren't lost: once back, whatever this
 *   editor has that the server didn't (as far as it last knew) is laid
 *   over the server's document and sent.
 * - Where everyone is — their pointer, their selection — comes and goes as
 *   presence, a few times a second at most.
 * - Comments are asked for and answered.
 * - What others did is kept as a short activity feed, and the layers they
 *   just changed are marked for a moment.
 *
 * Each kind of news has a store of its own, so a part of the editor that
 * shows pointers re-renders as pointers move — and nothing else does.
 */
import type { Change, Doc } from "./changes";
import { applyChanges, diffDocs } from "./changes";
import type { CommentAction, CommentThread, Peer, Presence, ProjectInfo, PublicUser, Role, ServerMessage } from "./protocol";
import { EMPTY_PRESENCE, PROTOCOL_VERSION, canEdit } from "./protocol";
import { SyncCore } from "./sync";

export type SessionStatus = "connecting" | "live" | "reconnecting" | "ended";
export type EndReason = Extract<ServerMessage, { t: "bye" }>["reason"] | "left";

export interface SessionInfo {
  status: SessionStatus;
  projectId: string;
  project: ProjectInfo | null;
  user: PublicUser | null;
  role: Role | null;
  clientId: string | null;
  ended: EndReason | null;
}

export type ActivityKind = "added" | "deleted" | "moved" | "resized" | "edited-text" | "changed" | "reordered" | "added-design" | "deleted-design" | "changed-design" | "print";

export interface ActivityItem {
  id: number;
  at: number;
  user: PublicUser;
  kind: ActivityKind;
  /** What it was done to: a layer's or design's name. */
  target: string;
  /** How many layers (when more than one). */
  count: number;
  designId: string | null;
  elementIds: string[];
}

export interface SessionHooks {
  /** The editor's shared document now. */
  live(): Doc;
  /** The first welcome: the editor shows the project's document. */
  welcome(doc: Doc, info: SessionInfo): void;
  /** Changes to apply to the editor (after any of its own were sent); returns them as applied (checked). */
  remote(changes: Change[]): Change[];
  /** What this person may do changed. */
  role?(role: Role): void;
  /** The session is over, and why. */
  ended?(reason: EndReason): void;
  /** An edit of ours was refused, or couldn't be sent. */
  problem?(kind: "view-only" | "invalid" | "too-large"): void;
}

/** A store: something to subscribe to, and its value now. */
export class Store<T> {
  private value: T;
  private listeners = new Set<() => void>();
  constructor(value: T) {
    this.value = value;
  }
  get = (): T => this.value;
  set(value: T) {
    if (value === this.value) return;
    this.value = value;
    this.listeners.forEach((l) => l());
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export interface SessionOptions {
  /** How often local edits are sent, at most (ms). */
  sendMs?: number;
  /** How often presence is sent, at most (ms). */
  presenceMs?: number;
  /** The largest message sent (bytes, near enough). */
  maxMessage?: number;
  /** A WebSocket maker (tests). */
  socket?: (url: string) => WebSocket;
}

const TERMINAL: ReadonlySet<EndReason> = new Set(["removed", "deleted", "signed-out", "unauthorized", "forbidden", "not-found", "version", "invalid", "replaced", "left"]);
const ACTIVITY_LIMIT = 100;
/** Edits of one kind to one thing by one person this close together are one entry in the feed. */
const COALESCE_MS = 4000;
/** How long a layer someone else changed stays marked (ms). */
export const FLASH_MS = 1600;

export class CollabSession {
  readonly info: Store<SessionInfo>;
  readonly peers = new Store<Peer[]>([]);
  readonly threads = new Store<CommentThread[]>([]);
  readonly activity = new Store<ActivityItem[]>([]);
  /** Layer id → who changed it and when (for a brief outline in their colour). */
  readonly flashes = new Store<Map<string, { color: string; at: number }>>(new Map());

  private url: string;
  private token: string;
  private hooks: SessionHooks;
  private options: Required<Omit<SessionOptions, "socket">> & Pick<SessionOptions, "socket">;
  private ws: WebSocket | null = null;
  private sync: SyncCore | null = null;
  /** The server's document as last known: what came from it, and what of ours it confirmed. */
  private confirmed: Doc | null = null;
  private welcomed = false;
  private attempts = 0;
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastHeard = 0;
  private presence: Presence = EMPTY_PRESENCE;
  private sentPresence = "";
  private refs = 0;
  private waiting = new Map<number, { resolve: (thread: CommentThread | null) => void; reject: (reason: string) => void; deleting?: string }>();
  private activityIds = 0;

  constructor(server: string, token: string, projectId: string, hooks: SessionHooks, options: SessionOptions = {}) {
    this.url = server;
    this.token = token;
    this.hooks = hooks;
    this.options = { sendMs: 60, presenceMs: 50, maxMessage: 15 * 1024 * 1024, ...options };
    this.info = new Store<SessionInfo>({ status: "connecting", projectId, project: null, user: null, role: null, clientId: null, ended: null });
    this.connect();
  }

  get role(): Role | null {
    return this.info.get().role;
  }

  private patchInfo(patch: Partial<SessionInfo>) {
    this.info.set({ ...this.info.get(), ...patch });
  }

  /* ---------- the connection ---------- */

  private connect() {
    const ws = this.options.socket ? this.options.socket(this.url) : new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: "hello", v: PROTOCOL_VERSION, token: this.token, project: this.info.get().projectId }));
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.lastHeard = Date.now();
      let m: ServerMessage;
      try {
        m = JSON.parse(String(e.data)) as ServerMessage;
      } catch {
        return;
      }
      this.handle(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopHeartbeat();
      if (this.info.get().status === "ended") return;
      this.patchInfo({ status: "reconnecting" });
      // Everyone else's pointers are no longer live.
      this.peers.set([]);
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    const delay = Math.min(10_000, 500 * 2 ** this.attempts) * (0.75 + Math.random() * 0.5);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.info.get().status !== "ended") this.connect();
    }, delay);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.lastHeard = Date.now();
    this.heartbeat = setInterval(() => {
      // Nothing heard for a long while: the connection is dead even if it doesn't know it.
      if (Date.now() - this.lastHeard > 45_000) {
        this.ws?.close();
        return;
      }
      this.raw({ t: "ping" });
    }, 20_000);
  }

  private stopHeartbeat() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  private raw(message: unknown): boolean {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  /** Leave the project: the connection ends, and doesn't come back. */
  leave() {
    this.end("left");
  }

  private end(reason: EndReason) {
    if (this.info.get().status === "ended") return;
    this.flush();
    this.patchInfo({ status: "ended", ended: reason });
    for (const t of [this.sendTimer, this.presenceTimer, this.reconnectTimer]) if (t) clearTimeout(t);
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    for (const w of this.waiting.values()) w.reject("ended");
    this.waiting.clear();
    this.peers.set([]);
    this.hooks.ended?.(reason);
  }

  /* ---------- what arrives ---------- */

  private handle(m: ServerMessage) {
    switch (m.t) {
      case "welcome":
        return this.onWelcome(m);
      case "ops":
        return this.onOps(m);
      case "rejected":
        return this.onRejected(m.id, m.reason);
      case "presence":
        return this.peers.set(this.peers.get().map((p) => (p.clientId === m.clientId ? { ...p, presence: m.p } : p)));
      case "join": {
        const others = this.peers.get().filter((p) => p.clientId !== m.peer.clientId);
        return this.peers.set([...others, m.peer]);
      }
      case "leave":
        return this.peers.set(this.peers.get().filter((p) => p.clientId !== m.clientId));
      case "thread": {
        const list = this.threads.get();
        const at = list.findIndex((t) => t.id === m.thread.id);
        this.threads.set(at >= 0 ? list.map((t) => (t.id === m.thread.id ? m.thread : t)) : [...list, m.thread]);
        if (m.ref !== undefined) {
          this.waiting.get(m.ref)?.resolve(m.thread);
          this.waiting.delete(m.ref);
        }
        return;
      }
      case "thread-deleted": {
        this.threads.set(this.threads.get().filter((t) => t.id !== m.id));
        for (const [ref, w] of this.waiting) {
          if (w.deleting !== m.id) continue;
          w.resolve(null);
          this.waiting.delete(ref);
        }
        return;
      }
      case "comment-error": {
        if (m.ref === undefined) return;
        this.waiting.get(m.ref)?.reject(m.reason);
        this.waiting.delete(m.ref);
        return;
      }
      case "role": {
        this.patchInfo({ role: m.role });
        this.hooks.role?.(m.role);
        return;
      }
      case "project":
        return this.patchInfo({ project: m.project });
      case "bye":
        return TERMINAL.has(m.reason) ? this.end(m.reason) : undefined;
      default:
        return;
    }
  }

  private onWelcome(m: Extract<ServerMessage, { t: "welcome" }>) {
    this.attempts = 0;
    const first = !this.welcomed;
    this.welcomed = true;
    if (first) {
      this.patchInfo({ status: "live", project: m.project, user: m.user, role: m.role, clientId: m.clientId });
      this.hooks.welcome(m.doc, this.info.get());
      this.sync = new SyncCore(this.hooks.live());
    } else {
      // Back after a break. What this editor has that the server didn't (as last known) is laid over the
      // server's document now; everything else comes from the server.
      const live = this.hooks.live();
      const mine = canEdit(m.role) && this.confirmed ? diffDocs(this.confirmed, live) : [];
      const target = applyChanges(m.doc, mine);
      this.hooks.remote(diffDocs(live, target));
      this.sync?.reset(m.doc);
      this.patchInfo({ status: "live", project: m.project, user: m.user, role: m.role, clientId: m.clientId });
    }
    this.confirmed = m.doc;
    this.peers.set(m.peers);
    this.threads.set(m.threads);
    this.startHeartbeat();
    this.sentPresence = "";
    this.sendPresence();
    // Anything made while away goes now.
    this.flush();
  }

  private onOps(m: Extract<ServerMessage, { t: "ops" }>) {
    if (!this.sync || !this.confirmed) return;
    // What this editor changed itself goes first: it is then in step to take this in.
    this.flush();
    const before = this.hooks.live();
    const apply = this.sync.receive({ id: m.id, changes: m.changes });
    if (apply.length) {
      this.hooks.remote(apply);
      this.sync.synced = this.hooks.live();
    }
    this.confirmed = applyChanges(this.confirmed, m.changes);
    if (m.id === undefined && m.changes.length) this.note(m.by, m.changes, before);
  }

  private onRejected(id: number, reason: "view-only" | "invalid") {
    if (!this.sync || !this.confirmed) return;
    this.sync.rejected(id);
    // Back to what the server has: the refused edit never happened.
    this.hooks.remote(diffDocs(this.hooks.live(), this.confirmed));
    this.sync.reset(this.hooks.live());
    this.hooks.problem?.(reason);
  }

  /* ---------- what goes ---------- */

  /** The editor's document changed: send the difference soon. */
  localChanged() {
    if (this.sendTimer || this.info.get().status === "ended") return;
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      this.flush();
    }, this.options.sendMs);
  }

  /**
   * Edits this editor made that the server may never get: made or sent while
   * the connection is down (they wait for it to come back), as asked when the
   * page is about to go. While connected, what is waiting is sent as the page
   * goes (see useCollab), so that is not counted.
   */
  unsent(): boolean {
    if (!this.sync || !canEdit(this.role)) return false;
    const status = this.info.get().status;
    if (status === "live" || status === "ended") return false;
    return this.sync.waiting || this.sync.differs(this.hooks.live());
  }

  /** Send what changed now. */
  flush() {
    if (this.sendTimer) {
      clearTimeout(this.sendTimer);
      this.sendTimer = null;
    }
    if (!this.sync || !this.ws || this.ws.readyState !== 1 || this.info.get().status !== "live") return;
    if (!canEdit(this.role)) return;
    const out = this.sync.takeLocal(this.hooks.live());
    if (!out) return;
    const text = JSON.stringify({ t: "ops", id: out.id, changes: out.changes });
    if (text.length <= this.options.maxMessage) {
      this.ws.send(text);
      return;
    }
    // Too large for one message: one change at a time — and one that is too large by itself isn't shared.
    let batch: Change[] = [];
    let size = 0;
    const send = () => {
      if (batch.length) this.ws?.send(JSON.stringify({ t: "ops", id: out.id, changes: batch }));
      batch = [];
      size = 0;
    };
    for (const c of out.changes) {
      const n = JSON.stringify(c).length;
      if (n > this.options.maxMessage - 100) {
        this.hooks.problem?.("too-large");
        continue;
      }
      if (size + n > this.options.maxMessage - 100) send();
      batch.push(c);
      size += n;
    }
    send();
  }

  /** Where this person is now: sent soon, if it changed. */
  setPresence(p: Presence) {
    this.presence = p;
    if (this.presenceTimer) return;
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null;
      this.sendPresence();
    }, this.options.presenceMs);
  }

  private sendPresence() {
    const text = JSON.stringify(this.presence);
    if (text === this.sentPresence) return;
    if (this.raw({ t: "presence", p: this.presence })) this.sentPresence = text;
  }

  /** Ask for something to be done to the comments. Resolves with the thread as it now is (null when deleted). */
  comment(action: CommentAction): Promise<CommentThread | null> {
    return new Promise((resolve, reject) => {
      const ref = (this.refs += 1);
      this.waiting.set(ref, { resolve, reject: (reason) => reject(new Error(reason)), ...(action.action === "delete" && !action.message ? { deleting: action.thread } : {}) });
      if (!this.raw({ t: "comment", ref, ...action })) {
        this.waiting.delete(ref);
        reject(new Error("offline"));
      }
    });
  }

  /* ---------- what others did ---------- */

  private note(user: PublicUser, changes: Change[], before: Doc) {
    const after = this.hooks.live();
    const name = (designId: string, id: string) =>
      String(
        (after.designs.find((d) => d.id === designId)?.elements.find((e) => e.id === id)?.name ??
          before.designs.find((d) => d.id === designId)?.elements.find((e) => e.id === id)?.name ??
          "") || ""
      );
    const designName = (id: string) => String((after.designs.find((d) => d.id === id)?.name ?? before.designs.find((d) => d.id === id)?.name ?? "") || "");
    let kind: ActivityKind | null = null;
    let designId: string | null = null;
    const ids: string[] = [];
    const take = (k: ActivityKind, d: string | null, id?: string) => {
      // The weightiest thing in the edit names it.
      const rank: ActivityKind[] = ["deleted-design", "added-design", "deleted", "added", "edited-text", "resized", "moved", "changed", "reordered", "changed-design", "print"];
      if (kind === null || rank.indexOf(k) < rank.indexOf(kind)) kind = k;
      designId ??= d;
      if (id && !ids.includes(id)) ids.push(id);
    };
    for (const c of changes) {
      switch (c.t) {
        case "dput":
          take("added-design", c.d.id);
          break;
        case "ddel":
          take("deleted-design", c.id);
          break;
        case "dset":
          if (Object.keys(c.f).some((k) => k !== "updatedAt") || c.u.length) take("changed-design", c.id);
          break;
        case "eput":
          take(before.designs.find((d) => d.id === c.id)?.elements.some((e) => e.id === c.e.id) ? "changed" : "added", c.id, c.e.id);
          break;
        case "edel":
          take("deleted", c.id, c.eid);
          break;
        case "eset": {
          const keys = [...Object.keys(c.f), ...c.u];
          take(keys.every((k) => k === "x" || k === "y") ? "moved" : keys.every((k) => ["x", "y", "width", "height"].includes(k)) ? "resized" : keys.includes("text") ? "edited-text" : "changed", c.id, c.eid);
          break;
        }
        case "eorder":
          take("reordered", c.id);
          break;
        case "pset":
          take("print", null);
          break;
      }
    }
    if (!kind) return;
    const k: ActivityKind = kind;
    const target = ids.length ? name(designId ?? "", ids[0]) : designId ? designName(designId) : "";
    const now = Date.now();
    const list = this.activity.get();
    const last = list[0];
    if (last && last.user.id === user.id && last.kind === k && last.designId === designId && last.elementIds.join() === ids.join() && now - last.at < COALESCE_MS) {
      this.activity.set([{ ...last, at: now, user }, ...list.slice(1)]);
    } else {
      this.activity.set([{ id: (this.activityIds += 1), at: now, user, kind: k, target, count: ids.length, designId, elementIds: ids }, ...list].slice(0, ACTIVITY_LIMIT));
    }
    if (ids.length) {
      const flashes = new Map(this.flashes.get());
      for (const [id, f] of flashes) if (now - f.at > FLASH_MS) flashes.delete(id);
      for (const id of ids) flashes.set(id, { color: user.color, at: now });
      this.flashes.set(flashes);
    }
  }
}
