/**
 * The collaboration server's HTTP API: accounts and sessions, profiles,
 * projects, who is in them, invitations and invite links. JSON in and out;
 * a session token in `Authorization: Bearer …` says who is asking.
 *
 * Errors are `{ error: code }` with a status — the editor puts each code
 * into words in the user's own language.
 *
 * Who may do what:
 * - Anyone in a project may see it, its members, and comment.
 * - Its editors may also change it, and rename it.
 * - Its owner may also invite people, change their roles, remove them,
 *   make and revoke invite links, and delete the project.
 * - Anyone may leave a project but its owner.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { readDoc } from "../src/lib/collab/changes.ts";
import type { Account, Role } from "../src/lib/collab/protocol.ts";
import { MAX_NAME, MAX_PASSWORD, MAX_PROJECT_NAME, MIN_PASSWORD, PROFILE_COLORS, PROTOCOL_VERSION, canEdit } from "../src/lib/collab/protocol.ts";
import { RateLimiter, SESSION_MS, TOUCH_MS, hashPassword, hashToken, newToken, readToken, verifyPassword } from "./auth.ts";
import type { Queries, UserRow } from "./db.ts";
import type { Rooms } from "./rooms.ts";
import { publicUser } from "./rooms.ts";

export interface ApiOptions {
  /** Origins whose pages may call the API (CORS); "*" for any. */
  origins: string[] | "*";
  /** The largest request body for a project's document, in bytes. */
  maxDocBytes: number;
}

class HttpError extends Error {
  status: number;
  code: string;
  retryAfter?: number;
  constructor(status: number, code: string, retryAfter?: number) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const SMALL_BODY = 64 * 1024;

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const account = (u: UserRow): Account => ({ id: u.id, email: u.email, name: u.name, color: u.color, createdAt: u.created_at });

const readName = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const name = v.replace(/\s+/g, " ").trim();
  return name.length > 0 && name.length <= max ? name : null;
};
const readEmail = (v: unknown): string | null => (typeof v === "string" && EMAIL.test(v.trim()) && v.trim().length <= 254 ? v.trim().toLowerCase() : null);
const readPassword = (v: unknown): string | null => (typeof v === "string" && v.length >= MIN_PASSWORD && v.length <= MAX_PASSWORD ? v : null);
const readRole = (v: unknown): Exclude<Role, "owner"> | null => (v === "editor" || v === "viewer" ? v : null);
/** A colour from the palette, given by the account's id (so it stays the same), until its owner picks another. */
const colorFor = (id: string) => PROFILE_COLORS[[...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % PROFILE_COLORS.length];

const readBody = (req: IncomingMessage, limit: number): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > limit) return reject(new HttpError(413, "too-large"));
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        req.destroy();
        reject(new HttpError(413, "too-large"));
      } else chunks.push(chunk);
    });
    req.on("end", () => {
      if (size === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "invalid"));
      }
    });
    req.on("error", () => reject(new HttpError(400, "invalid")));
  });

