// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Change } from "../src/lib/collab/changes.ts";
import { PROTOCOL_VERSION } from "../src/lib/collab/protocol.ts";
import { openDatabase } from "./db.ts";
import type { Server } from "./testkit.ts";
import { ORIGIN, Peer, call, frame, join, project, rawSocket, register, sampleDoc, startServer } from "./testkit.ts";

let server: Server;
const peers: Peer[] = [];
const track = <T extends { peer: Peer }>(x: T) => (peers.push(x.peer), x);

beforeEach(async () => {
  server = await startServer();
});
afterEach(async () => {
  peers.splice(0).forEach((p) => p.close());
  await server.close();
});

/* ------------------------------------------------------------------ accounts */

describe("accounts", () => {
  it("registers, signs in and out, and says who you are", async () => {
    const reg = await call<{ token: string; user: Record<string, unknown> }>(server, "POST", "/api/auth/register", { email: " Ama@Example.com ", name: "  Ama   Mensah ", password: "a long password" });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(reg.body.user).toMatchObject({ email: "ama@example.com", name: "Ama Mensah", color: expect.stringMatching(/^#[0-9a-f]{6}$/) });
    expect(reg.body.user).not.toHaveProperty("password");

    const me = await call(server, "GET", "/api/me", undefined, reg.body.token);
    expect(me.body).toEqual({ user: reg.body.user });

    const login = await call<{ token: string }>(server, "POST", "/api/auth/login", { email: "AMA@example.com", password: "a long password" });
    expect(login.status).toBe(200);
    expect(login.body.token).not.toBe(reg.body.token);

    expect((await call(server, "POST", "/api/auth/logout", undefined, login.body.token)).status).toBe(204);
    expect((await call(server, "GET", "/api/me", undefined, login.body.token)).status).toBe(401);
    // The other session is untouched.
    expect((await call(server, "GET", "/api/me", undefined, reg.body.token)).status).toBe(200);
  });

  it("refuses what an account can't be", async () => {
    const bad = (body: unknown) => call(server, "POST", "/api/auth/register", body);
    expect((await bad({ email: "not an email", name: "A", password: "long enough" })).body).toEqual({ error: "invalid-email" });
    expect((await bad({ email: "a@b.co", name: "   ", password: "long enough" })).body).toEqual({ error: "invalid-name" });
    expect((await bad({ email: "a@b.co", name: "A", password: "short" })).body).toEqual({ error: "weak-password" });
    expect((await bad({ email: "a@b.co", name: "x".repeat(61), password: "long enough" })).body).toEqual({ error: "invalid-name" });
    expect((await bad({ email: "a@b.co", name: "A", password: "long enough" })).status).toBe(201);
    expect((await bad({ email: "A@B.CO", name: "B", password: "long enough" })).body).toEqual({ error: "email-taken" });
    expect((await call(server, "POST", "/api/auth/register", "not json at all")).status).toBe(400);
  });

  it("gives the same answer for a wrong password and an unknown address, and keeps no password readable", async () => {
    const ama = await register(server, "Ama");
    const wrong = await call(server, "POST", "/api/auth/login", { email: ama.email, password: "not it" });
    const unknown = await call(server, "POST", "/api/auth/login", { email: "nobody@example.com", password: "not it" });
    expect([wrong.status, wrong.body]).toEqual([401, { error: "invalid-credentials" }]);
    expect([unknown.status, unknown.body]).toEqual([401, { error: "invalid-credentials" }]);
    const row = server.q.userByEmail.get(ama.email);
    expect(row?.password).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(row?.password).not.toContain("correct horse");
    // Sessions are kept as hashes only.
    expect(server.db.prepare("SELECT token_hash FROM sessions").all().map((r) => (r as { token_hash: string }).token_hash)).not.toContain(ama.token);
  });

  it("slows down guessing: ten wrong passwords for one address, then a pause", async () => {
    const ama = await register(server, "Ama");
    for (let i = 0; i < 10; i += 1) expect((await call(server, "POST", "/api/auth/login", { email: ama.email, password: `guess ${i}` })).status).toBe(401);
    const blocked = await call(server, "POST", "/api/auth/login", { email: ama.email, password: ama.password });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "rate-limited" });
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("changes a name and colour, and refuses a colour outside the palette", async () => {
    const ama = await register(server, "Ama");
    const res = await call<{ user: { name: string; color: string } }>(server, "PATCH", "/api/me", { name: "Ama M.", color: "#30a46c" }, ama.token);
    expect(res.body.user).toMatchObject({ name: "Ama M.", color: "#30a46c" });
    expect((await call(server, "PATCH", "/api/me", { color: "red; background:url(x)" }, ama.token)).body).toEqual({ error: "invalid" });
    expect((await call(server, "PATCH", "/api/me", { name: "" }, ama.token)).body).toEqual({ error: "invalid-name" });
  });

  it("changes a password, signing out every other session", async () => {
    const ama = await register(server, "Ama");
    const other = await call<{ token: string }>(server, "POST", "/api/auth/login", { email: ama.email, password: ama.password });
    expect((await call(server, "POST", "/api/me/password", { current: "wrong", next: "a brand new one" }, ama.token)).body).toEqual({ error: "wrong-password" });
    expect((await call(server, "POST", "/api/me/password", { current: ama.password, next: "short" }, ama.token)).body).toEqual({ error: "weak-password" });
    expect((await call(server, "POST", "/api/me/password", { current: ama.password, next: "a brand new one" }, ama.token)).status).toBe(204);
    expect((await call(server, "GET", "/api/me", undefined, ama.token)).status).toBe(200);
    expect((await call(server, "GET", "/api/me", undefined, other.body.token)).status).toBe(401);
    expect((await call(server, "POST", "/api/auth/login", { email: ama.email, password: ama.password })).status).toBe(401);
    expect((await call(server, "POST", "/api/auth/login", { email: ama.email, password: "a brand new one" })).status).toBe(200);
  });

  it("deletes an account, with the projects it owns", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    expect((await call(server, "DELETE", "/api/me", { password: "wrong" }, ama.token)).status).toBe(403);
    expect((await call(server, "DELETE", "/api/me", { password: ama.password }, ama.token)).status).toBe(204);
    expect((await call(server, "GET", "/api/me", undefined, ama.token)).status).toBe(401);
    expect((await call(server, "GET", `/api/projects/${id}`, undefined, kofi.token)).status).toBe(404);
  });

  it("ends sessions after 30 days without use", async () => {
    const ama = await register(server, "Ama");
    server.db.prepare("UPDATE sessions SET expires_at = ?").run(Date.now() - 1);
    expect((await call(server, "GET", "/api/me", undefined, ama.token)).status).toBe(401);
    expect(server.db.prepare("SELECT COUNT(*) AS n FROM sessions").get()).toEqual({ n: 0 });
  });
});

/* ------------------------------------------------------------------ projects and people */

describe("projects and who is in them", () => {
  it("creates a project from a document, and lists it for its owner only", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama);
    const mine = await call<{ projects: { id: string; role: string; name: string; owner: { name: string } }[] }>(server, "GET", "/api/projects", undefined, ama.token);
    expect(mine.body.projects).toEqual([expect.objectContaining({ id, role: "owner", name: "Shared jar", owner: expect.objectContaining({ name: "Ama" }), members: 1 })]);
    expect((await call<{ projects: unknown[] }>(server, "GET", "/api/projects", undefined, kofi.token)).body.projects).toEqual([]);
    // Someone else's project is not there at all.
    expect((await call(server, "GET", `/api/projects/${id}`, undefined, kofi.token)).status).toBe(404);
    expect((await call(server, "GET", "/api/projects", undefined)).status).toBe(401);
  });

  it("refuses a document that isn't one", async () => {
    const ama = await register(server, "Ama");
    const post = (doc: unknown) => call(server, "POST", "/api/projects", { name: "X", doc }, ama.token);
    expect((await post({ designs: [] })).status).toBe(400);
    expect((await post({ designs: [{ id: "d1" }] })).status).toBe(400);
    expect((await post({ designs: [{ id: "d1", elements: [{ id: "a" }, { id: "a" }] }] })).status).toBe(400);
    expect((await post({ designs: [{ id: "d1", elements: [], smartContentOf: { designId: "x" } }] })).status).toBe(400);
    expect((await post(sampleDoc())).status).toBe(201);
  });

  it("invites an account: it must exist, it must accept, and only the owner may invite", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const esi = await register(server, "Esi");
    const id = await project(server, ama);
    expect((await call(server, "POST", `/api/projects/${id}/invites`, { email: "stranger@example.com", role: "editor" }, ama.token)).body).toEqual({ error: "no-account" });
    expect((await call(server, "POST", `/api/projects/${id}/invites`, { email: ama.email, role: "editor" }, ama.token)).body).toEqual({ error: "already-member" });
    expect((await call(server, "POST", `/api/projects/${id}/invites`, { email: kofi.email, role: "owner" }, ama.token)).status).toBe(400);
    const invite = await call<{ invite: { id: string; user: { name: string } } }>(server, "POST", `/api/projects/${id}/invites`, { email: kofi.email, role: "editor" }, ama.token);
    expect(invite.status).toBe(201);
    expect(invite.body.invite.user.name).toBe("Kofi");

    // Not a member yet: the project isn't there for Kofi, but the invitation is.
    expect((await call(server, "GET", `/api/projects/${id}`, undefined, kofi.token)).status).toBe(404);
    const list = await call<{ invitations: { id: string; role: string; project: { name: string }; from: { name: string } }[] }>(server, "GET", "/api/projects", undefined, kofi.token);
    expect(list.body.invitations).toEqual([expect.objectContaining({ id: invite.body.invite.id, role: "editor", project: expect.objectContaining({ name: "Shared jar" }), from: expect.objectContaining({ name: "Ama" }) })]);
    // Someone else can't accept it.
    expect((await call(server, "POST", `/api/invites/${invite.body.invite.id}/accept`, undefined, esi.token)).status).toBe(404);
    const accepted = await call<{ project: { role: string } }>(server, "POST", `/api/invites/${invite.body.invite.id}/accept`, undefined, kofi.token);
    expect(accepted.body.project.role).toBe("editor");

    // Kofi edits, but invites no one.
    expect((await call(server, "POST", `/api/projects/${id}/invites`, { email: esi.email, role: "viewer" }, kofi.token)).status).toBe(403);
    const detail = await call<{ members: { user: { name: string; email?: string }; role: string }[]; invites?: unknown }>(server, "GET", `/api/projects/${id}`, undefined, kofi.token);
    expect(detail.body.members.map((m) => [m.user.name, m.role])).toEqual([
      ["Ama", "owner"],
      ["Kofi", "editor"],
    ]);
    // Addresses and pending invitations are the owner's to see.
    expect(detail.body.members.every((m) => m.user.email === undefined)).toBe(true);
    expect(detail.body.invites).toBeUndefined();
  });

  it("declines and revokes invitations", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama);
    const first = await call<{ invite: { id: string } }>(server, "POST", `/api/projects/${id}/invites`, { email: kofi.email, role: "viewer" }, ama.token);
    expect((await call(server, "POST", `/api/invites/${first.body.invite.id}/decline`, undefined, kofi.token)).status).toBe(204);
    expect((await call(server, "GET", `/api/projects/${id}`, undefined, kofi.token)).status).toBe(404);
    const second = await call<{ invite: { id: string } }>(server, "POST", `/api/projects/${id}/invites`, { email: kofi.email, role: "viewer" }, ama.token);
    expect((await call(server, "DELETE", `/api/projects/${id}/invites/${second.body.invite.id}`, undefined, ama.token)).status).toBe(204);
    expect((await call(server, "POST", `/api/invites/${second.body.invite.id}/accept`, undefined, kofi.token)).status).toBe(404);
  });

  it("lets editors rename, and only the owner change roles, remove people and delete", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const esi = await register(server, "Esi");
    const id = await project(server, ama, [
      { person: kofi, role: "editor" },
      { person: esi, role: "viewer" },
    ]);
    expect((await call(server, "PATCH", `/api/projects/${id}`, { name: "Honey jar" }, esi.token)).status).toBe(403);
    expect((await call<{ project: { name: string } }>(server, "PATCH", `/api/projects/${id}`, { name: "Honey jar" }, kofi.token)).body.project.name).toBe("Honey jar");
    expect((await call(server, "PATCH", `/api/projects/${id}/members/${esi.user.id}`, { role: "editor" }, kofi.token)).status).toBe(403);
    expect((await call(server, "PATCH", `/api/projects/${id}/members/${ama.user.id}`, { role: "viewer" }, ama.token)).body).toEqual({ error: "owner-role" });
    expect((await call(server, "PATCH", `/api/projects/${id}/members/${esi.user.id}`, { role: "editor" }, ama.token)).status).toBe(204);
    expect(server.q.roleOf.get(id, esi.user.id)?.role).toBe("editor");
    expect((await call(server, "DELETE", `/api/projects/${id}/members/${esi.user.id}`, undefined, kofi.token)).status).toBe(403);
    expect((await call(server, "DELETE", `/api/projects/${id}/members/${esi.user.id}`, undefined, ama.token)).status).toBe(204);
    expect((await call(server, "GET", `/api/projects/${id}`, undefined, esi.token)).status).toBe(404);
    // Anyone may leave, but the owner.
    expect((await call(server, "DELETE", `/api/projects/${id}/members/${ama.user.id}`, undefined, ama.token)).body).toEqual({ error: "owner-cannot-leave" });
    expect((await call(server, "DELETE", `/api/projects/${id}/members/${kofi.user.id}`, undefined, kofi.token)).status).toBe(204);
    expect((await call(server, "DELETE", `/api/projects/${id}`, undefined, kofi.token)).status).toBe(404);
    expect((await call(server, "DELETE", `/api/projects/${id}`, undefined, ama.token)).status).toBe(204);
    expect((await call(server, "GET", `/api/projects/${id}`, undefined, ama.token)).status).toBe(404);
  });

  it("brings people in with an invite link, which can be revoked and runs out", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const esi = await register(server, "Esi");
    const id = await project(server, ama);
    const made = await call<{ link: { id: string; role: string }; token: string }>(server, "POST", `/api/projects/${id}/links`, { role: "viewer", days: 7 }, ama.token);
    expect(made.status).toBe(201);
    expect(made.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const joined = await call<{ project: { id: string; role: string } }>(server, "POST", "/api/join", { token: made.body.token }, kofi.token);
    expect(joined.body.project).toMatchObject({ id, role: "viewer" });
    // The token itself isn't kept, and isn't shown again.
    const detail = await call<{ links: { id: string }[] }>(server, "GET", `/api/projects/${id}`, undefined, ama.token);
    expect(JSON.stringify(detail.body)).not.toContain(made.body.token);
    expect(detail.body.links.map((l) => l.id)).toEqual([made.body.link.id]);

    expect((await call(server, "DELETE", `/api/projects/${id}/links/${made.body.link.id}`, undefined, ama.token)).status).toBe(204);
    expect((await call(server, "POST", "/api/join", { token: made.body.token }, esi.token)).body).toEqual({ error: "link-invalid" });

    const old = await call<{ token: string }>(server, "POST", `/api/projects/${id}/links`, { role: "editor", days: 1 }, ama.token);
    server.db.prepare("UPDATE links SET expires_at = ?").run(Date.now() - 1);
    expect((await call(server, "POST", "/api/join", { token: old.body.token }, esi.token)).body).toEqual({ error: "link-invalid" });
    expect((await call(server, "POST", "/api/join", { token: "x".repeat(43) }, esi.token)).body).toEqual({ error: "link-invalid" });
    // Only the owner makes links.
    expect((await call(server, "POST", `/api/projects/${id}/links`, { role: "editor" }, kofi.token)).status).toBe(403);
  });

  it("answers the editor's own origin only", async () => {
    const ok = await call(server, "GET", "/api/health", undefined, undefined, { origin: ORIGIN });
    expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const other = await call(server, "GET", "/api/health", undefined, undefined, { origin: "https://evil.example" });
    expect(other.status).toBe(403);
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    const preflight = await fetch(`${server.base}/api/projects`, { method: "OPTIONS", headers: { origin: ORIGIN, "access-control-request-method": "POST" } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toContain("Authorization");
  });
});

