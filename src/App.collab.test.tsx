import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { DEFAULT_TYPOGRAPHY, NO_BORDER } from "./lib/defaults";
import { PX_PER_MM } from "./lib/units";
import type { AppState, LabelDesign } from "./types";
import type { Change, Doc } from "./lib/collab/changes";
import { applyChanges } from "./lib/collab/changes";
import { CollabSession } from "./lib/collab/session";
import { reloadAccountState, setAccountState, socketUrl } from "./lib/collab/client";
import type { Server } from "../collab-server/testkit";
import { call, register, startServer } from "../collab-server/testkit";

/**
 * Collaboration, end to end: the editor against a real collaboration server
 * on a free port, with someone else — another editor's session — working
 * on the same project at the same time.
 */

vi.setConfig({ testTimeout: 40_000 });

const realFetch = globalThis.fetch;
let server: Server;
const others: CollabSession[] = [];

const base = { rotation: 0, visible: true };
const sharedDesign = {
  id: "shared-1",
  name: "Honey jar",
  width: 60,
  height: 30,
  unit: "mm",
  background: "#ffffff",
  border: { ...NO_BORDER },
  fonts: [],
  elements: [
    { ...base, id: "title", type: "text", name: "Title", text: "Wildflower honey", x: 2, y: 2, width: 50, height: 8, typography: { ...DEFAULT_TYPOGRAPHY } },
    { ...base, id: "badge", type: "shape", name: "Badge", fill: "#d6a50f", x: 40, y: 14, width: 12, height: 12, border: { ...NO_BORDER } },
  ],
};
const myWork: LabelDesign = { id: "mine", name: "My own label", width: 50, height: 25, unit: "mm", background: "#ffffff", border: { ...NO_BORDER }, fonts: [], elements: [] };