export const createApi = (q: Queries, rooms: Rooms, options: ApiOptions) => {
  const loginByIp = new RateLimiter(30, 15 * 60 * 1000);
  const loginByEmail = new RateLimiter(10, 15 * 60 * 1000);
  const registerByIp = new RateLimiter(10, 60 * 60 * 1000);
  const joinByIp = new RateLimiter(30, 15 * 60 * 1000);

  const allowOrigin = (origin: string | undefined) => !!origin && (options.origins === "*" || options.origins.includes(origin));

  const newSession = (userId: string): string => {
    const token = newToken();
    const now = Date.now();
    q.insertSession.run(hashToken(token), userId, now, now, now + SESSION_MS);
    return token;
  };

  /** Who is asking, from their session token. */
  const authenticate = (req: IncomingMessage): { user: UserRow; tokenHash: string } => {
    const header = req.headers.authorization ?? "";
    const token = readToken(header.startsWith("Bearer ") ? header.slice(7) : null);
    if (!token) throw new HttpError(401, "unauthorized");
    const tokenHash = hashToken(token);
    const session = q.sessionByHash.get(tokenHash);
    const now = Date.now();
    if (!session || session.expires_at < now) {
      if (session) q.deleteSession.run(tokenHash);
      throw new HttpError(401, "unauthorized");
    }
    const user = q.userById.get(session.user_id);
    if (!user) throw new HttpError(401, "unauthorized");
    // A session lasts 30 days from its last use; its use is written down now and then, not on every request.
    if (now - session.seen_at > TOUCH_MS) q.touchSession.run(now, now + SESSION_MS, tokenHash);
    return { user, tokenHash };
  };

  const membership = (projectId: string, userId: string): Role => {
    const role = q.roleOf.get(projectId, userId)?.role;
    // A project you aren't in is one you can't see: "not found", not "forbidden", so ids say nothing.
    if (!role) throw new HttpError(404, "not-found");
    return role;
  };
  const requireOwner = (role: Role) => {
    if (role !== "owner") throw new HttpError(403, "forbidden");
  };

  const projectSummary = (projectId: string, userId: string) => {
    const p = q.projectMeta.get(projectId);
    if (!p) throw new HttpError(404, "not-found");
    const role = membership(projectId, userId);
    const owner = q.userById.get(p.owner_id);
    return {
      id: p.id,
      name: p.name,
      role,
      owner: owner ? publicUser(owner) : null,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    };
  };

  /* ---------- routes ---------- */

  type Handler = (ctx: { req: IncomingMessage; params: Record<string, string>; ip: string }) => Promise<{ status?: number; body?: unknown }>;
  const routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler }[] = [];
  const route = (method: string, path: string, handler: Handler) => {
    const keys: string[] = [];
    const pattern = new RegExp(`^${path.replace(/:([a-zA-Z]+)/g, (_m, key: string) => (keys.push(key), "([A-Za-z0-9_-]{1,100})"))}$`);
    routes.push({ method, pattern, keys, handler });
  };

  route("GET", "/api/health", async () => ({ body: { ok: true, protocol: PROTOCOL_VERSION, ...rooms.stats() } }));

  route("POST", "/api/auth/register", async ({ req, ip }) => {
    if (!registerByIp.take(ip)) throw new HttpError(429, "rate-limited", registerByIp.retryAfter(ip));
    const body = await readBody(req, SMALL_BODY);
    if (!isRec(body)) throw new HttpError(400, "invalid");
    const email = readEmail(body.email);
    const name = readName(body.name, MAX_NAME);
    if (!email) throw new HttpError(400, "invalid-email");
    if (!name) throw new HttpError(400, "invalid-name");
    const password = readPassword(body.password);
    if (!password) throw new HttpError(400, "weak-password");
    if (q.userByEmail.get(email)) throw new HttpError(409, "email-taken");
    const id = randomUUID();
    const hash = await hashPassword(password);
    try {
      q.insertUser.run(id, email, name, colorFor(id), hash, Date.now());
    } catch {
      // Two registrations with one address at once: the second loses.
      throw new HttpError(409, "email-taken");
    }
    const user = q.userById.get(id) as UserRow;
    return { status: 201, body: { token: newSession(id), user: account(user) } };
  });

  route("POST", "/api/auth/login", async ({ req, ip }) => {
    const body = await readBody(req, SMALL_BODY);
    if (!isRec(body)) throw new HttpError(400, "invalid");
    const email = readEmail(body.email) ?? "";
    if (!loginByIp.take(ip)) throw new HttpError(429, "rate-limited", loginByIp.retryAfter(ip));
    if (email && !loginByEmail.take(email)) throw new HttpError(429, "rate-limited", loginByEmail.retryAfter(email));
    const password = typeof body.password === "string" ? body.password.slice(0, MAX_PASSWORD) : "";
    const user = email ? q.userByEmail.get(email) : undefined;
    // The same work whether or not there is such an account.
    const ok = await verifyPassword(password, user?.password ?? null);
    if (!user || !ok) throw new HttpError(401, "invalid-credentials");
    loginByEmail.reset(email);
    return { body: { token: newSession(user.id), user: account(user) } };
  });

  route("POST", "/api/auth/logout", async ({ req }) => {
    const { tokenHash } = authenticate(req);
    q.deleteSession.run(tokenHash);
    rooms.sessionsEnded({ tokenHash });
    return { status: 204 };
  });

  route("POST", "/api/auth/logout-all", async ({ req }) => {
    const { user } = authenticate(req);
    q.deleteSessionsOfUser.run(user.id);
    rooms.sessionsEnded({ userId: user.id });
    return { status: 204 };
  });

  route("GET", "/api/me", async ({ req }) => ({ body: { user: account(authenticate(req).user) } }));

  route("PATCH", "/api/me", async ({ req }) => {
    const { user } = authenticate(req);
    const body = await readBody(req, SMALL_BODY);
    if (!isRec(body)) throw new HttpError(400, "invalid");
    const name = body.name === undefined ? user.name : readName(body.name, MAX_NAME);
    const color = body.color === undefined ? user.color : typeof body.color === "string" && PROFILE_COLORS.includes(body.color) ? body.color : null;
    if (!name) throw new HttpError(400, "invalid-name");
    if (!color) throw new HttpError(400, "invalid");
    q.updateProfile.run(name, color, user.id);
    const updated = q.userById.get(user.id) as UserRow;
    rooms.userUpdated(publicUser(updated));
    return { body: { user: account(updated) } };
  });

  route("POST", "/api/me/password", async ({ req, ip }) => {
    const { user, tokenHash } = authenticate(req);
    if (!loginByIp.take(ip)) throw new HttpError(429, "rate-limited", loginByIp.retryAfter(ip));
    const body = await readBody(req, SMALL_BODY);
    if (!isRec(body)) throw new HttpError(400, "invalid");
    const next = readPassword(body.next);
    if (!next) throw new HttpError(400, "weak-password");
    if (!(await verifyPassword(typeof body.current === "string" ? body.current : "", user.password))) throw new HttpError(403, "wrong-password");
    q.updatePassword.run(await hashPassword(next), user.id);
    // Every other device signed in as this account is signed out: whoever had the old password has nothing.
    q.deleteOtherSessions.run(user.id, tokenHash);
    rooms.sessionsEnded({ userId: user.id }, tokenHash);
    return { status: 204 };
  });

  route("DELETE", "/api/me", async ({ req, ip }) => {
    const { user } = authenticate(req);
    if (!loginByIp.take(ip)) throw new HttpError(429, "rate-limited", loginByIp.retryAfter(ip));
    const body = await readBody(req, SMALL_BODY);
    if (!isRec(body) || !(await verifyPassword(typeof body.password === "string" ? body.password : "", user.password))) throw new HttpError(403, "wrong-password");
    const owned = q.projectsOfUser.all(user.id).filter((p) => p.role === "owner");
    q.transaction(() => {
      for (const p of owned) q.deleteProject.run(p.id);
      q.deleteSessionsOfUser.run(user.id);
      // Comments, memberships and invitations go with the account.
      q.deleteUserRow.run(user.id);
    });
    for (const p of owned) rooms.projectDeleted(p.id);
    rooms.sessionsEnded({ userId: user.id });
    return { status: 204 };
  });

  /* ---------- projects ---------- */

  route("GET", "/api/projects", async ({ req }) => {
    const { user } = authenticate(req);
    return {
      body: {
        projects: q.projectsOfUser.all(user.id).map((p) => ({
          id: p.id,
          name: p.name,
          role: p.role,
          owner: { id: p.owner_id, name: p.owner_name, color: p.owner_color },
          members: p.members,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
        })),
        invitations: q.invitesOfUser.all(user.id).map((i) => ({
          id: i.id,
          project: { id: i.project_id, name: i.project_name },
          role: i.role,
          from: { id: i.from_id, name: i.from_name, color: i.from_color },
          createdAt: i.created_at,
        })),
      },
    };
  });

  route("POST", "/api/projects", async ({ req }) => {
    const { user } = authenticate(req);
    const body = await readBody(req, options.maxDocBytes);
    if (!isRec(body)) throw new HttpError(400, "invalid");
    const name = readName(body.name, MAX_PROJECT_NAME);
    const doc = readDoc(body.doc);
    if (!name || !doc) throw new HttpError(400, "invalid");
    const id = randomUUID();
    const now = Date.now();
    q.transaction(() => {
      q.insertProject.run(id, name, user.id, JSON.stringify(doc), now, now);
      q.insertMember.run(id, user.id, "owner", now);
    });
    return { status: 201, body: { project: projectSummary(id, user.id) } };
  });

  route("GET", "/api/projects/:id", async ({ req, params }) => {
    const { user } = authenticate(req);
    const project = projectSummary(params.id, user.id);
    const owner = project.role === "owner";
    return {
      body: {
        project,
        // Addresses are the owner's business only.
        members: q.membersOf.all(params.id).map((m) => ({ user: { id: m.user_id, name: m.name, color: m.color, ...(owner ? { email: m.email } : {}) }, role: m.role, addedAt: m.added_at })),
        ...(owner
          ? {
              invites: q.invitesOfProject.all(params.id).map((i) => ({ id: i.id, user: { id: i.user_id, name: i.name, color: i.color, email: i.email }, role: i.role, createdAt: i.created_at })),
              links: q.linksOfProject.all(params.id).map((l) => ({ id: l.id, role: l.role, createdAt: l.created_at, expiresAt: l.expires_at })),
            }
          : {}),
      },
    };
  });

  route("PATCH", "/api/projects/:id", async ({ req, params }) => {
    const { user } = authenticate(req);
    const role = membership(params.id, user.id);
    if (!canEdit(role)) throw new HttpError(403, "forbidden");
    const body = await readBody(req, SMALL_BODY);
    const name = isRec(body) ? readName(body.name, MAX_PROJECT_NAME) : null;
    if (!name) throw new HttpError(400, "invalid");
    q.renameProject.run(name, Date.now(), params.id);
    rooms.projectRenamed(params.id, name);
    return { body: { project: projectSummary(params.id, user.id) } };
  });

  route("DELETE", "/api/projects/:id", async ({ req, params }) => {
    const { user } = authenticate(req);
    requireOwner(membership(params.id, user.id));
    q.deleteProject.run(params.id);
    rooms.projectDeleted(params.id);
    return { status: 204 };
  });

  /* ---------- members ---------- */

  route("PATCH", "/api/projects/:id/members/:userId", async ({ req, params }) => {
    const { user } = authenticate(req);
    requireOwner(membership(params.id, user.id));
    const body = await readBody(req, SMALL_BODY);
    const role = isRec(body) ? readRole(body.role) : null;
    if (!role) throw new HttpError(400, "invalid");
    const current = q.roleOf.get(params.id, params.userId)?.role;
    if (!current) throw new HttpError(404, "not-found");
    if (current === "owner") throw new HttpError(400, "owner-role");
    q.setRole.run(role, params.id, params.userId);
    rooms.roleChanged(params.id, params.userId, role);
    return { status: 204 };
  });

  route("DELETE", "/api/projects/:id/members/:userId", async ({ req, params }) => {
    const { user } = authenticate(req);
    const role = membership(params.id, user.id);
    const leaving = params.userId === user.id;
    if (leaving && role === "owner") throw new HttpError(400, "owner-cannot-leave");
    if (!leaving) requireOwner(role);
    if (!q.roleOf.get(params.id, params.userId)) throw new HttpError(404, "not-found");
    q.deleteMember.run(params.id, params.userId);
    rooms.roleChanged(params.id, params.userId, null);
    return { status: 204 };
  });

  /* ---------- invitations ---------- */

  route("POST", "/api/projects/:id/invites", async ({ req, params }) => {
    const { user } = authenticate(req);
    requireOwner(membership(params.id, user.id));
    const body = await readBody(req, SMALL_BODY);
    if (!isRec(body)) throw new HttpError(400, "invalid");
    const email = readEmail(body.email);
    const role = readRole(body.role);
    if (!email || !role) throw new HttpError(400, "invalid");
    const invitee = q.userByEmail.get(email);
    // Email addresses aren't verified (there is no mail server): an invitation goes to the account that registered
    // the address, and only once it exists. For someone without an account, an invite link is the way.
    if (!invitee) throw new HttpError(404, "no-account");
    if (invitee.id === user.id || q.roleOf.get(params.id, invitee.id)) throw new HttpError(409, "already-member");
    const now = Date.now();
    const existing = q.inviteFor.get(params.id, invitee.id);
    const id = existing?.id ?? randomUUID();
    if (existing) q.updateInviteRole.run(role, user.id, now, id);
    else q.insertInvite.run(id, params.id, invitee.id, role, user.id, now);
    return { status: 201, body: { invite: { id, user: { ...publicUser(invitee), email: invitee.email }, role, createdAt: now } } };
  });

  route("DELETE", "/api/projects/:id/invites/:inviteId", async ({ req, params }) => {
    const { user } = authenticate(req);
    requireOwner(membership(params.id, user.id));
    const invite = q.inviteById.get(params.inviteId);
    if (!invite || invite.project_id !== params.id) throw new HttpError(404, "not-found");
    q.deleteInvite.run(invite.id);
    return { status: 204 };
  });

  const answerInvite = (accept: boolean): Handler => async ({ req, params }) => {
    const { user } = authenticate(req);
    const invite = q.inviteById.get(params.id);
    if (!invite || invite.user_id !== user.id) throw new HttpError(404, "not-found");
    q.transaction(() => {
      q.deleteInvite.run(invite.id);
      if (accept && !q.roleOf.get(invite.project_id, user.id)) q.insertMember.run(invite.project_id, user.id, invite.role, Date.now());
    });
    return accept ? { body: { project: projectSummary(invite.project_id, user.id) } } : { status: 204 };
  };
  route("POST", "/api/invites/:id/accept", answerInvite(true));
  route("POST", "/api/invites/:id/decline", answerInvite(false));

  /* ---------- invite links ---------- */

  route("POST", "/api/projects/:id/links", async ({ req, params }) => {
    const { user } = authenticate(req);
    requireOwner(membership(params.id, user.id));
    const body = await readBody(req, SMALL_BODY);
    const role = isRec(body) ? readRole(body.role) : null;
    const days = isRec(body) && typeof body.days === "number" && Number.isInteger(body.days) && body.days >= 1 && body.days <= 365 ? body.days : null;
    if (!role) throw new HttpError(400, "invalid");
    const token = newToken();
    const now = Date.now();
    const id = randomUUID();
    const expiresAt = days ? now + days * 24 * 60 * 60 * 1000 : null;
    q.insertLink.run(id, hashToken(token), params.id, role, user.id, now, expiresAt);
    // The token is shown this once: only its hash is kept.
    return { status: 201, body: { link: { id, role, createdAt: now, expiresAt }, token } };
  });

  route("DELETE", "/api/projects/:id/links/:linkId", async ({ req, params }) => {
    const { user } = authenticate(req);
    requireOwner(membership(params.id, user.id));
    q.deleteLink.run(params.linkId, params.id);
    return { status: 204 };
  });

  route("POST", "/api/join", async ({ req, ip }) => {
    const { user } = authenticate(req);
    if (!joinByIp.take(ip)) throw new HttpError(429, "rate-limited", joinByIp.retryAfter(ip));
    const body = await readBody(req, SMALL_BODY);
    const token = isRec(body) ? readToken(body.token) : null;
    const link = token ? q.linkByHash.get(hashToken(token)) : undefined;
    if (!link || (link.expires_at !== null && link.expires_at < Date.now())) throw new HttpError(404, "link-invalid");
    // Already in it: the link changes nothing (it never lowers a role, or raises one).
    if (!q.roleOf.get(link.project_id, user.id)) q.insertMember.run(link.project_id, user.id, link.role, Date.now());
    const pending = q.inviteFor.get(link.project_id, user.id);
    if (pending) q.deleteInvite.run(pending.id);
    return { body: { project: projectSummary(link.project_id, user.id) } };
  });

  /* ---------- the handler ---------- */

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      Vary: "Origin",
    };
    if (allowOrigin(origin)) {
      headers["Access-Control-Allow-Origin"] = origin as string;
      headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
      headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS";
      headers["Access-Control-Max-Age"] = "600";
    }
    const reply = (status: number, body?: unknown, extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...headers, ...extra });
      res.end(body === undefined || status === 204 ? undefined : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return reply(204);
    // A page from another origin isn't let in, even if its browser would show it nothing.
    if (origin && !allowOrigin(origin)) return reply(403, { error: "origin" });
    const url = new URL(req.url ?? "/", "http://local");
    const ip = req.socket.remoteAddress ?? "";
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.pattern.exec(url.pathname);
      if (!m) continue;
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => (params[k] = m[i + 1]));
      try {
        const out = await r.handler({ req, params, ip });
        return reply(out.status ?? 200, out.body);
      } catch (error) {
        if (error instanceof HttpError) return reply(error.status, { error: error.code }, error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {});
        return reply(500, { error: "server" });
      }
    }
    return reply(404, { error: "not-found" });
  };

  return { handle, allowOrigin };
};