/* ------------------------------------------------------------------ live */

const move = (x: number): Change[] => [{ t: "eset", id: "d1", eid: "t1", f: { x }, u: [] }];

describe("working on a project together", () => {
  it("welcomes a member with the document, their role, and who else is there", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    const a = track(await join(server, ama.token, id));
    expect(a.welcome).toMatchObject({ v: PROTOCOL_VERSION, role: "owner", user: { id: ama.user.id, name: "Ama" }, project: { id, name: "Shared jar" }, seq: 0, peers: [], threads: [] });
    expect(a.welcome.doc).toEqual(sampleDoc());
    const k = track(await join(server, kofi.token, id));
    expect(k.welcome.peers.map((p) => [p.user.name, p.role])).toEqual([["Ama", "owner"]]);
    const joined = await a.peer.next("join");
    expect(joined.peer).toMatchObject({ clientId: k.welcome.clientId, user: { name: "Kofi" }, role: "editor" });
    k.peer.close();
    expect((await a.peer.next("leave")).clientId).toBe(k.welcome.clientId);
  });

  it("turns away a bad token, someone not in the project, an unknown project and another protocol version", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama);
    const attempt = async (hello: unknown) => {
      const p = new Peer(server.wsUrl);
      peers.push(p);
      await p.opened();
      p.send(hello);
      const bye = await p.next("bye");
      await p.whenClosed();
      return bye.reason;
    };
    expect(await attempt({ t: "hello", v: PROTOCOL_VERSION, token: "x".repeat(43), project: id })).toBe("unauthorized");
    expect(await attempt({ t: "hello", v: PROTOCOL_VERSION, token: kofi.token, project: id })).toBe("forbidden");
    expect(await attempt({ t: "hello", v: PROTOCOL_VERSION, token: ama.token, project: "nope" })).toBe("not-found");
    expect(await attempt({ t: "hello", v: 99, token: ama.token, project: id })).toBe("version");
    expect(await attempt({ t: "ops", id: 1, changes: [] })).toBe("invalid");
  });

  it("puts edits in order, sends them to everyone, and acknowledges the sender's", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    const a = track(await join(server, ama.token, id));
    const k = track(await join(server, kofi.token, id));
    k.peer.send({ t: "ops", id: 7, changes: move(25) });
    const ack = await k.peer.next("ops", (m) => m.id === 7);
    expect(ack).toMatchObject({ seq: 1, by: { name: "Kofi" }, changes: move(25) });
    const seen = await a.peer.next("ops");
    expect(seen).toMatchObject({ seq: 1, by: { id: kofi.user.id, name: "Kofi" }, clientId: k.welcome.clientId, changes: move(25) });
    // Others aren't told the sender's own number.
    expect(seen.id).toBeUndefined();
    expect(server.rooms.docOf(id)?.doc.designs[0].elements[0].x).toBe(25);
  });

  it("settles two people changing one field at once the same way for everyone", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    const a = track(await join(server, ama.token, id));
    const k = track(await join(server, kofi.token, id));
    a.peer.send({ t: "ops", id: 1, changes: move(10) });
    k.peer.send({ t: "ops", id: 1, changes: move(90) });
    const all = [await a.peer.next("ops"), await a.peer.next("ops"), await k.peer.next("ops"), await k.peer.next("ops")];
    const last = (who: number) => all.filter((_, i) => Math.floor(i / 2) === who).sort((x, y) => x.seq - y.seq).at(-1)!.changes[0];
    // Whichever came second wins — and both see the same one last.
    expect(last(0)).toEqual(last(1));
    expect(server.rooms.docOf(id)?.doc.designs[0].elements[0].x).toBe((last(0) as { f: { x: number } }).f.x);
  });

  it("refuses edits from someone who may only view, and edits that aren't edits", async () => {
    const ama = await register(server, "Ama");
    const esi = await register(server, "Esi");
    const id = await project(server, ama, [{ person: esi, role: "viewer" }]);
    const a = track(await join(server, ama.token, id));
    const e = track(await join(server, esi.token, id));
    expect(e.welcome.role).toBe("viewer");
    e.peer.send({ t: "ops", id: 3, changes: move(55) });
    expect(await e.peer.next("rejected")).toEqual({ t: "rejected", id: 3, reason: "view-only" });
    expect(await a.peer.none("ops")).toBe(true);
    expect(server.rooms.docOf(id)?.doc.designs[0].elements[0].x).toBe(2);
    a.peer.send({ t: "ops", id: 4, changes: [{ t: "eset", id: "d1", eid: "t1", f: { __proto__: 1 } }] });
    a.peer.send({ t: "ops", id: 5, changes: [{ t: "explode" }] });
    expect((await a.peer.next("rejected")).id).toBe(5);
  });

  it("keeps the document: written shortly after an edit, there for the next person who opens it", async () => {
    const ama = await register(server, "Ama");
    const id = await project(server, ama);
    const a = track(await join(server, ama.token, id));
    a.peer.send({ t: "ops", id: 1, changes: [{ t: "eput", id: "d1", e: { id: "n1", type: "text", text: "New" } }, ...move(42)] });
    await a.peer.next("ops");
    await new Promise((r) => setTimeout(r, 80));
    const row = server.q.projectById.get(id);
    expect(row?.seq).toBe(1);
    expect(JSON.parse(row!.doc).designs[0].elements.map((e: { id: string }) => e.id)).toEqual(["t1", "s1", "n1"]);
    a.peer.close();
    // Unloaded once empty; read back from the database by the next person.
    await new Promise((r) => setTimeout(r, 150));
    expect(server.rooms.docOf(id)).toBeNull();
    const again = track(await join(server, ama.token, id));
    expect(again.welcome.seq).toBe(1);
    expect(again.welcome.doc.designs[0].elements.find((e) => e.id === "t1")?.x).toBe(42);
  });

  it("keeps the document across a restart of the server", async () => {
    const path = `/tmp/collab-test-${process.pid}-${Date.now()}.db`;
    const first = await startServer({ db: path });
    const ama = await register(first, "Ama");
    const id = await project(first, ama);
    const a = await join(first, ama.token, id);
    a.peer.send({ t: "ops", id: 1, changes: move(77) });
    await a.peer.next("ops");
    a.peer.close();
    await first.close();
    first.db.close();
    const second = await startServer({ db: openDatabase(path) });
    try {
      const b = await join(second, ama.token, id);
      expect(b.welcome.doc.designs[0].elements[0].x).toBe(77);
      b.peer.close();
    } finally {
      await second.close();
    }
  });

  it("passes presence on, with who it is from decided by the server", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "viewer" }]);
    const a = track(await join(server, ama.token, id));
    const k = track(await join(server, kofi.token, id));
    k.peer.send({ t: "presence", p: { designId: "d1", cursor: { x: 12.5, y: 4 }, selection: ["t1"], tool: "move", user: { name: "Someone else" } } });
    const p = await a.peer.next("presence");
    expect(p).toEqual({ t: "presence", clientId: k.welcome.clientId, p: { designId: "d1", cursor: { x: 12.5, y: 4 }, selection: ["t1"], tool: "move" } });
    k.peer.send({ t: "presence", p: { cursor: { x: "far", y: Infinity }, selection: "all" } });
    expect((await a.peer.next("presence")).p).toEqual({ designId: null, cursor: null, selection: [], tool: "" });
    // A newcomer sees where everyone is.
    const late = track(await join(server, ama.token, id));
    expect(late.welcome.peers.find((x) => x.clientId === k.welcome.clientId)?.presence.cursor).toBeNull();
  });

  it("acts at once on a change of role, a removal, a new name, a sign-out and a deleted project", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const esi = await register(server, "Esi");
    const id = await project(server, ama, [
      { person: kofi, role: "editor" },
      { person: esi, role: "viewer" },
    ]);
    const a = track(await join(server, ama.token, id));
    const k = track(await join(server, kofi.token, id));
    const e = track(await join(server, esi.token, id));

    await call(server, "PATCH", `/api/projects/${id}/members/${kofi.user.id}`, { role: "viewer" }, ama.token);
    expect(await k.peer.next("role")).toEqual({ t: "role", role: "viewer" });
    expect((await a.peer.next("join", (m) => m.peer.user.id === kofi.user.id && m.peer.role === "viewer")).peer.clientId).toBe(k.welcome.clientId);
    k.peer.send({ t: "ops", id: 1, changes: move(5) });
    expect((await k.peer.next("rejected")).reason).toBe("view-only");

    await call(server, "PATCH", "/api/me", { name: "Kofi B." }, kofi.token);
    expect((await a.peer.next("join", (m) => m.peer.user.name === "Kofi B.")).peer.clientId).toBe(k.welcome.clientId);

    await call(server, "DELETE", `/api/projects/${id}/members/${esi.user.id}`, undefined, ama.token);
    expect((await e.peer.next("bye")).reason).toBe("removed");
    expect(await e.peer.whenClosed()).not.toBeNull();

    await call(server, "POST", "/api/auth/logout", undefined, kofi.token);
    expect((await k.peer.next("bye")).reason).toBe("signed-out");

    await call(server, "DELETE", `/api/projects/${id}`, undefined, ama.token);
    expect((await a.peer.next("bye")).reason).toBe("deleted");
  });

  it("drops a connection that floods it", async () => {
    await server.close();
    server = await startServer({ rooms: { saveMs: 20, unloadMs: 50, helloMs: 2000, maxPerSecond: 20 } });
    const ama = await register(server, "Ama");
    const id = await project(server, ama);
    const a = track(await join(server, ama.token, id));
    for (let i = 0; i < 40; i += 1) a.peer.send({ t: "ping" });
    expect((await a.peer.whenClosed())?.code).toBe(1008);
  });
});

