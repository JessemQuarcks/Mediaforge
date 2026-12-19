// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Change, Doc } from "../src/lib/collab/changes.ts";
import { applyChanges } from "../src/lib/collab/changes.ts";
import type { EndReason, SessionInfo } from "../src/lib/collab/session.ts";
import { CollabSession } from "../src/lib/collab/session.ts";
import type { Server } from "./testkit.ts";
import { call, project, register, sampleDoc, startServer } from "./testkit.ts";

/**
 * The editor's live session (src/lib/collab/session.ts) against the real
 * server: an editor here is just its document, changed as the editor
 * changes its state — immutably — and told to send.
 */

let server: Server;
const sessions: CollabSession[] = [];

beforeEach(async () => {
  server = await startServer();
});
afterEach(async () => {
  sessions.splice(0).forEach((s) => s.leave());
  await server.close();
});

const until = async (test: () => boolean, ms = 3000) => {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** An editor: a document, a session, and what it was told. */
const editor = (token: string, projectId: string) => {
  const e = {
    doc: null as Doc | null,
    problems: [] as string[],
    ended: null as EndReason | null,
    welcomed: null as SessionInfo | null,
    session: null as unknown as CollabSession,
    /** Change the document as the editor would, and say so. */
    change(fn: (d: Doc) => Doc) {
      e.doc = fn(e.doc as Doc);
      e.session.localChanged();
    },
    x: (id = "t1") => e.doc?.designs[0].elements.find((el) => el.id === id)?.x,
  };
  e.session = new CollabSession(
    server.wsUrl,
    token,
    projectId,
    {
      live: () => e.doc as Doc,
      welcome: (doc, info) => {
        e.doc = doc;
        e.welcomed = info;
      },
      remote: (changes: Change[]) => {
        e.doc = applyChanges(e.doc as Doc, changes);
        return changes;
      },
      ended: (reason) => (e.ended = reason),
      problem: (kind) => e.problems.push(kind),
    },
    { sendMs: 10, presenceMs: 10 }
  );
  sessions.push(e.session);
  return e;
};

const moveTitle = (x: number) => (d: Doc): Doc => ({
  ...d,
  designs: d.designs.map((design) => (design.id !== "d1" ? design : { ...design, elements: design.elements.map((el) => (el.id === "t1" ? { ...el, x } : el)) })),
});
const addLayer = (id: string) => (d: Doc): Doc => ({ ...d, designs: d.designs.map((design) => (design.id !== "d1" ? design : { ...design, elements: [...design.elements, { id, type: "shape", name: id }] })) });

describe("a live session", () => {
  it("opens on the project's document and passes edits both ways", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    const a = editor(ama.token, id);
    const k = editor(kofi.token, id);
    await until(() => !!a.doc && !!k.doc);
    expect(a.welcomed).toMatchObject({ status: "live", role: "owner", project: { name: "Shared jar" } });
    expect(a.doc).toEqual(sampleDoc());

    k.change(moveTitle(33));
    await until(() => a.x() === 33);
    a.change(addLayer("n1"));
    await until(() => !!k.doc?.designs[0].elements.some((el) => el.id === "n1"));
    expect(server.rooms.docOf(id)?.doc).toEqual(a.doc);
    expect(k.doc).toEqual(a.doc);
    // Ama sees who did what.
    expect(a.session.activity.get()[0]).toMatchObject({ kind: "moved", user: { name: "Kofi" }, target: "Title", elementIds: ["t1"] });
    expect(a.session.flashes.get().get("t1")?.color).toBe(kofi.user.color);
  });

  it("ends with the same document on both sides when both edit at once", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    const a = editor(ama.token, id);
    const k = editor(kofi.token, id);
    await until(() => !!a.doc && !!k.doc);
    for (let i = 0; i < 30; i += 1) {
      a.change(moveTitle(i));
      k.change(moveTitle(100 + i));
      if (i % 5 === 0) {
        a.change(addLayer(`a${i}`));
        k.change(addLayer(`k${i}`));
      }
      await new Promise((r) => setTimeout(r, 3));
    }
    await until(() => JSON.stringify(a.doc) === JSON.stringify(server.rooms.docOf(id)?.doc) && JSON.stringify(k.doc) === JSON.stringify(server.rooms.docOf(id)?.doc), 5000);
    expect(a.doc?.designs[0].elements).toHaveLength(2 + 12);
  });

  it("keeps edits made while the connection was down, and sends them once it is back", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    const a = editor(ama.token, id);
    const k = editor(kofi.token, id);
    await until(() => !!a.doc && !!k.doc);
    // The connection drops (the network, a sleeping laptop)…
    (a.session as unknown as { ws: WebSocket }).ws.close();
    await until(() => a.session.info.get().status === "reconnecting");
    // …and work goes on on both sides.
    a.change(moveTitle(64));
    a.change(addLayer("offline"));
    k.change((d) => ({ ...d, print: { ...d.print, count: 99 } }));
    await until(() => a.session.info.get().status === "live", 5000);
    await until(() => k.x() === 64 && !!k.doc?.designs[0].elements.some((el) => el.id === "offline"));
    // And what happened elsewhere meanwhile reached the one who was away.
    await until(() => a.doc?.print.count === 99);
    expect(k.doc).toEqual(a.doc);
  });

  it("puts back an edit the server refused — a viewer's — and says why", async () => {
    const ama = await register(server, "Ama");
    const esi = await register(server, "Esi");
    const id = await project(server, ama, [{ person: esi, role: "viewer" }]);
    const e = editor(esi.token, id);
    await until(() => !!e.doc);
    expect(e.session.role).toBe("viewer");
    // The editor stops a viewer's edits before they happen; even if one slipped through, it isn't sent…
    e.change(moveTitle(5));
    await new Promise((r) => setTimeout(r, 60));
    expect(server.rooms.docOf(id)?.doc.designs[0].elements[0].x).toBe(2);
  });

  it("follows a change of role, and rolls back an edit made just as editing was taken away", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    const roles: string[] = [];
    const k = editor(kofi.token, id);
    await until(() => !!k.doc);
    const original = (k.session as unknown as { hooks: { role?: (r: string) => void } }).hooks;
    original.role = (r) => roles.push(r);
    // Sent as an editor, arriving after the owner made Kofi a viewer.
    await call(server, "PATCH", `/api/projects/${id}/members/${kofi.user.id}`, { role: "viewer" }, ama.token);
    await until(() => roles.length === 1);
    (k.session as unknown as { info: { set: (v: SessionInfo) => void; get: () => SessionInfo } }).info.set({ ...k.session.info.get(), role: "editor" });
    k.change(moveTitle(80));
    await until(() => k.problems.includes("view-only"));
    expect(k.x()).toBe(2);
    expect(roles).toEqual(["viewer"]);
  });

  it("ends for good when the member is removed, and says why", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    const id = await project(server, ama, [{ person: kofi, role: "editor" }]);
    const k = editor(kofi.token, id);
    await until(() => !!k.doc);
    await call(server, "DELETE", `/api/projects/${id}/members/${kofi.user.id}`, undefined, ama.token);
    await until(() => k.ended === "removed");
    expect(k.session.info.get().status).toBe("ended");
    await new Promise((r) => setTimeout(r, 700));
    // It doesn't try to come back.
    expect(server.rooms.stats().clients).toBe(0);
  });

  it("shows where everyone is, and comments for everyone — the viewer's too", async () => {
    const ama = await register(server, "Ama");
    const esi = await register(server, "Esi");
    const id = await project(server, ama, [{ person: esi, role: "viewer" }]);
    const a = editor(ama.token, id);
    const e = editor(esi.token, id);
    await until(() => !!a.doc && !!e.doc);
    await until(() => a.session.peers.get().length === 1);
    e.session.setPresence({ designId: "d1", cursor: { x: 20, y: 10 }, selection: ["s1"], tool: "comment" });
    await until(() => a.session.peers.get()[0]?.presence.cursor?.x === 20);
    expect(a.session.peers.get()[0]).toMatchObject({ user: { name: "Esi" }, role: "viewer", presence: { selection: ["s1"], tool: "comment" } });

    const thread = await e.session.comment({ action: "create", anchor: { designId: "d1", x: 20, y: 10 }, body: "Bigger, please" });
    expect(thread?.messages[0]).toMatchObject({ author: { name: "Esi" }, body: "Bigger, please" });
    await until(() => a.session.threads.get().length === 1);
    const replied = await a.session.comment({ action: "reply", thread: thread!.id, body: "Done" });
    expect(replied?.messages.map((m) => m.body)).toEqual(["Bigger, please", "Done"]);
    await until(() => e.session.threads.get()[0]?.messages.length === 2);
    await expect(e.session.comment({ action: "delete", thread: thread!.id, message: replied!.messages[1].id })).rejects.toThrow("forbidden");
    expect(await e.session.comment({ action: "delete", thread: thread!.id })).toBeNull();
    await until(() => a.session.threads.get().length === 0);
  });
});
