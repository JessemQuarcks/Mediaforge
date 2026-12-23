import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { MemoryDisk } from "./lib/autosave/disks";
import { createBlankDesign } from "./lib/defaults";
import { HOME_KEY, isStarter, ownProjects } from "./lib/home";
import { DAMAGED_KEY, STORAGE_KEY, normalizeDesign, readStoredState } from "./lib/storage";
import type { AppState, LabelDesign } from "./types";

/**
 * Home ▸ Recent projects in each state it can be in: reading the projects,
 * none yet, could not be read — and the projects themselves.
 */

vi.setConfig({ testTimeout: 30_000 });

const design = (id: string, name: string, updatedAt = 1000): LabelDesign => ({ ...createBlankDesign(name), id, updatedAt });
const seed = (designs: LabelDesign[]) => {
  const state: AppState = { version: 1, designs, activeId: designs[0].id, print: { startNumber: 1, count: 1, gap: 4 } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState | null;
const recent = () => within(screen.getByRole("region", { name: "Recent projects" }));
const cards = () => within(screen.getByRole("list", { name: "Projects" })).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"));

/** A disk whose records can't be listed until `open()` — or ever, after `fail()`. */
class SlowDisk extends MemoryDisk {
  private release: (() => void) | null = null;
  private gate: Promise<void> | null = new Promise<void>((resolve) => (this.release = resolve));
  broken: string | null = null;
  open() {
    this.release?.();
    this.gate = null;
  }
  async keys() {
    if (this.gate) await this.gate;
    if (this.broken) throw new Error(this.broken);
    return super.keys();
  }
}

// Home opens first (the tests' own default is the editor).
beforeEach(() => localStorage.setItem(HOME_KEY, JSON.stringify({ showOnStartup: true })));
afterEach(() => localStorage.clear());

describe("the sample the editor opens with", () => {
  it("is not a project of the user's until it is changed", () => {
    const sample: LabelDesign = { ...createBlankDesign("Sample"), starter: true };
    expect(isStarter(sample)).toBe(true);
    expect(ownProjects([sample])).toEqual([]);
    // Changed: stamped, and theirs.
    expect(isStarter({ ...sample, updatedAt: 5 })).toBe(false);
    // Beside a project of their own it is listed like any other: nothing on Home is out of reach.
    const mine = design("m", "Mine");
    expect(ownProjects([sample, mine])).toEqual([sample, mine]);
    // The mark is kept across a reload only while it still holds.
    expect(normalizeDesign(JSON.parse(JSON.stringify(sample)))?.starter).toBe(true);
    expect(normalizeDesign(JSON.parse(JSON.stringify({ ...sample, updatedAt: 5 })))).not.toHaveProperty("starter");
    expect(normalizeDesign(JSON.parse(JSON.stringify(mine)))).not.toHaveProperty("starter");
  });
});

describe("reading the projects kept in this browser", () => {
  it("says when there is nothing, and when what is there can't be read", () => {
    localStorage.clear();
    expect(readStoredState()).toEqual({ state: null, problem: null });
    seed([design("a", "Jar")]);
    expect(readStoredState()).toMatchObject({ problem: null, state: { designs: [{ name: "Jar" }] } });

    localStorage.setItem(STORAGE_KEY, '{"version":1,"designs":[{"id":');
    const damaged = readStoredState();
    expect(damaged).toMatchObject({ state: null, problem: "damaged", raw: '{"version":1,"designs":[{"id":' });
    // Put aside, so the editor saving its own state over it loses nothing.
    expect(localStorage.getItem(DAMAGED_KEY)).toBe('{"version":1,"designs":[{"id":');
    // A copy that parses but holds no design is no better.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [] }));
    expect(readStoredState().problem).toBe("damaged");
    // Still said after a reload has saved something readable in its place.
    seed([design("a", "Jar")]);
    expect(readStoredState()).toMatchObject({ problem: "damaged", state: { designs: [{ name: "Jar" }] } });
  });

  it("says when the browser won't let its storage be read", () => {
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    try {
      expect(readStoredState()).toEqual({ state: null, problem: "blocked" });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Home ▸ Recent projects", () => {
  it("invites a first project when there are none, rather than listing the sample", async () => {
    render(<App autosaveDisk={null} />);
    const empty = within(recent().getByTestId("projects-empty"));
    expect(empty.getByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Projects" })).toBeNull();
    // Nothing to count or sort.
    expect(recent().queryByLabelText("Sort")).toBeNull();

    // The prompt starts a new project…
    await userEvent.click(empty.getByRole("button", { name: /Start a new project/ }));
    const dialog = await screen.findByRole("dialog", { name: /New project/ });
    await userEvent.click(within(dialog).getByRole("button", { name: /^Create/ }));
    // …which, back on Home, is listed with the sample that is still open beside it.
    await userEvent.click(await screen.findByRole("button", { name: "Home" }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(screen.queryByTestId("projects-empty")).toBeNull();
  });

  it("opens the sample from the empty state, and lists it once it has been changed", async () => {
    render(<App autosaveDisk={null} />);
    await userEvent.click(recent().getByRole("button", { name: "Look around the sample label" }));
    expect(document.querySelector(".canvas-viewport")).not.toBeNull();
    // Unchanged, it is still nobody's project.
    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(recent().getByTestId("projects-empty")).toBeInTheDocument();
    await waitFor(() => expect(saved()?.designs[0].starter).toBe(true));

    await userEvent.click(recent().getByRole("button", { name: "Look around the sample label" }));
    const name = screen.getByLabelText("Design name");
    await userEvent.clear(name);
    await userEvent.type(name, "My juice");
    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(cards()).toEqual(["My juice"]);
  });

  it("says so when every project has been removed from Home, and brings them back", async () => {
    seed([design("a", "Jar"), design("b", "Tin")]);
    localStorage.setItem(HOME_KEY, JSON.stringify({ showOnStartup: true, hidden: ["a", "b"] }));
    render(<App autosaveDisk={null} />);
    const hidden = within(recent().getByTestId("projects-hidden"));
    expect(hidden.getByText(/2 projects have been removed from Home/)).toBeInTheDocument();
    expect(screen.queryByTestId("projects-empty")).toBeNull();
    await userEvent.click(hidden.getByRole("button", { name: "Show 2 hidden" }));
    expect(cards()).toHaveLength(2);
  });

  it("shows placeholders while the autosave is read, then the projects it held", async () => {
    // A project too big for the browser's small copy lives only in the autosave: seeded there by a first session.
    const disk = new SlowDisk();
    disk.open();
    seed([design("a", "Big jar")]);
    const first = render(<App autosaveDisk={disk} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Big jar" }));
    const name = screen.getByLabelText("Design name");
    await userEvent.type(name, " II");
    await waitFor(() => expect([...disk.records.keys()].some((k) => k.startsWith("v-"))).toBe(true), { timeout: 6000 });
    first.unmount();
    localStorage.removeItem(STORAGE_KEY);

    // A new session, the autosave slow to open.
    const slow = new SlowDisk();
    for (const [k, v] of disk.records) slow.records.set(k, v);
    render(<App autosaveDisk={slow} />);
    const loading = recent().getByTestId("projects-loading");
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(within(loading).getByText("Loading your projects…")).toBeInTheDocument();
    // Neither the sample nor "no projects yet" in the meantime.
    expect(screen.queryByTestId("projects-empty")).toBeNull();
    expect(screen.queryByRole("list", { name: "Projects" })).toBeNull();

    await act(async () => slow.open());
    await waitFor(() => expect(cards()).toEqual(["Big jar II"]));
    expect(screen.queryByTestId("projects-loading")).toBeNull();
  });

  it("shows the projects it has at once, without waiting for the autosave", () => {
    seed([design("a", "Jar")]);
    render(<App autosaveDisk={new SlowDisk()} />);
    expect(cards()).toEqual(["Jar"]);
    expect(screen.queryByTestId("projects-loading")).toBeNull();
  });

  it("says when the autosave can't be read, and reads it again on Try again", async () => {
    const disk = new SlowDisk();
    disk.broken = "The database could not be opened";
    disk.open();
    render(<App autosaveDisk={disk} />);
    const error = within(await recent().findByTestId("projects-error"));
    expect(error.getByRole("heading", { name: "The autosave couldn’t be read" })).toBeInTheDocument();
    expect(error.getByText(/The database could not be opened/)).toBeInTheDocument();
    expect(screen.queryByTestId("projects-empty")).toBeNull();

    // Put right, and tried again: no projects after all, said plainly.
    disk.broken = null;
    await userEvent.click(error.getByRole("button", { name: "Try again" }));
    expect(await recent().findByTestId("projects-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("projects-error")).toBeNull();
  });

  it("puts the problem in a line above the projects when there are projects to show", async () => {
    seed([design("a", "Jar")]);
    const disk = new SlowDisk();
    disk.broken = "The database could not be opened";
    disk.open();
    render(<App autosaveDisk={disk} />);
    const notice = within(await recent().findByTestId("projects-notice"));
    expect(notice.getByText("The autosave couldn’t be read.")).toBeInTheDocument();
    expect(cards()).toEqual(["Jar"]);
    await userEvent.click(notice.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("projects-notice")).toBeNull();
  });

  it("says when the saved copy is damaged, keeps it, and lets it be downloaded or let go", async () => {
    localStorage.setItem(STORAGE_KEY, '{"version":1,"designs":[{"id":"x","na');
    const saves: Blob[] = [];
    const createUrl = vi.fn((blob: Blob) => {
      saves.push(blob);
      return "blob:damaged";
    });
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() });
    render(<App autosaveDisk={null} />);
    const error = within(recent().getByTestId("projects-error"));
    expect(error.getByRole("heading", { name: "Your saved projects couldn’t be read" })).toBeInTheDocument();
    // Trying again would read the same damage: it isn't offered.
    expect(error.queryByRole("button", { name: "Try again" })).toBeNull();

    // The editor saves its own state where the damaged one was — which is kept aside.
    await waitFor(() => expect(saved()?.designs).toHaveLength(1));
    expect(localStorage.getItem(DAMAGED_KEY)).toBe('{"version":1,"designs":[{"id":"x","na');

    await userEvent.click(error.getByRole("button", { name: "Download the damaged copy" }));
    // The whole of what was found, as a file.
    expect(saves).toHaveLength(1);
    expect(saves[0].size).toBe('{"version":1,"designs":[{"id":"x","na'.length);
    expect(saves[0].type).toBe("application/json");

    await userEvent.click(error.getByRole("button", { name: "Discard the damaged copy and start fresh" }));
    expect(recent().getByTestId("projects-empty")).toBeInTheDocument();
    expect(localStorage.getItem(DAMAGED_KEY)).toBeNull();
  });

  it("opens the newest autosave in place of a damaged copy", async () => {
    const disk = new SlowDisk();
    disk.open();
    seed([design("a", "Jar")]);
    const first = render(<App autosaveDisk={disk} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Jar" }));
    await userEvent.type(screen.getByLabelText("Design name"), " of jam");
    await waitFor(() => expect([...disk.records.keys()].some((k) => k.startsWith("v-"))).toBe(true), { timeout: 6000 });
    first.unmount();

    localStorage.setItem(STORAGE_KEY, "not json at all");
    render(<App autosaveDisk={disk} />);
    await waitFor(() => expect(cards()).toEqual(["Jar of jam"]));
    // Recovered: nothing left to report, and nothing kept aside.
    expect(screen.queryByTestId("projects-error")).toBeNull();
    expect(screen.queryByTestId("projects-notice")).toBeNull();
    expect(localStorage.getItem(DAMAGED_KEY)).toBeNull();
  });
});
