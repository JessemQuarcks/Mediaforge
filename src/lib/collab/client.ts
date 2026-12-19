/**
 * The editor's side of the collaboration server's HTTP API, and the account
 * this browser is signed in with.
 *
 * The session token is kept in this browser's storage, with the server's
 * address and the account it belongs to — so a reload keeps you signed in,
 * and the shared project you had open opens again.
 */
import { useSyncExternalStore } from "react";
import type { Doc } from "./changes";
import type { Account, PublicUser, Role } from "./protocol";
import { tr } from "../../i18n";

export const COLLAB_KEY = "label-number-generator:collab:v1";
/** Where the collaboration server is unless the user says otherwise: this computer, as `npm run collab` starts it. */
export const DEFAULT_SERVER = "http://127.0.0.1:8787";

export interface CollabAccountState {
  server: string;
  token: string | null;
  user: Account | null;
  /** The shared project open when the page was last left: it opens again. */
  activeProject: string | null;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The server's address as typed: a plain http(s) address without a trailing slash, or the default. */
export const normalizeServer = (raw: unknown): string => {
  if (typeof raw !== "string") return DEFAULT_SERVER;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return DEFAULT_SERVER;
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return DEFAULT_SERVER;
  }
};

const readState = (): CollabAccountState => {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLAB_KEY) ?? "null") as unknown;
    if (!isRec(raw)) throw new Error("none");
    const user = isRec(raw.user) && typeof raw.user.id === "string" && typeof raw.user.name === "string" ? (raw.user as unknown as Account) : null;
    const token = typeof raw.token === "string" && /^[A-Za-z0-9_-]{43}$/.test(raw.token) ? raw.token : null;
    return {
      server: normalizeServer(raw.server),
      token: token && user ? token : null,
      user: token && user ? user : null,
      activeProject: typeof raw.activeProject === "string" && raw.activeProject.length <= 100 ? raw.activeProject : null,
    };
  } catch {
    return { server: DEFAULT_SERVER, token: null, user: null, activeProject: null };
  }
};

let state: CollabAccountState | null = null;
const listeners = new Set<() => void>();
const current = (): CollabAccountState => (state ??= readState());

export const getAccountState = current;

export const setAccountState = (patch: Partial<CollabAccountState>) => {
  state = { ...current(), ...patch };
  try {
    localStorage.setItem(COLLAB_KEY, JSON.stringify(state));
  } catch {
    // Not kept for next time; signed in for now all the same.
  }
  listeners.forEach((l) => l());
};

/** Tests: read the stored account afresh. */
export const reloadAccountState = () => {
  state = null;
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useAccountState = (): CollabAccountState => useSyncExternalStore(subscribe, current, current);

/* ------------------------------------------------------------------ errors */

/** A refusal from the server, or no server at all, with a message fit to show. */
export class CollabError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number) {
    super(messageFor(code));
    this.name = "CollabError"; // i18n-ignore
    this.code = code;
    this.status = status;
  }
}

export const messageFor = (code: string): string => {
  switch (code) {
    case "offline":
      return tr("collab.errors.offline");
    case "invalid-credentials":
      return tr("collab.errors.invalidCredentials");
    case "email-taken":
      return tr("collab.errors.emailTaken");
    case "invalid-email":
      return tr("collab.errors.invalidEmail");
    case "invalid-name":
      return tr("collab.errors.invalidName");
    case "weak-password":
      return tr("collab.errors.weakPassword");
    case "wrong-password":
      return tr("collab.errors.wrongPassword");
    case "rate-limited":
      return tr("collab.errors.rateLimited");
    case "unauthorized":
      return tr("collab.errors.unauthorized");
    case "forbidden":
      return tr("collab.errors.forbidden");
    case "not-found":
      return tr("collab.errors.notFound");
    case "no-account":
      return tr("collab.errors.noAccount");
    case "already-member":
      return tr("collab.errors.alreadyMember");
    case "owner-cannot-leave":
      return tr("collab.errors.ownerCannotLeave");
    case "link-invalid":
      return tr("collab.errors.linkInvalid");
    case "too-large":
      return tr("collab.errors.tooLarge");
    case "origin":
      return tr("collab.errors.origin");
    default:
      return tr("collab.errors.server");
  }
};

/* ------------------------------------------------------------------ the API */

