/**
 * Live projects: everyone who has a project open, connected over a
 * WebSocket to its room.
 *
 * The room holds the project's document and is the one place edits are put
 * in order. An edit from someone who may only view is refused; any other is
 * checked, applied (see `applyAuthoritative`) and sent on to everyone with
 * its place in the order — to its sender as well, who learns from it that
 * the edit went in. The document is written to the database a second or so
 * after the last edit, and when the room empties.
 *
 * Presence — where someone's pointer is, what they have selected — goes from
 * each person to everyone else and is never stored. Comments are stored at
 * once, and sent to everyone.
 *
 * Nothing a client says about who they are is believed: who a connection
 * belongs to comes from its session token, and what they may do from their
 * membership — looked up again whenever the owner changes it.
 */
import { randomUUID } from "node:crypto";
import type { Doc } from "../src/lib/collab/changes.ts";
import { applyAuthoritative, readChanges } from "../src/lib/collab/changes.ts";
import type { CommentAnchor, CommentThread, Peer, Presence, ProjectInfo, PublicUser, Role, ServerMessage } from "../src/lib/collab/protocol.ts";
import { EMPTY_PRESENCE, PROTOCOL_VERSION, canEdit, readAnchor, readCommentBody, readPresence } from "../src/lib/collab/protocol.ts";
import { hashToken, readToken } from "./auth.ts";
import type { Queries, UserRow } from "./db.ts";
import { parseAnchor, parseDoc } from "./db.ts";
import type { WsConnection } from "./ws.ts";
import { CLOSE } from "./ws.ts";

export interface RoomOptions {
  /** How long after an edit the document is written down, in ms. */
  saveMs: number;
  /** How long an empty room stays in memory, in ms. */
  unloadMs: number;
  /** How long a new connection has to say who it is, in ms. */
  helloMs: number;
  /** Most messages a connection may send in a second. */
  maxPerSecond: number;
}

export const DEFAULT_ROOMS: RoomOptions = { saveMs: 1000, unloadMs: 30_000, helloMs: 10_000, maxPerSecond: 240 };

interface Client {
  id: string;
  ws: WsConnection;
  user: PublicUser;
  role: Role;
  tokenHash: string;
  presence: Presence;
  window: { since: number; count: number };
}

interface Room {
  info: ProjectInfo;
  doc: Doc;
  seq: number;
  clients: Map<string, Client>;
  dirty: boolean;
  saveTimer: ReturnType<typeof setTimeout> | null;
  unloadTimer: ReturnType<typeof setTimeout> | null;
}

export const publicUser = (row: Pick<UserRow, "id" | "name" | "color">): PublicUser => ({ id: row.id, name: row.name, color: row.color });

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/* ------------------------------------------------------------------ comments, as stored */

export const loadThreads = (q: Queries, projectId: string): CommentThread[] => {
  const users = new Map<string, PublicUser>();
  const user = (id: string | null): PublicUser | null => {
    if (!id) return null;
    if (!users.has(id)) {
      const row = q.userById.get(id);
      users.set(id, row ? publicUser(row) : { id, name: "?", color: "#5b7083" });
    }
    return users.get(id) ?? null;
  };
  const byThread = new Map<string, CommentThread["messages"]>();
  for (const c of q.commentsOfProject.all(projectId)) {
    const list = byThread.get(c.thread_id) ?? [];
    list.push({ id: c.id, author: user(c.author_id) as PublicUser, body: c.body, createdAt: c.created_at, editedAt: c.edited_at });
    byThread.set(c.thread_id, list);
  }
  return q.threadsOfProject
    .all(projectId)
    .map((t) => ({
      id: t.id,
      anchor: parseAnchor(t.anchor) as CommentAnchor,
      messages: byThread.get(t.id) ?? [],
      resolvedAt: t.resolved_at,
      resolvedBy: user(t.resolved_by),
    }))
    .filter((t) => t.anchor && t.messages.length > 0);
};

const loadThread = (q: Queries, projectId: string, threadId: string): CommentThread | null => loadThreads(q, projectId).find((t) => t.id === threadId) ?? null;

/* ------------------------------------------------------------------ the rooms */

export class Rooms {
  private rooms = new Map<string, Room>();
  private q: Queries;
  private options: RoomOptions;
  private log: (message: string) => void;

  constructor(q: Queries, options: RoomOptions, log: (message: string) => void = () => {}) {
    this.q = q;
    this.options = options;
    this.log = log;
  }

  /** How many people have each project open (for tests and the health check). */
  stats(): { rooms: number; clients: number } {
    let clients = 0;
    for (const r of this.rooms.values()) clients += r.clients.size;
    return { rooms: this.rooms.size, clients };
  }

