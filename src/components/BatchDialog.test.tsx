import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BatchDialog, { BATCH_SETTINGS_KEY } from "./BatchDialog";
import { ACTIONS_KEY, createAction } from "../lib/actions/store";
import type { Processor } from "../lib/batch/process";
import { cancelBatch, clearBatchRun, getBatchRun } from "../lib/batch/store";
import { clearActivities } from "../lib/jobs/activity";

/** File ▸ Batch process…: choosing pictures, an action and the output, then watching it run. */

vi.setConfig({ testTimeout: 30_000 });

const picture = (name: string, type = "image/png") => new File(["x".repeat(2000)], name, { type, lastModified: 1 });

/** Answers with a tiny file — or fails for names containing "bad". */
const fake: Processor = async ({ file, onStage }) => {
  onStage?.("Converting");
  if (file.name.includes("bad")) throw new Error("The file couldn’t be opened as a picture.");
  return { blob: new Blob(["ok"]), width: 800, height: 600 };
};

const open = (processor: Processor = fake) => {
  const notify = vi.fn();
  const onClose = vi.fn();
  render(<BatchDialog onClose={onClose} notify={notify} processor={processor} />);
  return { notify, onClose, dialog: screen.getByRole("dialog", { name: "Batch process" }) };
};

const add = (...files: File[]) => userEvent.upload(screen.getByLabelText("Pictures to process"), files, { applyAccept: false });
const startButton = () => screen.getByRole("button", { name: /^Process/ });
const saved = () => JSON.parse(localStorage.getItem(BATCH_SETTINGS_KEY) ?? "{}");

afterEach(async () => {
  cancelBatch();
  await waitFor(() => expect(getBatchRun()?.status).not.toBe("running"));
  clearBatchRun();
  clearActivities();
  localStorage.removeItem(BATCH_SETTINGS_KEY);
  localStorage.removeItem(ACTIONS_KEY);
});

describe("choosing pictures", () => {
  it("lists the pictures chosen, in name order, and leaves out what isn't one", async () => {
    open();
    expect(startButton()).toBeDisabled();
    await add(picture("img10.png"), picture("img2.jpg", "image/jpeg"), new File(["notes"], "notes.txt", { type: "text/plain" }));
    const list = screen.getByRole("list", { name: "Chosen pictures" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringContaining("img2.jpg"), expect.stringContaining("img10.png")]);
    expect(screen.getByText(/2 pictures · 4\.0 KB/)).toBeInTheDocument();
    expect(screen.getByText(/1 file that isn’t a picture was left out/)).toBeInTheDocument();
    expect(startButton()).toHaveTextContent("Process 2 pictures");
    expect(startButton()).toBeEnabled();

    // The same picture twice is still one; one can be taken off again.
    await add(picture("img10.png"));
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Remove img2.jpg" }));
    expect(startButton()).toHaveTextContent("Process 1 picture");
  });
});

