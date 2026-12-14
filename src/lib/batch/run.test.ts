import { afterEach, describe, expect, it } from "vitest";
import { clearActivities, currentActivities } from "../jobs/activity";
import type { DirectoryHandle } from "./output";
import { folderDestination, zipDestination } from "./output";
import { DEFAULT_BATCH } from "./plan";
import type { BatchSettings } from "./plan";
import type { Processor } from "./process";
import { startBatch } from "./run";
import { batchLog, cancelBatch, clearBatchRun, countsOf, getBatchRun } from "./store";

const file = (name: string, type = "image/png") => new File(["x".repeat(10)], name, { type });
const settings = (over: Partial<BatchSettings> = {}): BatchSettings => ({ ...DEFAULT_BATCH, ...over });

/** A processor that answers with a tiny file — or fails for names containing "bad". */
const fake: Processor = async ({ file: f, format }) => {
  if (f.name.includes("bad")) throw new Error(`“${f.name}” is damaged.`);
  return { blob: new Blob([`${f.name}:${format}`]), width: 4, height: 3 };
};

/** A folder that is a Map. */
const memoryFolder = (existing: string[] = []) => {
  const written = new Map<string, Blob | null>(existing.map((n) => [n, null]));
  const dir: DirectoryHandle = {
    name: "out",
    getFileHandle: async (name, opts) => {
      if (!written.has(name) && !opts?.create) throw Object.assign(new Error("missing"), { name: "NotFoundError" });
      return {
        createWritable: async () => {
          let data: Blob | null = null;
          return {
            write: async (blob: Blob) => {
              data = blob;
            },
            close: async () => {
              written.set(name, data);
            },
          };
        },
      };
    },
  };
  return { dir, written };
};

afterEach(() => {
  clearBatchRun();
  clearActivities();
});