  /** A new connection: it has a few seconds to say who it is and which project it wants. */
  attach(ws: WsConnection): void {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) this.bye(ws, "invalid", CLOSE.policy);
    }, this.options.helloMs);
    timer.unref?.();
    ws.onClose = () => {
      done = true;
      clearTimeout(timer);
    };
    ws.onMessage = (text) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      let m: unknown;
      try {
        m = JSON.parse(text);
      } catch {
        return this.bye(ws, "invalid", CLOSE.badData);
      }
      this.hello(ws, m);
    };
  }

  private send(ws: WsConnection, message: ServerMessage) {
    ws.send(JSON.stringify(message));
  }

  private bye(ws: WsConnection, reason: Extract<ServerMessage, { t: "bye" }>["reason"], code: number = CLOSE.normal) {
    this.send(ws, { t: "bye", reason });
    ws.close(code, reason);
  }

  private hello(ws: WsConnection, m: unknown) {
    if (!isRec(m) || m.t !== "hello") return this.bye(ws, "invalid", CLOSE.policy);
    if (m.v !== PROTOCOL_VERSION) return this.bye(ws, "version", CLOSE.policy);
    const token = readToken(m.token);
    const session = token ? this.q.sessionByHash.get(hashToken(token)) : undefined;
    if (!token || !session || session.expires_at < Date.now()) return this.bye(ws, "unauthorized", CLOSE.policy);
    const userRow = this.q.userById.get(session.user_id);
    const projectId = typeof m.project === "string" && m.project.length <= 100 ? m.project : "";
    const meta = projectId ? this.q.projectMeta.get(projectId) : undefined;
    if (!userRow) return this.bye(ws, "unauthorized", CLOSE.policy);
    if (!meta) return this.bye(ws, "not-found", CLOSE.policy);
    const member = this.q.roleOf.get(projectId, userRow.id);
    if (!member) return this.bye(ws, "forbidden", CLOSE.policy);

    const room = this.open(projectId);
    if (!room) return this.bye(ws, "server", CLOSE.error);
    const client: Client = {
      id: randomUUID(),
      ws,
      user: publicUser(userRow),
      role: member.role,
      tokenHash: hashToken(token),
      presence: EMPTY_PRESENCE,
      window: { since: Date.now(), count: 0 },
    };
    room.clients.set(client.id, client);
    if (room.unloadTimer) {
      clearTimeout(room.unloadTimer);
      room.unloadTimer = null;
    }
    ws.onMessage = (text) => this.message(room, client, text);
    ws.onClose = () => this.leave(room, client);
    this.send(ws, {
      t: "welcome",
      v: PROTOCOL_VERSION,
      clientId: client.id,
      user: client.user,
      role: client.role,
      project: room.info,
      doc: room.doc,
      seq: room.seq,
      peers: [...room.clients.values()].filter((c) => c !== client).map(this.peerOf),
      threads: loadThreads(this.q, projectId),
    });
    this.broadcast(room, { t: "join", peer: this.peerOf(client) }, client);
  }

  private peerOf = (c: Client): Peer => ({ clientId: c.id, user: c.user, role: c.role, presence: c.presence });

  private open(projectId: string): Room | null {
    const live = this.rooms.get(projectId);
    if (live) return live;
    const row = this.q.projectById.get(projectId);
    const doc = row ? parseDoc(row.doc) : null;
    if (!row || !doc) return null;
    const room: Room = {
      info: { id: row.id, name: row.name, ownerId: row.owner_id },
      doc,
      seq: row.seq,
      clients: new Map(),
      dirty: false,
      saveTimer: null,
      unloadTimer: null,
    };
    this.rooms.set(projectId, room);
    return room;
  }

  private broadcast(room: Room, message: ServerMessage, except?: Client) {
    const text = JSON.stringify(message);
    for (const c of room.clients.values()) if (c !== except) c.ws.send(text);
  }

  private message(room: Room, client: Client, text: string) {
    const now = Date.now();
    if (now - client.window.since >= 1000) client.window = { since: now, count: 0 };
    if ((client.window.count += 1) > this.options.maxPerSecond) {
      this.log(`flood from ${client.user.id} in ${room.info.id}`);
      return client.ws.drop(CLOSE.policy, "too many messages");
    }
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch {
      return this.bye(client.ws, "invalid", CLOSE.badData);
    }
    if (!isRec(m)) return;
    switch (m.t) {
      case "ops":
        return this.ops(room, client, m);
      case "presence": {
        client.presence = readPresence(m.p);
        return this.broadcast(room, { t: "presence", clientId: client.id, p: client.presence }, client);
      }
      case "comment":
        return this.comment(room, client, m);
      case "ping":
        return this.send(client.ws, { t: "pong" });
      default:
        return;
    }
  }

  private ops(room: Room, client: Client, m: Record<string, unknown>) {
    const id = typeof m.id === "number" && Number.isSafeInteger(m.id) ? m.id : -1;
    if (!canEdit(client.role)) return this.send(client.ws, { t: "rejected", id, reason: "view-only" });
    const changes = readChanges(m.changes);
    if (!changes) return this.send(client.ws, { t: "rejected", id, reason: "invalid" });
    const result = applyAuthoritative(room.doc, changes);
    if (result.changes.length > 0) {
      room.doc = result.doc;
      room.seq += 1;
      this.markDirty(room);
    }
    const message = { t: "ops" as const, seq: room.seq, by: client.user, clientId: client.id, changes: result.changes };
    // Everyone else hears of it if anything changed; the sender always does, to know it went in.
    if (result.changes.length > 0) this.broadcast(room, message, client);
    this.send(client.ws, { ...message, id });
  }

  private markDirty(room: Room) {
    room.dirty = true;
    if (room.saveTimer) return;
    room.saveTimer = setTimeout(() => {
      room.saveTimer = null;
      this.save(room);
    }, this.options.saveMs);
    room.saveTimer.unref?.();
  }

  private save(room: Room) {
    if (!room.dirty) return;
    try {
      this.q.saveDoc.run(JSON.stringify(room.doc), room.seq, Date.now(), room.info.id);
      room.dirty = false;
    } catch (error) {
      this.log(`couldn't save ${room.info.id}: ${error instanceof Error ? error.message : String(error)}`);
      this.markDirty(room);
    }
  }

  private leave(room: Room, client: Client) {
    if (!room.clients.delete(client.id)) return;
    this.broadcast(room, { t: "leave", clientId: client.id });
    if (room.clients.size > 0) return;
    if (room.saveTimer) clearTimeout(room.saveTimer);
    room.saveTimer = null;
    this.save(room);
    room.unloadTimer = setTimeout(() => {
      if (room.clients.size === 0 && this.rooms.get(room.info.id) === room) {
        this.save(room);
        this.rooms.delete(room.info.id);
      }
    }, this.options.unloadMs);
    room.unloadTimer.unref?.();
  }

  /* ---------- comments ---------- */

  private comment(room: Room, client: Client, m: Record<string, unknown>) {
    const ref = typeof m.ref === "number" && Number.isSafeInteger(m.ref) ? m.ref : undefined;
    const fail = (reason: string) => this.send(client.ws, { t: "comment-error", ref, reason });
    const now = Date.now();
    const projectId = room.info.id;
    const threadOf = (raw: unknown) => {
      const id = typeof raw === "string" && raw.length <= 100 ? raw : "";
      const row = id ? this.q.threadById.get(id) : undefined;
      return row && row.project_id === projectId ? row : null;
    };
    const isOwner = client.role === "owner";
    const publish = (threadId: string) => {
      const thread = loadThread(this.q, projectId, threadId);
      if (thread) this.broadcast(room, { t: "thread", thread, by: client.user }, client);
      // The sender learns its request went in (and which thread it made) from its own copy.
      if (thread) this.send(client.ws, { t: "thread", thread, ref, by: client.user });
    };
    // Everyone in the project may comment: viewers too.
    switch (m.action) {
      case "create": {
        const anchor = readAnchor(m.anchor);
        const body = readCommentBody(m.body);
        if (!anchor || !body) return fail("invalid");
        if (!room.doc.designs.some((d) => d.id === anchor.designId)) return fail("invalid");
        const threadId = randomUUID();
        this.q.transaction(() => {
          this.q.insertThread.run(threadId, projectId, JSON.stringify(anchor), now);
          this.q.insertComment.run(randomUUID(), threadId, client.user.id, body, now);
        });
        return publish(threadId);
      }
      case "reply": {
        const thread = threadOf(m.thread);
        const body = readCommentBody(m.body);
        if (!thread || !body) return fail("invalid");
        this.q.insertComment.run(randomUUID(), thread.id, client.user.id, body, now);
        return publish(thread.id);
      }
      case "edit": {
        const thread = threadOf(m.thread);
        const body = readCommentBody(m.body);
        const message = typeof m.message === "string" ? this.q.commentById.get(m.message) : undefined;
        if (!thread || !body || !message || message.thread_id !== thread.id) return fail("invalid");
        // Only what you wrote yourself.
        if (message.author_id !== client.user.id) return fail("forbidden");
        this.q.editComment.run(body, now, message.id);
        return publish(thread.id);
      }
      case "resolve": {
        const thread = threadOf(m.thread);
        if (!thread || typeof m.resolved !== "boolean") return fail("invalid");
        this.q.resolveThread.run(m.resolved ? now : null, m.resolved ? client.user.id : null, thread.id);
        return publish(thread.id);
      }
      case "move": {
        const thread = threadOf(m.thread);
        const anchor = readAnchor(m.anchor);
        if (!thread || !anchor) return fail("invalid");
        const first = this.q.commentsOfThread.all(thread.id)[0];
        // A pin is moved by whoever started the conversation, or by someone who can edit the work.
        if (first?.author_id !== client.user.id && !canEdit(client.role)) return fail("forbidden");
        this.q.moveThread.run(JSON.stringify(anchor), thread.id);
        return publish(thread.id);
      }
      case "delete": {
        const thread = threadOf(m.thread);
        if (!thread) return fail("invalid");
        const messages = this.q.commentsOfThread.all(thread.id);
        const target = typeof m.message === "string" ? messages.find((c) => c.id === m.message) : messages[0];
        if (!target) return fail("invalid");
        // Your own words, or anything when you own the project.
        if (target.author_id !== client.user.id && !isOwner) return fail("forbidden");
        if (target.id === messages[0]?.id) {
          // The first message is the conversation: it goes whole.
          this.q.deleteThread.run(thread.id);
          this.broadcast(room, { t: "thread-deleted", id: thread.id, by: client.user });
          return;
        }
        this.q.deleteComment.run(target.id);
        return publish(thread.id);
      }
      default:
        return fail("invalid");
    }
  }

  /* ---------- told by the HTTP side ---------- */

  /** Someone's role changed (null: they are no longer in the project). */
  roleChanged(projectId: string, userId: string, role: Role | null) {
    const room = this.rooms.get(projectId);
    if (!room) return;
    for (const c of [...room.clients.values()]) {
      if (c.user.id !== userId) continue;
      if (!role) {
        this.bye(c.ws, "removed", CLOSE.policy);
        continue;
      }
      c.role = role;
      this.send(c.ws, { t: "role", role });
      this.broadcast(room, { t: "join", peer: this.peerOf(c) }, c);
    }
  }

  projectRenamed(projectId: string, name: string) {
    const room = this.rooms.get(projectId);
    if (!room) return;
    room.info = { ...room.info, name };
    this.broadcast(room, { t: "project", project: room.info });
  }

  projectDeleted(projectId: string) {
    const room = this.rooms.get(projectId);
    if (!room) return;
    if (room.saveTimer) clearTimeout(room.saveTimer);
    if (room.unloadTimer) clearTimeout(room.unloadTimer);
    room.dirty = false;
    this.rooms.delete(projectId);
    for (const c of room.clients.values()) this.bye(c.ws, "deleted", CLOSE.policy);
  }

  /** Someone changed their name or colour: everyone with them in a room sees it. */
  userUpdated(user: PublicUser) {
    for (const room of this.rooms.values()) {
      for (const c of room.clients.values()) {
        if (c.user.id !== user.id) continue;
        c.user = user;
        this.broadcast(room, { t: "join", peer: this.peerOf(c) }, c);
      }
    }
  }

  /** Sessions ended (signed out, password changed): their connections end too. `keep` is a session to spare. */
  sessionsEnded(match: { tokenHash?: string; userId?: string }, keep?: string) {
    for (const room of this.rooms.values()) {
      for (const c of [...room.clients.values()]) {
        if (c.tokenHash === keep) continue;
        if ((match.tokenHash && c.tokenHash === match.tokenHash) || (match.userId && c.user.id === match.userId)) this.bye(c.ws, "signed-out", CLOSE.policy);
      }
    }
  }

  /** Write every changed document now (the server is stopping). */
  flush() {
    for (const room of this.rooms.values()) {
      if (room.saveTimer) clearTimeout(room.saveTimer);
      room.saveTimer = null;
      this.save(room);
    }
  }

  /** Close every connection (the server is stopping). */
  closeAll() {
    for (const room of this.rooms.values()) {
      if (room.unloadTimer) clearTimeout(room.unloadTimer);
      for (const c of room.clients.values()) c.ws.close(CLOSE.goingAway, "server stopping");
    }
  }

  /** The live document of a project (tests). */
  docOf(projectId: string): { doc: Doc; seq: number } | null {
    const room = this.rooms.get(projectId);
    return room ? { doc: room.doc, seq: room.seq } : null;
  }
}