describe("output settings", () => {
  it("shows what the files will be called as the naming changes, and remembers the settings", async () => {
    open();
    await add(picture("b.png"), picture("a.png"));
    const example = () => document.querySelector("[data-name-example]")?.textContent;
    expect(example()).toBe("a.png → a.png … b.png → b.png");

    await userEvent.selectOptions(screen.getByLabelText("Format"), "JPEG");
    expect(example()).toBe("a.png → a.jpg … b.png → b.jpg");
    expect(screen.getByText(/transparent areas come out white/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("switch", { name: "Add a sequence number" }));
    expect(example()).toBe("a.png → a-001.jpg … b.png → b-002.jpg");

    await userEvent.selectOptions(screen.getByLabelText("Name"), "The same name for all");
    await userEvent.clear(screen.getByLabelText("Name for all"));
    await userEvent.type(screen.getByLabelText("Name for all"), "shot");
    await userEvent.type(screen.getByLabelText("Text before"), "web_");
    expect(example()).toBe("a.png → web_shot-001.jpg … b.png → web_shot-002.jpg");
    // One name for all can't lose its number.
    await userEvent.click(screen.getByRole("switch", { name: "Add a sequence number" }));
    expect(screen.getByRole("switch", { name: "Add a sequence number" })).toHaveAttribute("aria-checked", "true");

    await userEvent.selectOptions(screen.getByLabelText("Size"), "Fit inside a box");
    expect(screen.getByLabelText(/^Width/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Height/)).toBeInTheDocument();
    expect(screen.getByText(/fitted inside 1920 × 1080 px, never enlarged/)).toBeInTheDocument();

    expect(saved()).toMatchObject({ format: "jpeg", resize: { mode: "fit" }, naming: { base: "custom", custom: "shot", prefix: "web_", sequence: true } });
  });

  it("offers the actions, and refuses one with a step a batch can't run", async () => {
    createAction("Fill it", [{ id: "s1", label: "Fill", enabled: true, ops: [{ op: "command", command: { type: "fill", settings: {} as never } }] }]);
    open();
    await add(picture("a.png"));
    const action = screen.getByLabelText("Action");
    expect(within(action).getAllByRole("option").map((o) => o.textContent)).toEqual(
      expect.arrayContaining(["None — convert, resize and rename only", "Fill it", "Black & white look (built in)"])
    );
    await userEvent.selectOptions(action, "builtin:black-white");
    expect(screen.getByText(/Plays 1 step on each picture/)).toBeInTheDocument();
    expect(startButton()).toBeEnabled();

    await userEvent.selectOptions(action, "Fill it");
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("1 step of “Fill it” can’t run in a batch");
    expect(startButton()).toBeDisabled();
  });
});

describe("running", () => {
  it("shows each picture's outcome, carries on past a failure, and offers the zip and a log", async () => {
    const seen: string[] = [];
    const spy: Processor = (input) => {
      seen.push(`${input.file.name}:${input.format}:${input.action?.name ?? "none"}`);
      return fake(input);
    };
    open(spy);
    await add(picture("a.png"), picture("bad.png"), picture("c.jpg", "image/jpeg"));
    await userEvent.selectOptions(screen.getByLabelText("Action"), "builtin:black-white");
    await userEvent.click(startButton());

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Done: 2 of 3 saved"));
    expect(seen).toEqual(["a.png:png:Black & white look", "bad.png:png:Black & white look", "c.jpg:jpeg:Black & white look"]);
    expect(screen.getByLabelText("Batch tally")).toHaveTextContent("2 saved1 failed");
    expect(screen.getByRole("progressbar", { name: "Batch progress" })).toHaveAttribute("aria-valuenow", "100");
    const rows = within(screen.getByRole("list", { name: "Pictures" })).getAllByRole("listitem");
    expect(rows.map((r) => r.dataset.status)).toEqual(["done", "failed", "done"]);
    expect(rows[0]).toHaveTextContent("800 × 600");
    expect(rows[1]).toHaveTextContent("The file couldn’t be opened as a picture.");
    expect(screen.getByText(/Playing “Black & white look” on each picture, saving to a zip download/)).toBeInTheDocument();

    // Only what went wrong.
    await userEvent.click(screen.getByRole("button", { name: "Failed or skipped (1)" }));
    expect(within(screen.getByRole("list", { name: "Pictures" })).getAllByRole("listitem")).toHaveLength(1);

    expect(screen.getByRole("button", { name: /^Save batch-.*\.zip$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save log" })).toBeInTheDocument();

    // And back to a fresh batch.
    await userEvent.click(screen.getByRole("button", { name: "New batch" }));
    expect(startButton()).toBeDisabled();
    expect(getBatchRun()).toBeNull();
    // The folder picker is one again, though it first appeared after the results.
    expect(screen.getByLabelText("Folder of pictures to process")).toHaveAttribute("webkitdirectory");
  });

  it("keeps running with its window closed, and shows where it has got to when opened again", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: Processor = async (input) => {
      if (input.file.name === "b.png") await gate;
      return fake(input);
    };
    const first = open(slow);
    await add(picture("a.png"), picture("b.png"), picture("c.png"));
    await userEvent.click(startButton());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/Processing \d of 3/));
    await userEvent.click(screen.getByRole("button", { name: "Run in background" }));
    expect(first.onClose).toHaveBeenCalled();
    expect(getBatchRun()?.status).toBe("running");

    // The window is gone; the batch is not.
    document.body.innerHTML = "";
    release();
    await waitFor(() => expect(getBatchRun()?.status).toBe("done"));
    open();
    expect(screen.getByRole("status")).toHaveTextContent("Done: all 3 pictures saved");
  });

  it("stops when asked, keeping what was finished", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: Processor = async (input) => {
      if (input.file.name !== "a.png") await gate;
      return fake(input);
    };
    open(slow);
    await add(picture("a.png"), picture("b.png"), picture("c.png"), picture("d.png"));
    await userEvent.click(startButton());
    await waitFor(() => expect(getBatchRun()?.items[0].status).toBe("done"));
    await userEvent.click(screen.getByRole("button", { name: "Stop batch" }));
    release();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Stopped: 1 of 4 saved"));
    expect(getBatchRun()?.items.map((i) => i.status)).toEqual(["done", "cancelled", "cancelled", "cancelled"]);
  });
});