export interface ProjectSummary {
  id: string;
  name: string;
  role: Role;
  owner: PublicUser | null;
  members?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Invitation {
  id: string;
  project: { id: string; name: string };
  role: Role;
  from: PublicUser;
  createdAt: number;
}

export interface Member {
  user: PublicUser & { email?: string };
  role: Role;
  addedAt: number;
}

export interface PendingInvite {
  id: string;
  user: PublicUser & { email: string };
  role: Role;
  createdAt: number;
}

export interface InviteLink {
  id: string;
  role: Role;
  createdAt: number;
  expiresAt: number | null;
}

export interface ProjectDetail {
  project: ProjectSummary;
  members: Member[];
  invites?: PendingInvite[];
  links?: InviteLink[];
}

/** One request to the server, as the signed-in account. Rejects with a `CollabError`. */
export const request = async <T>(method: string, path: string, body?: unknown, opts: { server?: string; token?: string | null } = {}): Promise<T> => {
  const { server, token } = { server: current().server, token: current().token, ...opts };
  let res: Response;
  try {
    res = await fetch(server + path, {
      method,
      // i18n-ignore
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CollabError("offline", 0);
  }
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    throw new CollabError("server", res.status);
  }
  if (!res.ok) {
    const code = isRec(parsed) && typeof parsed.error === "string" ? parsed.error : "server";
    // The session ended elsewhere (signed out on another device, password changed): signed out here too.
    if (res.status === 401 && token && path !== "/api/auth/login") setAccountState({ token: null, user: null, activeProject: null });
    throw new CollabError(code, res.status);
  }
  return parsed as T;
};

const signedIn = (out: { token: string; user: Account }, server: string) => {
  setAccountState({ server, token: out.token, user: out.user });
  return out.user;
};

export const api = {
  register: async (server: string, email: string, name: string, password: string) =>
    signedIn(await request<{ token: string; user: Account }>("POST", "/api/auth/register", { email, name, password }, { server, token: null }), server),
  login: async (server: string, email: string, password: string) =>
    signedIn(await request<{ token: string; user: Account }>("POST", "/api/auth/login", { email, password }, { server, token: null }), server),
  logout: async () => {
    try {
      await request("POST", "/api/auth/logout");
    } finally {
      setAccountState({ token: null, user: null, activeProject: null });
    }
  },
  logoutEverywhere: async () => {
    await request("POST", "/api/auth/logout-all");
    setAccountState({ token: null, user: null, activeProject: null });
  },
  me: async () => {
    const out = await request<{ user: Account }>("GET", "/api/me");
    setAccountState({ user: out.user });
    return out.user;
  },
  updateProfile: async (patch: { name?: string; color?: string }) => {
    const out = await request<{ user: Account }>("PATCH", "/api/me", patch);
    setAccountState({ user: out.user });
    return out.user;
  },
  changePassword: (current: string, next: string) => request<void>("POST", "/api/me/password", { current, next }),
  deleteAccount: async (password: string) => {
    await request<void>("DELETE", "/api/me", { password });
    setAccountState({ token: null, user: null, activeProject: null });
  },

  projects: () => request<{ projects: ProjectSummary[]; invitations: Invitation[] }>("GET", "/api/projects"),
  createProject: (name: string, doc: Doc) => request<{ project: ProjectSummary }>("POST", "/api/projects", { name, doc }),
  project: (id: string) => request<ProjectDetail>("GET", `/api/projects/${encodeURIComponent(id)}`),
  renameProject: (id: string, name: string) => request<{ project: ProjectSummary }>("PATCH", `/api/projects/${encodeURIComponent(id)}`, { name }),
  deleteProject: (id: string) => request<void>("DELETE", `/api/projects/${encodeURIComponent(id)}`),
  invite: (id: string, email: string, role: Exclude<Role, "owner">) => request<{ invite: PendingInvite }>("POST", `/api/projects/${encodeURIComponent(id)}/invites`, { email, role }),
  revokeInvite: (id: string, inviteId: string) => request<void>("DELETE", `/api/projects/${encodeURIComponent(id)}/invites/${encodeURIComponent(inviteId)}`),
  acceptInvite: (inviteId: string) => request<{ project: ProjectSummary }>("POST", `/api/invites/${encodeURIComponent(inviteId)}/accept`),
  declineInvite: (inviteId: string) => request<void>("POST", `/api/invites/${encodeURIComponent(inviteId)}/decline`),
  setRole: (id: string, userId: string, role: Exclude<Role, "owner">) => request<void>("PATCH", `/api/projects/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { role }),
  removeMember: (id: string, userId: string) => request<void>("DELETE", `/api/projects/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`),
  createLink: (id: string, role: Exclude<Role, "owner">, days: number | null) =>
    request<{ link: InviteLink; token: string }>("POST", `/api/projects/${encodeURIComponent(id)}/links`, { role, ...(days ? { days } : {}) }),
  revokeLink: (id: string, linkId: string) => request<void>("DELETE", `/api/projects/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}`),
  join: (token: string) => request<{ project: ProjectSummary }>("POST", "/api/join", { token }),
};

/** The address of an invite link: this editor, with the token to join by. */
export const inviteUrl = (token: string): string => {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("join", token);
  return url.toString();
};

/** The WebSocket address of the server. */
export const socketUrl = (server: string): string => `${server.replace(/^http/, "ws")}/ws`;