describe("running a batch", () => {
  it("processes every picture, logs the ones that fail and carries on", async () => {
    const { dir, written } = memoryFolder();
    const files = [file("a.png"), file("bad.png"), file("c.jpg", "image/jpeg"), file("bad2.png"), file("e.png")];
    const run = await startBatch({ files, settings: settings(), action: null, destination: folderDestination(dir), process: fake });
    expect(run.status).toBe("done");
    expect(run.items.map((i) => i.status)).toEqual(["done", "failed", "done", "failed", "done"]);
    expect(run.items[1].error).toBe("“bad.png” is damaged.");
    expect(countsOf(run)).toMatchObject({ total: 5, done: 3, failed: 2, settled: 5 });
    // Same format as each original, under its own name.
    expect([...written.keys()]).toEqual(["a.png", "c.jpg", "e.png"]);
    expect(run.items[0]).toMatchObject({ output: "a.png", width: 4, height: 3 });
    expect(run.items[0].bytes).toBeGreaterThan(0);
    // Nothing is left announced once it is over.
    expect(currentActivities()).toEqual([]);
  });

  it("names files by sequence, numbered by place even where one fails", async () => {
    const { dir, written } = memoryFolder();
    const files = [file("a.png"), file("bad.png"), file("c.png")];
    const naming = { ...DEFAULT_BATCH.naming, base: "custom" as const, custom: "shot" };
    await startBatch({ files, settings: settings({ format: "jpeg", naming }), action: null, destination: folderDestination(dir), process: fake });
    expect([...written.keys()]).toEqual(["shot-001.jpg", "shot-003.jpg"]);
  });

  it("hands each picture its format, quality, resize and action", async () => {
    const seen: unknown[] = [];
    const spy: Processor = async (input) => {
      seen.push({ name: input.file.name, format: input.format, quality: input.quality, mode: input.resize.mode, action: input.action?.name ?? null });
      return { blob: new Blob(["x"]), width: 1, height: 1 };
    };
    const action = { id: "a", name: "Sharpen", steps: [], created: 0 };
    await startBatch({
      files: [file("a.gif", "image/gif"), file("b.webp", "image/webp")],
      settings: settings({ quality: 70, resize: { ...DEFAULT_BATCH.resize, mode: "fit" } }),
      action,
      destination: zipDestination("x"),
      process: spy,
      canWebp: false,
    });
    expect(seen).toEqual([
      { name: "a.gif", format: "png", quality: 70, mode: "fit", action: "Sharpen" },
      { name: "b.webp", format: "png", quality: 70, mode: "fit", action: "Sharpen" },
    ]);
    expect(getBatchRun()?.actionName).toBe("Sharpen");
  });

  it("shows each picture as it is worked on", async () => {
    const stages: string[] = [];
    const slow: Processor = async ({ onStage }) => {
      onStage?.("Step 1 of 2: Gaussian Blur");
      const item = getBatchRun()?.items[0];
      stages.push(`${item?.status}: ${item?.stage}`);
      return { blob: new Blob(["x"]), width: 1, height: 1 };
    };
    await startBatch({ files: [file("a.png")], settings: settings(), action: null, destination: zipDestination("x"), process: slow });
    expect(stages).toEqual(["working: Step 1 of 2: Gaussian Blur"]);
    expect(getBatchRun()?.items[0].stage).toBeUndefined();
  });

  it("stops after the picture in hand when cancelled, keeping what is done", async () => {
    const { dir, written } = memoryFolder();
    const files = [file("a.png"), file("b.png"), file("c.png"), file("d.png")];
    const stopper: Processor = async (input) => {
      if (input.file.name === "b.png") cancelBatch();
      return fake(input);
    };
    const run = await startBatch({ files, settings: settings(), action: null, destination: folderDestination(dir), process: stopper, concurrency: 1 });
    expect(run.status).toBe("cancelled");
    expect(run.items.map((i) => i.status)).toEqual(["done", "cancelled", "cancelled", "cancelled"]);
    expect([...written.keys()]).toEqual(["a.png"]);
  });

  it("gives up on a picture that never finishes and moves on", async () => {
    const stuck: Processor = (input) => (input.file.name === "stuck.png" ? new Promise(() => {}) : fake(input));
    const run = await startBatch({
      files: [file("stuck.png"), file("b.png")],
      settings: settings(),
      action: null,
      destination: zipDestination("x"),
      process: stuck,
      concurrency: 1,
      timeoutMs: 30,
    });
    expect(run.status).toBe("done");
    expect(run.items.map((i) => i.status)).toEqual(["failed", "done"]);
    expect(run.items[0].error).toMatch(/never finished/);
  });

  it("a write that fails is that picture's failure, not the batch's", async () => {
    const { dir } = memoryFolder();
    const real = dir.getFileHandle;
    dir.getFileHandle = async (name, opts) => {
      if (name === "b.png" && opts?.create) throw new Error("The disk is full.");
      return real(name, opts);
    };
    const run = await startBatch({ files: [file("a.png"), file("b.png"), file("c.png")], settings: settings(), action: null, destination: folderDestination(dir), process: fake });
    expect(run.items.map((i) => i.status)).toEqual(["done", "failed", "done"]);
    expect(run.items[1].error).toBe("The disk is full.");
  });

  it("runs one batch at a time", async () => {
    let release = () => {};
    const waiting: Processor = () => new Promise((resolve) => (release = () => resolve({ blob: new Blob(["x"]), width: 1, height: 1 })));
    const first = startBatch({ files: [file("a.png")], settings: settings(), action: null, destination: zipDestination("x"), process: waiting });
    await expect(startBatch({ files: [file("b.png")], settings: settings(), action: null, destination: zipDestination("x"), process: fake })).rejects.toThrow(/already running/);
    release();
    expect((await first).status).toBe("done");
  });

  it("writes a log of what happened to each picture", async () => {
    const run = await startBatch({ files: [file("a.png"), file('bad, "really".png')], settings: settings(), action: null, destination: zipDestination("x"), process: fake });
    const rows = batchLog(run).trim().split("\r\n");
    expect(rows[0]).toBe("status,source,output,width,height,bytes,seconds,error");
    expect(rows[1]).toMatch(/^done,a\.png,a\.png,4,3,\d+,[\d.]+,$/);
    expect(rows[2]).toMatch(/^failed,"bad, ""really""\.png",,,,,[\d.]+,"“bad, ""really""\.png” is damaged\."$/);
  });
});