/* ------------------------------------------------------------------ comments */

describe("comments", () => {
  const anchor = { designId: "d1", x: 10, y: 5 };

  it("lets anyone in the project comment and reply — viewers too — and tells everyone", async () => {
    const ama = await register(server, "Ama");
    const esi = await register(server, "Esi");
    const id = await project(server, ama, [{ person: esi, role: "viewer" }]);
    const a = track(await join(server, ama.token, id));
    const e = track(await join(server, esi.token, id));
    e.peer.send({ t: "comment", ref: 1, action: "create", anchor: { ...anchor, elementId: "t1", u: 0.5, v: 0.25 }, body: "  Is this the right lemon?  " });
    const mine = await e.peer.next("thread", (m) => m.ref === 1);
    expect(mine.thread).toMatchObject({ anchor: { designId: "d1", x: 10, y: 5, elementId: "t1", u: 0.5, v: 0.25 }, resolvedAt: null, messages: [{ author: { name: "Esi" }, body: "Is this the right lemon?" }] });
    const theirs = await a.peer.next("thread");
    expect(theirs.thread.id).toBe(mine.thread.id);
    expect(theirs.ref).toBeUndefined();

    a.peer.send({ t: "comment", action: "reply", thread: mine.thread.id, body: "Yes — the organic one." });
    const replied = await e.peer.next("thread");
    expect(replied.thread.messages.map((m) => [m.author.name, m.body])).toEqual([
      ["Esi", "Is this the right lemon?"],
      ["Ama", "Yes — the organic one."],
    ]);
    // There for whoever opens the project next.
    const late = track(await join(server, esi.token, id));
    expect(late.welcome.threads.map((t) => t.messages.length)).toEqual([2]);
  });

  it("resolves and reopens, edits only your own words, and deletes only yours unless you own the project", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const esi = await register(server, "Esi");
    const id = await project(server, ama, [
      { person: kofi, role: "editor" },
      { person: esi, role: "viewer" },
    ]);
    const a = track(await join(server, ama.token, id));
    const k = track(await join(server, kofi.token, id));
    const e = track(await join(server, esi.token, id));
    e.peer.send({ t: "comment", ref: 1, action: "create", anchor, body: "Typo here" });
    const thread = (await e.peer.next("thread", (m) => m.ref === 1)).thread;
    k.peer.send({ t: "comment", ref: 2, action: "reply", thread: thread.id, body: "Fixed" });
    const withReply = (await k.peer.next("thread", (m) => m.ref === 2)).thread;
    const reply = withReply.messages[1];

    k.peer.send({ t: "comment", ref: 3, action: "resolve", thread: thread.id, resolved: true });
    expect((await e.peer.next("thread", (m) => m.thread.resolvedAt !== null)).thread.resolvedBy?.name).toBe("Kofi");
    e.peer.send({ t: "comment", ref: 4, action: "resolve", thread: thread.id, resolved: false });
    expect((await e.peer.next("thread", (m) => m.ref === 4)).thread.resolvedAt).toBeNull();

    e.peer.send({ t: "comment", ref: 5, action: "edit", thread: thread.id, message: reply.id, body: "Not fixed" });
    expect(await e.peer.next("comment-error", (m) => m.ref === 5)).toMatchObject({ reason: "forbidden" });
    k.peer.send({ t: "comment", ref: 6, action: "edit", thread: thread.id, message: reply.id, body: "Fixed in v2" });
    const edited = (await k.peer.next("thread", (m) => m.ref === 6)).thread.messages[1];
    expect([edited.body, edited.editedAt !== null]).toEqual(["Fixed in v2", true]);

    e.peer.send({ t: "comment", ref: 7, action: "delete", thread: thread.id, message: reply.id });
    expect((await e.peer.next("comment-error", (m) => m.ref === 7)).reason).toBe("forbidden");
    a.peer.send({ t: "comment", ref: 8, action: "delete", thread: thread.id, message: reply.id });
    expect((await a.peer.next("thread", (m) => m.ref === 8)).thread.messages).toHaveLength(1);
    // The first message is the conversation: deleting it deletes the thread.
    e.peer.send({ t: "comment", ref: 9, action: "delete", thread: thread.id });
    expect((await a.peer.next("thread-deleted")).id).toBe(thread.id);
    expect(server.q.threadsOfProject.all(id)).toEqual([]);
  });

  it("refuses an empty comment, one on a design that isn't there, and threads of another project", async () => {
    const ama = await register(server, "Ama");
    const id = await project(server, ama);
    const other = await project(server, ama);
    const a = track(await join(server, ama.token, id));
    const b = track(await join(server, ama.token, other));
    a.peer.send({ t: "comment", ref: 1, action: "create", anchor, body: "   " });
    expect((await a.peer.next("comment-error")).ref).toBe(1);
    a.peer.send({ t: "comment", ref: 2, action: "create", anchor: { ...anchor, designId: "nope" }, body: "Hi" });
    expect((await a.peer.next("comment-error")).ref).toBe(2);
    a.peer.send({ t: "comment", ref: 3, action: "create", anchor, body: "x".repeat(4001) });
    expect((await a.peer.next("comment-error")).ref).toBe(3);
    b.peer.send({ t: "comment", ref: 4, action: "create", anchor, body: "Over here" });
    const elsewhere = (await b.peer.next("thread", (m) => m.ref === 4)).thread;
    a.peer.send({ t: "comment", ref: 5, action: "reply", thread: elsewhere.id, body: "Sneaky" });
    expect((await a.peer.next("comment-error")).ref).toBe(5);
  });
});

