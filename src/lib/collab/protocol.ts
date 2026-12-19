/**
 * The collaboration protocol: who someone is to a project, what they say
 * about themselves while they work (presence), comments, and every message
 * the editor and the collaboration server send each other.
 *
 * Shared by the editor and the server: it imports nothing at run time and
 * uses only syntax Node can run as it is.
 */
import type { Change, Doc } from "./changes.ts";

/** The protocol's version: a server and an editor of different versions say so instead of misreading each other. */
export const PROTOCOL_VERSION = 1;

/* ------------------------------------------------------------------ people */

/**
 * What someone may do in a project. Everyone who can see it can comment;
 * editors can change it too; the owner can also decide who else is in it.
 */
export type Role = "owner" | "editor" | "viewer";
export const ROLES: readonly Role[] = ["owner", "editor", "viewer"];
export const canEdit = (role: Role | null | undefined): boolean => role === "owner" || role === "editor";

/** What everyone in a project sees of a person. */
export interface PublicUser {
  id: string;
  name: string;
  color: string;
}

/** A signed-in person's own account, as they see it. */
export interface Account extends PublicUser {
  email: string;
  createdAt: number;
}

/** The colours a person can pick: each reads on a light and a dark canvas, and they are told apart. */
export const PROFILE_COLORS: readonly string[] = ["#e5484d", "#f76b15", "#d6a50f", "#30a46c", "#12a594", "#0090ff", "#3e63dd", "#8e4ec6", "#d6409f", "#6e56cf", "#ad7f58", "#5b7083"];

export const MAX_NAME = 60;
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 200;
export const MAX_COMMENT = 4000;
export const MAX_PROJECT_NAME = 120;

/* ------------------------------------------------------------------ presence */

/** What someone is doing right now: where, pointing at what, with which layers selected. Never stored. */
export interface Presence {
  /** The design they are looking at. */
  designId: string | null;
  /** Their pointer over that design, in mm; null when it is off the canvas. */
  cursor: { x: number; y: number } | null;
  /** The layers they have selected. */
  selection: string[];
  /** The tool they have, for a hint beside their pointer. */
  tool: string;
}

export const EMPTY_PRESENCE: Presence = { designId: null, cursor: null, selection: [], tool: "" };

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);
const finite = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** Presence as it arrived, made safe: anything that isn't what presence is becomes nothing. */
export const readPresence = (raw: unknown): Presence => {
  if (!isRec(raw)) return EMPTY_PRESENCE;
  const c = isRec(raw.cursor) ? raw.cursor : null;
  const x = c ? finite(c.x, -100_000, 100_000) : null;
  const y = c ? finite(c.y, -100_000, 100_000) : null;
  const selection = Array.isArray(raw.selection) ? raw.selection.slice(0, 200).filter((id): id is string => typeof id === "string" && id.length <= 100) : [];
  return {
    designId: str(raw.designId, 100),
    cursor: x !== null && y !== null ? { x, y } : null,
    selection,
    tool: str(raw.tool, 40) ?? "",
  };
};

/* ------------------------------------------------------------------ comments */

/** Where a comment is pinned: a point on a design — on a layer, when it was placed on one, so it moves with it. */
export interface CommentAnchor {
  designId: string;
  /** mm on the design. */
  x: number;
  y: number;
  /** The layer it was placed on, and where on it (0–1 across and down its box). */
  elementId?: string;
  u?: number;
  v?: number;
}

export interface CommentMessage {
  id: string;
  author: PublicUser;
  body: string;
  createdAt: number;
  editedAt: number | null;
}

/** A conversation about one place in the work: its first message, and the replies after it. */
export interface CommentThread {
  id: string;
  anchor: CommentAnchor;
  messages: CommentMessage[];
  resolvedAt: number | null;
  resolvedBy: PublicUser | null;
}

/** A comment's text, made safe: trimmed, not empty, not too long. Null when nothing is left. */
export const readCommentBody = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const body = raw.replace(/\r\n?/g, "\n").trim();
  return body.length > 0 && body.length <= MAX_COMMENT ? body : null;
};

/** An anchor as it arrived, made safe; null when it isn't one. */
export const readAnchor = (raw: unknown): CommentAnchor | null => {
  if (!isRec(raw)) return null;
  const designId = str(raw.designId, 100);
  const x = finite(raw.x, -100_000, 100_000);
  const y = finite(raw.y, -100_000, 100_000);
  if (!designId || x === null || y === null) return null;
  const elementId = str(raw.elementId, 100);
  const u = finite(raw.u, -10, 10);
  const v = finite(raw.v, -10, 10);
  return { designId, x, y, ...(elementId && u !== null && v !== null ? { elementId, u, v } : {}) };
};

export type CommentAction =
  | { action: "create"; anchor: CommentAnchor; body: string }
  | { action: "reply"; thread: string; body: string }
  | { action: "edit"; thread: string; message: string; body: string }
  | { action: "resolve"; thread: string; resolved: boolean }
  | { action: "delete"; thread: string; message?: string }
  | { action: "move"; thread: string; anchor: CommentAnchor };

/* ------------------------------------------------------------------ messages */

/** A person working in the project right now — one entry per open editor (someone may have two). */
export interface Peer {
  clientId: string;
  user: PublicUser;
  role: Role;
  presence: Presence;
}

export interface ProjectInfo {
  id: string;
  name: string;
  ownerId: string;
}

export type ClientMessage =
  | { t: "hello"; v: number; token: string; project: string }
  | { t: "ops"; id: number; changes: Change[] }
  | { t: "presence"; p: Presence }
  | ({ t: "comment"; ref?: number } & CommentAction)
  | { t: "ping" };

export type ServerMessage =
  | { t: "welcome"; v: number; clientId: string; user: PublicUser; role: Role; project: ProjectInfo; doc: Doc; seq: number; peers: Peer[]; threads: CommentThread[] }
  /** An edit, in the order the server put it in. `id` is the sender's own number for it — sent to the sender only. */
  | { t: "ops"; seq: number; by: PublicUser; clientId: string; id?: number; changes: Change[] }
  /** An edit that was refused (the sender may only view, or it wasn't a valid edit). */
  | { t: "rejected"; id: number; reason: "view-only" | "invalid" }
  | { t: "presence"; clientId: string; p: Presence }
  | { t: "join"; peer: Peer }
  | { t: "leave"; clientId: string }
  | { t: "thread"; thread: CommentThread; ref?: number; by: PublicUser }
  | { t: "thread-deleted"; id: string; by: PublicUser }
  | { t: "comment-error"; ref?: number; reason: string }
  /** What the person may do changed (the owner changed their role). */
  | { t: "role"; role: Role }
  | { t: "project"; project: ProjectInfo }
  | { t: "pong" }
  /** The connection is being ended, and why. */
  | { t: "bye"; reason: "removed" | "deleted" | "signed-out" | "replaced" | "invalid" | "version" | "unauthorized" | "forbidden" | "not-found" | "server" };