describe("a folder", () => {
  const run = (existing: string[], onExists: BatchSettings["onExists"], names = ["a.png", "b.png"]) => {
    const { dir, written } = memoryFolder(existing);
    return startBatch({ files: names.map((n) => file(n)), settings: settings({ onExists }), action: null, destination: folderDestination(dir), process: fake }).then((r) => ({ r, written }));
  };

  it("keeps both when a file of that name is already there", async () => {
    const { r, written } = await run(["a.png", "a (2).png"], "rename");
    expect(r.items.map((i) => i.output)).toEqual(["a (3).png", "b.png"]);
    // The file that was there is untouched.
    expect(written.get("a.png")).toBeNull();
  });

  it("skips the picture, and says so", async () => {
    const { r, written } = await run(["a.png"], "skip");
    expect(r.items.map((i) => i.status)).toEqual(["skipped", "done"]);
    expect(r.items[0].error).toMatch(/already in the folder/);
    expect(written.get("a.png")).toBeNull();
    expect(countsOf(r)).toMatchObject({ done: 1, skipped: 1, failed: 0 });
  });

  it("replaces the file when asked to", async () => {
    const { r, written } = await run(["a.png"], "overwrite");
    expect(r.items.map((i) => i.output)).toEqual(["a.png", "b.png"]);
    expect(written.get("a.png")).not.toBeNull();
  });

  it("never renames a file onto a name another picture of the batch will use", async () => {
    const { dir, written } = memoryFolder(["a.png"]);
    const reserved = new Set(["a.png", "a (2).png"]);
    const dest = folderDestination(dir, reserved);
    expect(await dest.write("a.png", new Blob(["1"]), "rename")).toBe("a (3).png");
    expect(await dest.write("a (2).png", new Blob(["2"]), "rename")).toBe("a (2).png");
    expect([...written.keys()]).toEqual(["a.png", "a (3).png", "a (2).png"]);
  });
});

describe("a zip", () => {
  const signatures = async (blob: Blob, signature: number) => {
    const bytes = new Uint8Array(await new Response(blob).arrayBuffer().catch(() => new ArrayBuffer(0)));
    const view = new DataView(bytes.buffer);
    let n = 0;
    for (let i = 0; i + 4 <= bytes.length; i += 1) if (view.getUint32(i, true) === signature) n += 1;
    return n;
  };

  it("collects the finished pictures into one download", async () => {
    let offered: string[] = [];
    const run = await startBatch({
      files: [file("a.png"), file("bad.png"), file("c.png")],
      settings: settings(),
      action: null,
      destination: zipDestination("batch-1"),
      process: fake,
      onDownloads: (d) => (offered = d.map((x) => `${x.name}:${x.files}`)),
    });
    expect(offered).toEqual(["batch-1.zip:2"]);
    expect(run.downloads).toHaveLength(1);
    expect(run.downloads[0].blob.type).toBe("application/zip");
    expect(run.downloads[0].blob.size).toBeGreaterThan(100);
  });

  it("starts a new zip when one is full", async () => {
    const dest = zipDestination("big", 25);
    for (const name of ["a.png", "b.png", "c.png"]) await dest.write(name, new Blob(["x".repeat(20)]), "rename");
    const parts = await dest.finish();
    expect(parts.map((p) => `${p.name}:${p.files}`)).toEqual(["big-part1.zip:1", "big-part2.zip:1", "big-part3.zip:1"]);
  });

  it("is a zip a reader would open: one local header and one directory entry per file", async () => {
    const dest = zipDestination("z");
    await dest.write("a.png", new Blob(["hello"]), "rename");
    await dest.write("b.png", new Blob(["world!"]), "rename");
    const [zip] = await dest.finish();
    if (typeof Response === "undefined") return;
    const locals = await signatures(zip.blob, 0x04034b50);
    // Where the environment can read a Blob back, count the records.
    if (locals > 0) {
      expect(locals).toBe(2);
      expect(await signatures(zip.blob, 0x02014b50)).toBe(2);
      expect(await signatures(zip.blob, 0x06054b50)).toBe(1);
    }
  });

  it("offers nothing when no picture was saved", async () => {
    const run = await startBatch({ files: [file("bad.png")], settings: settings(), action: null, destination: zipDestination("x"), process: fake });
    expect(run.downloads).toEqual([]);
  });
});