const seedWorkspace = () => {
  const state: AppState = { version: 1, designs: [myWork], activeId: "mine", print: { startNumber: 1, count: 1, gap: 4 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};
const storedWorkspace = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState).designs.map((d) => d.name);

beforeEach(async () => {
  vi.stubGlobal("fetch", realFetch);
  server = await startServer({ origins: ["http://localhost:3000", "http://localhost"] });
  reloadAccountState();
  seedWorkspace();
});
afterEach(async () => {
  others.splice(0).forEach((s) => s.leave());
  await server.close();
  reloadAccountState();
});

/** Ama owns the project; Kofi edits; Esi views. */
const people = async () => {
  const ama = await register(server, "Ama");
  const kofi = await register(server, "Kofi");
  const esi = await register(server, "Esi");
  const made = await call<{ project: { id: string } }>(server, "POST", "/api/projects", { name: "Honey jar", doc: { designs: [sharedDesign], print: { startNumber: 1, count: 1, gap: 4 } } }, ama.token);
  const id = made.body.project.id;
  for (const [person, role] of [
    [kofi, "editor"],
    [esi, "viewer"],
  ] as const) {
    const invite = await call<{ invite: { id: string } }>(server, "POST", `/api/projects/${id}/invites`, { email: person.email, role }, ama.token);
    await call(server, "POST", `/api/invites/${invite.body.invite.id}/accept`, undefined, person.token);
  }
  return { ama, kofi, esi, id };
};

/** Someone else, working on the project in an editor of their own. */
const otherEditor = (token: string, projectId: string) => {
  const o = { doc: null as Doc | null, session: null as unknown as CollabSession };
  o.session = new CollabSession(
    socketUrl(server.base),
    token,
    projectId,
    {
      live: () => o.doc as Doc,
      welcome: (doc) => (o.doc = doc),
      remote: (changes: Change[]) => {
        o.doc = applyChanges(o.doc as Doc, changes);
        return changes;
      },
    },
    { sendMs: 10, presenceMs: 10 }
  );
  others.push(o.session);
  return {
    ...o,
    get doc() {
      return o.doc;
    },
    edit(fn: (d: Doc) => Doc) {
      o.doc = fn(o.doc as Doc);
      o.session.localChanged();
    },
    element: (id: string) => o.doc?.designs[0].elements.find((e) => e.id === id),
  };
};
const setElement = (id: string, patch: Record<string, unknown>) => (d: Doc): Doc => ({
  ...d,
  designs: d.designs.map((design) => ({ ...design, elements: design.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
});

const surfaceText = () => document.querySelector("[data-label-surface]")?.textContent ?? "";
const signInAs = (person: { token: string; user: { id: string; name: string; email: string; color: string } }) =>
  setAccountState({ server: server.base, token: person.token, user: { ...person.user, createdAt: Date.now() }, activeProject: null });

const openShared = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Shared projects" }));
  const dialog = await screen.findByRole("dialog", { name: "Shared projects" });
  await userEvent.click(await within(dialog).findByRole("button", { name: "Open" }));
  await waitFor(() => expect(screen.getByTestId("collab-project")).toHaveTextContent("Honey jar"));
  await waitFor(() => expect(surfaceText()).toContain("Wildflower honey"));
};

describe("collaboration in the editor", () => {
  it("signs in from the header, and keeps you signed in across a reload", async () => {
    const ama = await register(server, "Ama");
    const ui = render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign in" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Server" }));
    const address = within(dialog).getByLabelText("Collaboration server");
    await userEvent.clear(address);
    await userEvent.type(address, server.base);
    await userEvent.type(within(dialog).getByLabelText("Email"), ama.email);
    await userEvent.type(within(dialog).getByLabelText("Password"), "wrong password");
    await userEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("That email and password don't match an account.");
    await userEvent.clear(within(dialog).getByLabelText("Password"));
    await userEvent.type(within(dialog).getByLabelText("Password"), ama.password);
    await userEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Your profile (Ama)" })).toBeInTheDocument();
    ui.unmount();
    reloadAccountState();
    render(<App />);
    expect(screen.getByRole("button", { name: "Your profile (Ama)" })).toBeInTheDocument();
  });

  it("registers, and changes the profile collaborators see", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign in" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Server" }));
    await userEvent.clear(within(dialog).getByLabelText("Collaboration server"));
    await userEvent.type(within(dialog).getByLabelText("Collaboration server"), server.base);
    await userEvent.click(within(dialog).getByRole("button", { name: "New here? Create an account" }));
    const reg = await screen.findByRole("dialog", { name: "Create an account" });
    await userEvent.type(within(reg).getByLabelText("Your name"), "Abena");
    await userEvent.type(within(reg).getByLabelText("Email"), "abena@example.com");
    await userEvent.type(within(reg).getByLabelText("Password"), "a long password");
    await userEvent.click(within(reg).getByRole("button", { name: "Create account" }));
    await userEvent.click(await screen.findByRole("button", { name: "Your profile (Abena)" }));
    const profile = await screen.findByRole("dialog", { name: "Your profile" });
    expect(within(profile).getByText("abena@example.com")).toBeInTheDocument();
    await userEvent.clear(within(profile).getByLabelText("Your name"));
    await userEvent.type(within(profile).getByLabelText("Your name"), "Abena K.");
    await userEvent.click(within(profile).getByRole("radio", { name: "#30a46c" }));
    await userEvent.click(within(profile).getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Profile saved.")).toBeInTheDocument();
    expect(server.q.userByEmail.get("abena@example.com")).toMatchObject({ name: "Abena K.", color: "#30a46c" });
  });

  it("opens a shared project in place of your own work — and gives your work back, untouched, when you leave", async () => {
    const { ama } = await people();
    signInAs(ama);
    render(<App />);
    expect(surfaceText()).not.toContain("Wildflower");
    await openShared();
    expect(screen.getByRole("tab", { name: /Honey jar/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /My own label/ })).not.toBeInTheDocument();
    // The Collaboration panel opened with it.
    expect(screen.getByTestId("collab-panel")).toBeInTheDocument();
    // Edits to the shared project don't reach your own work in storage.
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Badge" }));
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(server.rooms.docOf(server.q.projectsOfUser.all(ama.user.id)[0].id)?.doc.designs[0].elements.map((e) => e.id)).toEqual(["title"]));
    await new Promise((r) => setTimeout(r, 500));
    expect(storedWorkspace()).toEqual(["My own label"]);

    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Leave shared project" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /My own label/ })).toBeInTheDocument());
    expect(screen.queryByTestId("collab-project")).not.toBeInTheDocument();
    expect(storedWorkspace()).toEqual(["My own label"]);
  });

  it("shows someone else's changes, pointer and selection as they happen — and sends yours", async () => {
    const { ama, kofi, id } = await people();
    signInAs(ama);
    render(<App />);
    await openShared();
    // At 100 %, so that mm on the label are PX_PER_MM pixels.
    await userEvent.keyboard("{Control>}1{/Control}");
    const k = otherEditor(kofi.token, id);
    await waitFor(() => expect(k.doc).not.toBeNull());
    // Kofi is here: in the header and the panel.
    expect(await screen.findByRole("button", { name: /^Go to Kofi, on/ })).toBeInTheDocument();

    // His edit appears.
    k.edit(setElement("title", { text: "Acacia honey" }));
    await waitFor(() => expect(surfaceText()).toContain("Acacia honey"));
    // His pointer and his selection, in his colour, with his name.
    act(() => k.session.setPresence({ designId: "shared-1", cursor: { x: 20, y: 10 }, selection: ["badge"], tool: "move" }));
    const cursor = await waitFor(() => {
      const el = document.querySelector('[data-remote-cursor="Kofi"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(cursor.style.transform).toContain(`${20 * PX_PER_MM}`);
    expect(document.querySelector(`[data-remote-outline="${kofi.user.id}"]`)).not.toBeNull();
    // And what he did is in the activity feed.
    await userEvent.click(within(screen.getByTestId("collab-panel")).getByRole("tab", { name: "Activity" }));
    expect(within(screen.getByTestId("collab-panel")).getByText(/edited the text of Title/)).toBeInTheDocument();

    // Ama's edit reaches him.
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Badge" }));
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(k.element("badge")).toBeUndefined());
  });

  it("undoes only your own steps, never someone else's", async () => {
    const { ama, kofi, id } = await people();
    signInAs(ama);
    render(<App />);
    await openShared();
    const k = otherEditor(kofi.token, id);
    await waitFor(() => expect(k.doc).not.toBeNull());
    // Ama deletes the badge; then Kofi changes the title.
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Badge" }));
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(k.element("badge")).toBeUndefined());
    k.edit(setElement("title", { text: "Kofi's title" }));
    await waitFor(() => expect(surfaceText()).toContain("Kofi's title"));
    // Undo brings Ama's badge back — and leaves Kofi's title as he made it.
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(k.element("badge")).toBeDefined());
    expect(surfaceText()).toContain("Kofi's title");
    expect(k.element("title")?.text).toBe("Kofi's title");
  });

  it("lets a viewer look and comment, but not change the work", async () => {
    const { esi, kofi, id } = await people();
    signInAs(esi);
    render(<App />);
    await openShared();
    expect(screen.getByTestId("collab-view-only")).toHaveTextContent("View only");
    await userEvent.click(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Badge" }));
    await userEvent.keyboard("{Delete}");
    expect(await screen.findByText("You can view and comment on this project, but not change it.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Layers" })).getByRole("button", { name: "Badge" })).toBeInTheDocument();
    expect(server.rooms.docOf(id)?.doc.designs[0].elements).toHaveLength(2);

    // The Comment tool: K, then a click on the label.
    const k = otherEditor(kofi.token, id);
    await waitFor(() => expect(k.doc).not.toBeNull());
    await userEvent.keyboard("k");
    expect(screen.getByRole("button", { name: /Comment tool/ })).toHaveAttribute("aria-pressed", "true");
    const surface = document.querySelector("[data-label-surface]") as HTMLElement;
    fireEvent.pointerDown(surface, { button: 0, clientX: 30 * PX_PER_MM, clientY: 10 * PX_PER_MM });
    const composer = await screen.findByRole("dialog", { name: "New comment" });
    await userEvent.type(within(composer).getByLabelText("Add a comment"), "Can the badge be gold?");
    await userEvent.click(within(composer).getByRole("button", { name: "Post" }));
    // It's there for Kofi…
    await waitFor(() => expect(k.session.threads.get().map((t) => t.messages[0].body)).toEqual(["Can the badge be gold?"]));
    expect(k.session.threads.get()[0].messages[0].author.name).toBe("Esi");
    // …and his reply comes back into the open thread.
    const thread = await screen.findByRole("dialog", { name: "Comment 1" });
    await k.session.comment({ action: "reply", thread: k.session.threads.get()[0].id, body: "Done — it's gold now." });
    expect(await within(thread).findByText("Done — it's gold now.")).toBeInTheDocument();
    expect(document.querySelector('[data-comment-pin="1"]')).not.toBeNull();
  });

  it("shows comments someone else pins, and replies from the thread", async () => {
    const { ama, kofi, id } = await people();
    signInAs(ama);
    render(<App />);
    await openShared();
    const k = otherEditor(kofi.token, id);
    await waitFor(() => expect(k.doc).not.toBeNull());
    await k.session.comment({ action: "create", anchor: { designId: "shared-1", x: 41, y: 15, elementId: "badge", u: 0.1, v: 0.1 }, body: "Too small?" });
    const pin = await waitFor(() => {
      const el = document.querySelector('[data-comment-pin="1"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    await userEvent.click(pin);
    const thread = await screen.findByRole("dialog", { name: "Comment 1" });
    expect(within(thread).getByText("Too small?")).toBeInTheDocument();
    await userEvent.type(within(thread).getByLabelText("Reply"), "Making it bigger");
    await userEvent.click(within(thread).getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(k.session.threads.get()[0].messages.map((m) => m.body)).toEqual(["Too small?", "Making it bigger"]));
    await userEvent.click(within(thread).getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(k.session.threads.get()[0].resolvedBy?.name).toBe("Ama"));
    // The Comments tab lists it under Resolved.
    await userEvent.click(within(screen.getByTestId("collab-panel")).getByRole("tab", { name: /Comments/ }));
    await userEvent.click(within(screen.getByTestId("collab-panel")).getByRole("button", { name: "Resolved" }));
    expect(within(screen.getByTestId("collab-panel")).getByText("Too small?")).toBeInTheDocument();
  });

  it("shares the open design as a new project, and invites someone from Share", async () => {
    const ama = await register(server, "Ama");
    const kofi = await register(server, "Kofi");
    signInAs(ama);
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Shared projects" }));
    const dialog = await screen.findByRole("dialog", { name: "Shared projects" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Share it" }));
    await waitFor(() => expect(screen.getByTestId("collab-project")).toHaveTextContent("My own label"));
    const [project] = server.q.projectsOfUser.all(ama.user.id);
    expect(project).toMatchObject({ name: "My own label", role: "owner" });

    await userEvent.click(screen.getByRole("button", { name: "Share" }));
    const share = await screen.findByRole("dialog", { name: "Share “My own label”" });
    await userEvent.type(await within(share).findByLabelText("Invite someone by their account's email"), kofi.email);
    await userEvent.click(within(share).getByRole("button", { name: "Invite" }));
    expect(await within(share).findByText(`${kofi.email} · invited, as editor`)).toBeInTheDocument();
    const list = await call<{ invitations: { project: { name: string } }[] }>(server, "GET", "/api/projects", undefined, kofi.token);
    expect(list.body.invitations.map((i) => i.project.name)).toEqual(["My own label"]);
  });

  it("closes the project and says why when the owner removes you", async () => {
    const { ama, kofi, id } = await people();
    signInAs(kofi);
    render(<App />);
    await openShared();
    await call(server, "DELETE", `/api/projects/${id}/members/${kofi.user.id}`, undefined, ama.token);
    expect(await screen.findByText("The owner took you out of the shared project. You're back in your own work.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("tab", { name: /My own label/ })).toBeInTheDocument());
  });
});
