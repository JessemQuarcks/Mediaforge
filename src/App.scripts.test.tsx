import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import BatchDialog, { BATCH_SETTINGS_KEY } from "./components/BatchDialog";
import { SCRIPT_DRAFT_KEY } from "./components/ScriptConsole";
import type { Processor } from "./lib/batch/process";
import { cancelBatch, clearBatchRun, getBatchRun } from "./lib/batch/store";
import { installExtension, resetExtensions } from "./lib/extensions/manager";
import { setSpawner } from "./lib/extensions/sandbox";
import { clearActivities } from "./lib/jobs/activity";
import { resetRunsForTests } from "./lib/scripting/runs";
import { getScripts, loadScripts, resetScriptsForTests, saveScript } from "./lib/scripting/store";
import { STORAGE_KEY } from "./lib/storage";
import { inlineSpawner, killSandboxes, liveSandboxes } from "./test/extensionSandbox";
import type { AppState, LabelDesign, LabelElement } from "./types";

/** Scripts: the console, saved scripts in File ▸ Scripts, extensions' commands, and a batch's post-process. */

vi.setConfig({ testTimeout: 30_000 });

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as AppState;
const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };
const box = (id: string, name: string): LabelElement => ({ id, type: "shape", name, x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: NONE });

const start = () => {
  const design: LabelDesign = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: NONE, fonts: [], elements: [box("a", "Box"), box("b", "Tag")] };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } }));
  render(<App />);
};

const fileMenu = async (...path: string[]) => {
  await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Scripts" }));
  for (const label of path) await userEvent.click(screen.getByRole("menuitem", { name: label }));
};
const openConsole = async () => {
  await fileMenu("Script console…");
  return within(await screen.findByRole("dialog", { name: "Script console" }));
};
/** Put text in the editor (typing braces through user-event is its own language). */
const write = (win: ReturnType<typeof within>, source: string) => fireEvent.change(win.getByLabelText("Script"), { target: { value: source } });
const output = (win: ReturnType<typeof within>) => Array.from((win.getByRole("log") as HTMLElement).querySelectorAll<HTMLElement>("[data-kind]"), (e) => `${e.dataset.kind}: ${e.lastElementChild?.textContent}`);
const idle = (win: ReturnType<typeof within>) => waitFor(() => expect(win.getByRole("button", { name: "▶ Run" })).toBeEnabled());

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  resetScriptsForTests();
  resetRunsForTests();
  await loadScripts();
  setSpawner(inlineSpawner);
});
afterEach(() => {
  resetExtensions();
  killSandboxes();
  setSpawner(null);
  localStorage.clear();
});