/* ------------------------------------------------------------------ the protocol itself */

describe("the WebSocket endpoint", () => {
  it("accepts only the editor's origin", async () => {
    const good = await rawSocket(server, { Origin: ORIGIN });
    expect(good.response).toMatch(/^HTTP\/1\.1 101/);
    good.socket.destroy();
    const bad = await rawSocket(server, { Origin: "https://evil.example" });
    expect(bad.response).toMatch(/^HTTP\/1\.1 403/);
    bad.socket.destroy();
  });

  it("closes on an unmasked frame, and on a message larger than allowed", async () => {
    const raw = await rawSocket(server);
    raw.socket.write(frame(0x1, Buffer.from("{}"), { masked: false }));
    await new Promise((r) => raw.socket.on("close", r));
    // A close frame with 1002 (protocol error) was sent first.
    expect(raw.data().readUInt16BE(2)).toBe(1002);

    await server.close();
    server = await startServer({ ws: { maxMessage: 1024 } });
    const ama = await register(server, "Ama");
    const id = await project(server, ama);
    const a = track(await join(server, ama.token, id));
    a.peer.send({ t: "ops", id: 1, changes: move(1), pad: "x".repeat(4096) });
    expect((await a.peer.whenClosed())?.code).toBe(1009);
  });

  it("puts a fragmented message back together", async () => {
    const ama = await register(server, "Ama");
    const id = await project(server, ama);
    const raw = await rawSocket(server);
    const hello = Buffer.from(JSON.stringify({ t: "hello", v: PROTOCOL_VERSION, token: ama.token, project: id }));
    raw.socket.write(frame(0x1, hello.subarray(0, 10), { more: true }));
    raw.socket.write(frame(0x9, Buffer.from("ping")));
    raw.socket.write(frame(0x0, hello.subarray(10, 30), { more: true }));
    raw.socket.write(frame(0x0, hello.subarray(30)));
    await new Promise((r) => setTimeout(r, 150));
    const text = raw.data().toString("utf8");
    // A pong came back for the ping in the middle, then the welcome.
    expect(raw.data()[0]).toBe(0x8a);
    expect(text).toContain('"t":"welcome"');
    raw.socket.destroy();
  });

  it("closes a connection that never says hello", async () => {
    await server.close();
    server = await startServer({ rooms: { saveMs: 20, unloadMs: 50, helloMs: 100, maxPerSecond: 500 } });
    const p = new Peer(server.wsUrl);
    peers.push(p);
    await p.opened();
    expect((await p.next("bye")).reason).toBe("invalid");
  });
});
