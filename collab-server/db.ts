/**
 * The collaboration server's storage: accounts, sign-in sessions, projects
 * (each with its document), who is in which project and as what, the
 * invitations and invite links that bring people in, and comments.
 *
 * SQLite, built into Node (`node:sqlite`). Loaded with `require` rather
 * than `import` so it also loads where a bundler doesn't know the module
 * (the test runner).
 */
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { Doc } from "../src/lib/collab/changes.ts";
import type { CommentAnchor, Role } from "../src/lib/collab/protocol.ts";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");

export type Database = DatabaseSyncType;

export const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  password TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  added_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS members_user ON members(user_id);
CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (project_id, user_id)
);
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  anchor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS threads_project ON threads(project_id);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  edited_at INTEGER
);
CREATE INDEX IF NOT EXISTS comments_thread ON comments(thread_id);
`;

/** Open (or create) the database at `path`; ":memory:" for one that lasts as long as the process. */
export const openDatabase = (path: string): Database => {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  return db;
};

/* ------------------------------------------------------------------ rows */

export interface UserRow {
  id: string;
  email: string;
  name: string;
  color: string;
  password: string;
  created_at: number;
}

export interface ProjectRow {
  id: string;
  name: string;
  owner_id: string;
  doc: string;
  seq: number;
  created_at: number;
  updated_at: number;
}

export interface MemberRow {
  user_id: string;
  role: Role;
  added_at: number;
  name: string;
  email: string;
  color: string;
}

export interface ThreadRow {
  id: string;
  anchor: string;
  created_at: number;
  resolved_at: number | null;
  resolved_by: string | null;
}

export interface CommentRow {
  id: string;
  thread_id: string;
  author_id: string;
  body: string;
  created_at: number;
  edited_at: number | null;
}

/**
 * Every query the server makes, prepared once. Kept here so that the rest
 * of the server never writes SQL — and never builds it from what it was
 * sent.
 */
export const queries = (db: Database) => {
  const q = <T>(sql: string) => {
    const stmt = db.prepare(sql);
    return {
      get: (...args: (string | number | null)[]) => stmt.get(...args) as T | undefined,
      all: (...args: (string | number | null)[]) => stmt.all(...args) as T[],
      run: (...args: (string | number | null)[]) => stmt.run(...args),
    };
  };
  return {
    transaction: <T>(fn: () => T): T => {
      db.exec("BEGIN");
      try {
        const out = fn();
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    userById: q<UserRow>("SELECT * FROM users WHERE id = ?"),
    userByEmail: q<UserRow>("SELECT * FROM users WHERE email = ?"),
    insertUser: q("INSERT INTO users (id, email, name, color, password, created_at) VALUES (?, ?, ?, ?, ?, ?)"),
    updateProfile: q("UPDATE users SET name = ?, color = ? WHERE id = ?"),
    updatePassword: q("UPDATE users SET password = ? WHERE id = ?"),
    deleteUserRow: q("DELETE FROM users WHERE id = ?"),

    insertSession: q("INSERT INTO sessions (token_hash, user_id, created_at, seen_at, expires_at) VALUES (?, ?, ?, ?, ?)"),
    sessionByHash: q<{ user_id: string; seen_at: number; expires_at: number }>("SELECT user_id, seen_at, expires_at FROM sessions WHERE token_hash = ?"),
    touchSession: q("UPDATE sessions SET seen_at = ?, expires_at = ? WHERE token_hash = ?"),
    deleteSession: q("DELETE FROM sessions WHERE token_hash = ?"),
    deleteSessionsOfUser: q("DELETE FROM sessions WHERE user_id = ?"),
    deleteOtherSessions: q("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?"),
    deleteExpiredSessions: q("DELETE FROM sessions WHERE expires_at < ?"),

    insertProject: q("INSERT INTO projects (id, name, owner_id, doc, seq, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)"),
    projectById: q<ProjectRow>("SELECT * FROM projects WHERE id = ?"),
    projectMeta: q<Omit<ProjectRow, "doc">>("SELECT id, name, owner_id, seq, created_at, updated_at FROM projects WHERE id = ?"),
    saveDoc: q("UPDATE projects SET doc = ?, seq = ?, updated_at = ? WHERE id = ?"),
    renameProject: q("UPDATE projects SET name = ?, updated_at = ? WHERE id = ?"),
    deleteProject: q("DELETE FROM projects WHERE id = ?"),
    projectsOfUser: q<Omit<ProjectRow, "doc"> & { role: Role; owner_name: string; owner_color: string; members: number }>(
      `SELECT p.id, p.name, p.owner_id, p.seq, p.created_at, p.updated_at, m.role, o.name AS owner_name, o.color AS owner_color,
              (SELECT COUNT(*) FROM members x WHERE x.project_id = p.id) AS members
         FROM members m JOIN projects p ON p.id = m.project_id JOIN users o ON o.id = p.owner_id
        WHERE m.user_id = ? ORDER BY p.updated_at DESC`
    ),

    roleOf: q<{ role: Role }>("SELECT role FROM members WHERE project_id = ? AND user_id = ?"),
    insertMember: q("INSERT INTO members (project_id, user_id, role, added_at) VALUES (?, ?, ?, ?)"),
    setRole: q("UPDATE members SET role = ? WHERE project_id = ? AND user_id = ?"),
    deleteMember: q("DELETE FROM members WHERE project_id = ? AND user_id = ?"),
    membersOf: q<MemberRow>(
      `SELECT m.user_id, m.role, m.added_at, u.name, u.email, u.color FROM members m JOIN users u ON u.id = m.user_id
        WHERE m.project_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, m.added_at`
    ),

    insertInvite: q("INSERT INTO invites (id, project_id, user_id, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)"),
    updateInviteRole: q("UPDATE invites SET role = ?, invited_by = ?, created_at = ? WHERE id = ?"),
    inviteById: q<{ id: string; project_id: string; user_id: string; role: Role; invited_by: string; created_at: number }>("SELECT * FROM invites WHERE id = ?"),
    inviteFor: q<{ id: string; role: Role }>("SELECT id, role FROM invites WHERE project_id = ? AND user_id = ?"),
    deleteInvite: q("DELETE FROM invites WHERE id = ?"),
    invitesOfProject: q<{ id: string; user_id: string; role: Role; created_at: number; name: string; email: string; color: string }>(
      "SELECT i.id, i.user_id, i.role, i.created_at, u.name, u.email, u.color FROM invites i JOIN users u ON u.id = i.user_id WHERE i.project_id = ? ORDER BY i.created_at"
    ),
    invitesOfUser: q<{ id: string; project_id: string; role: Role; created_at: number; project_name: string; from_name: string; from_color: string; from_id: string }>(
      `SELECT i.id, i.project_id, i.role, i.created_at, p.name AS project_name, f.name AS from_name, f.color AS from_color, f.id AS from_id
         FROM invites i JOIN projects p ON p.id = i.project_id JOIN users f ON f.id = i.invited_by WHERE i.user_id = ? ORDER BY i.created_at DESC`
    ),

    insertLink: q("INSERT INTO links (id, token_hash, project_id, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)"),
    linkByHash: q<{ id: string; project_id: string; role: Role; expires_at: number | null }>("SELECT id, project_id, role, expires_at FROM links WHERE token_hash = ?"),
    linksOfProject: q<{ id: string; role: Role; created_at: number; expires_at: number | null }>("SELECT id, role, created_at, expires_at FROM links WHERE project_id = ? ORDER BY created_at"),
    deleteLink: q("DELETE FROM links WHERE id = ? AND project_id = ?"),

    insertThread: q("INSERT INTO threads (id, project_id, anchor, created_at) VALUES (?, ?, ?, ?)"),
    threadById: q<ThreadRow & { project_id: string }>("SELECT * FROM threads WHERE id = ?"),
    threadsOfProject: q<ThreadRow>("SELECT id, anchor, created_at, resolved_at, resolved_by FROM threads WHERE project_id = ? ORDER BY created_at"),
    resolveThread: q("UPDATE threads SET resolved_at = ?, resolved_by = ? WHERE id = ?"),
    moveThread: q("UPDATE threads SET anchor = ? WHERE id = ?"),
    deleteThread: q("DELETE FROM threads WHERE id = ?"),
    insertComment: q("INSERT INTO comments (id, thread_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)"),
    commentById: q<CommentRow>("SELECT * FROM comments WHERE id = ?"),
    commentsOfThread: q<CommentRow>("SELECT * FROM comments WHERE thread_id = ? ORDER BY created_at, rowid"),
    commentsOfProject: q<CommentRow>("SELECT c.* FROM comments c JOIN threads t ON t.id = c.thread_id WHERE t.project_id = ? ORDER BY c.created_at, c.rowid"),
    editComment: q("UPDATE comments SET body = ?, edited_at = ? WHERE id = ?"),
    deleteComment: q("DELETE FROM comments WHERE id = ?"),
  };
};

export type Queries = ReturnType<typeof queries>;

/** A stored document, read back. A corrupt one reads as nothing rather than throwing. */
export const parseDoc = (text: string): Doc | null => {
  try {
    const doc = JSON.parse(text) as Doc;
    return doc && Array.isArray(doc.designs) ? { designs: doc.designs, print: doc.print ?? {} } : null;
  } catch {
    return null;
  }
};

export const parseAnchor = (text: string): CommentAnchor | null => {
  try {
    return JSON.parse(text) as CommentAnchor;
  } catch {
    return null;
  }
};