describe("the script console", () => {
  it("runs a script against the documents as one undo step, and shows what it said", async () => {
    start();
    const win = await openConsole();
    write(win, `const copy = app.activeDocument.duplicate("Jar – Lemon");\ncopy.layer("Tag").name = "Lemon tag";\nconsole.log("made", copy.name);\nreturn app.documents.length;`);
    await userEvent.type(win.getByLabelText("Script name"), "Variants");
    await userEvent.click(win.getByRole("button", { name: "▶ Run" }));
    await waitFor(() => expect(saved().designs).toHaveLength(2));
    expect(saved().designs[1]).toMatchObject({ name: "Jar – Lemon" });
    expect(saved().designs[1].elements.map((e) => e.name)).toEqual(["Box", "Lemon tag"]);
    // The copy has a tab of its own.
    expect(screen.getByRole("tab", { name: /Jar – Lemon/ })).toBeInTheDocument();
    await idle(win);
    expect(output(win)).toEqual(["start: Variants", "log: made Jar – Lemon", "returned: 2", expect.stringMatching(/^done: Done in \d+ ms: 1 document added\.$/)]);
    expect(liveSandboxes()).toBe(0);

    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Undo Script: Variants/ }));
    await waitFor(() => expect(saved().designs).toHaveLength(1));
  });

  it("says what went wrong, with the line, and leaves the documents alone", async () => {
    start();
    const win = await openConsole();
    write(win, `app.activeDocument.name = "Half";\napp.activeDocument.layer("Nope").remove();`);
    await userEvent.click(win.getByRole("button", { name: "▶ Run" }));
    await waitFor(() => expect(output(win).at(-1)).toMatch(/^failed: TypeError: .* \(line 2\)$/));
    expect(saved().designs[0].name).toBe("Jar");
    // The draft is kept for next time the console opens.
    expect(JSON.parse(localStorage.getItem(SCRIPT_DRAFT_KEY)!).source).toContain(`layer("Nope")`);
  });

  it("saves a script, lists it in File ▸ Scripts to run again, and deletes it after asking", async () => {
    start();
    const win = await openConsole();
    write(win, `for (const layer of app.activeDocument.layers) layer.name = layer.name.toUpperCase();`);
    await userEvent.type(win.getByLabelText("Script name"), "Shout");
    expect(win.getByText("● unsaved")).toBeInTheDocument();
    await userEvent.click(win.getByRole("button", { name: "Save" }));
    expect(win.queryByText("● unsaved")).toBeNull();
    expect(getScripts().scripts.map((s) => s.name)).toEqual(["Shout"]);
    expect(within(win.getByRole("navigation", { name: "Scripts" })).getByRole("button", { name: "Shout" })).toHaveAttribute("aria-current", "true");
    await userEvent.click(win.getByRole("button", { name: "Close the script console" }));

    // From the menu, with the console shut: it runs, and says so.
    await fileMenu("Shout");
    await waitFor(() => expect(saved().designs[0].elements.map((e) => e.name)).toEqual(["BOX", "TAG"]));
    expect(await screen.findByText("“Shout” ran. Undo puts things back.")).toBeInTheDocument();

    // Back in the console it is the script that is open; deleting it asks first.
    const again = await openConsole();
    expect(again.getByLabelText("Script name")).toHaveValue("Shout");
    await userEvent.click(again.getByRole("button", { name: "Delete" }));
    const ask = within(again.getByRole("alertdialog"));
    expect(ask.getByText(/Delete “Shout”\? A deleted script can't be brought back\./)).toBeInTheDocument();
    expect(getScripts().scripts).toHaveLength(1);
    await userEvent.click(ask.getByRole("button", { name: "Delete script" }));
    expect(getScripts().scripts).toEqual([]);
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Scripts" }));
    expect(screen.queryByRole("menuitem", { name: "Shout" })).toBeNull();
  });

  it("opens the examples, asks before throwing unsaved text away, and has the reference to hand", async () => {
    start();
    const win = await openConsole();
    write(win, `// mine`);
    await userEvent.click(win.getByRole("button", { name: "Variant labels" }));
    expect(win.getByRole("alertdialog")).toHaveTextContent(/changes that are not saved/);
    await userEvent.click(within(win.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    expect(win.getByLabelText("Script")).toHaveValue("// mine");
    await userEvent.click(win.getByRole("button", { name: "Variant labels" }));
    await userEvent.click(within(win.getByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
    expect((win.getByLabelText("Script") as HTMLTextAreaElement).value).toContain("base.duplicate(");

    await userEvent.click(win.getByRole("tab", { name: "Reference" }));
    const reference = within(win.getByRole("tabpanel", { name: "Reference" }));
    expect(reference.getByText("doc.duplicate(name?) → Document")).toBeInTheDocument();
    await userEvent.type(win.getByLabelText("Search the reference"), "tab");
    expect(reference.getByText("app.openDocuments → Document[]")).toBeInTheDocument();
    expect(reference.queryByText("layer.remove()")).toBeNull();
  });
});

describe("an extension's command", () => {
  const KIT = `labelStudio.register({ api: 2, id: "test.kit", name: "Kit", commands: [
    { id: "stamp", name: "Stamp", options: [{ type: "text", id: "words", label: "Words", default: "Best before" }], run(app, values) { app.activeDocument.addText(values.words, { name: "Stamp" }); } },
    { id: "tidy", name: "Tidy", run(app) { app.activeDocument.layer("Tag").remove(); console.log("tidied"); } },
  ] });`;

  it("is in File ▸ Scripts and the console, asks for its options, and changes the document through the same API", async () => {
    start();
    await installExtension("kit.js", KIT);
    await fileMenu("Tidy");
    await waitFor(() => expect(saved().designs[0].elements.map((e) => e.name)).toEqual(["Box"]));

    const win = await openConsole();
    expect(output(win)).toEqual(["start: Tidy", "log: tidied", expect.stringMatching(/1 document changed/)]);
    await userEvent.click(win.getByRole("button", { name: "▶ Stamp…" }));
    const dialog = within(screen.getByRole("dialog", { name: "Stamp" }));
    await userEvent.clear(dialog.getByLabelText("Words"));
    await userEvent.type(dialog.getByLabelText("Words"), "Use by");
    await userEvent.click(dialog.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(saved().designs[0].elements.at(-1)).toMatchObject({ type: "text", name: "Stamp", text: "Use by" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(screen.getByRole("menuitem", { name: /^Undo Stamp/ })).toBeInTheDocument();
  });
});

describe("a batch's post-process", () => {
  afterEach(async () => {
    cancelBatch();
    await waitFor(() => expect(getBatchRun()?.status).not.toBe("running"));
    clearBatchRun();
    clearActivities();
  });

  it("offers the saved scripts, remembers the one chosen, and hands it to every picture with its place in the batch", async () => {
    const result = saveScript({ name: "Caption", source: `app.activeDocument.addText(app.batch.fileName)` });
    if (!result.ok) throw new Error("saved");
    const seen: unknown[] = [];
    const processor: Processor = async ({ file, script, index, total }) => {
      seen.push({ file: file.name, script, index, total });
      return { blob: new Blob(["ok"]), width: 1, height: 1 };
    };
    render(<BatchDialog onClose={vi.fn()} notify={vi.fn()} processor={processor} />);
    await userEvent.upload(screen.getByLabelText("Pictures to process"), [new File(["x"], "b.png", { type: "image/png" }), new File(["x"], "a.png", { type: "image/png" })], { applyAccept: false });
    expect(screen.getByText(/A script saved in the script console/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Then run script"), "Caption");
    expect(screen.getByText(/“Caption” runs on each picture after the action, in a sandbox/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(BATCH_SETTINGS_KEY)!).scriptId).toBe(result.script.id);
    await userEvent.click(screen.getByRole("button", { name: /^Process/ }));
    await waitFor(() => expect(seen).toHaveLength(2));
    const script = { name: "Caption", source: `app.activeDocument.addText(app.batch.fileName)` };
    expect(seen).toEqual(expect.arrayContaining([{ file: "a.png", script, index: 0, total: 2 }, { file: "b.png", script, index: 1, total: 2 }]));
  });
});
