/**
 * Where a batch's files go.
 *
 * - A folder on the computer, where the browser can write to one (the File
 *   System Access API: Chrome, Edge and the like). Each picture is on disk
 *   the moment it is done, so a batch that is stopped — or a tab that is
 *   closed — keeps everything finished so far.
 * - Otherwise a zip, built from the finished files as Blobs (which the
 *   browser may keep on disk, not in memory) and downloaded at the end. A
 *   zip can only be so big, so a very large batch comes as several.
 */
import { zipBlobParts, zipCrc, ZIP_MAX_FILES } from "../export/files";
import type { ExistsPolicy } from "./plan";
import { numberedName } from "./plan";
import { tr } from "../../i18n";

/** A file ready for the user to save: a zip of the batch (or part of it). */
export interface BatchDownload {
  name: string;
  blob: Blob;
  files: number;
}

export interface Destination {
  kind: "folder" | "zip";
  /** In words: the folder's name, or "a zip download". */
  label: string;
  /**
   * Save one file. Resolves with the name it was saved under (which differs
   * from `name` when a file of that name was already there and the policy is
   * to keep both), or null when it was skipped because one was.
   */
  write: (name: string, blob: Blob, policy: ExistsPolicy) => Promise<string | null>;
  /** After the last file: whatever is left for the user to save. */
  finish: () => Promise<BatchDownload[]>;
}

/* ---------------------------------------------------------------------
 * A folder
 * ------------------------------------------------------------------ */

/** The parts of the File System Access API used here. */
interface FileHandle {
  createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void>; abort?: () => Promise<void> }>;
}
export interface DirectoryHandle {
  name: string;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FileHandle>;
  queryPermission?: (opts: { mode: "readwrite" }) => Promise<string>;
  requestPermission?: (opts: { mode: "readwrite" }) => Promise<string>;
}

type Picker = (opts?: { mode?: "readwrite"; id?: string }) => Promise<DirectoryHandle>;
const picker = (): Picker | undefined => (globalThis as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;

/** Can this browser write straight into a folder? */
export const canPickFolder = (): boolean => typeof picker() === "function";

/** Ask for a folder to write into. Null when the user backs out. */
export const pickFolder = async (): Promise<DirectoryHandle | null> => {
  const pick = picker();
  if (!pick) return null;
  try {
    return await pick.call(globalThis, { mode: "readwrite", id: "batch-output" });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return null;
    throw error;
  }
};

const exists = async (dir: DirectoryHandle, name: string): Promise<boolean> => {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (error) {
    // Not there — or there as a folder, which is just as much in the way.
    return error instanceof Error && error.name === "TypeMismatchError";
  }
};

/**
 * Files written into `dir`. `reserved` holds every name the batch plans to
 * use (lower-cased), so a file renamed out of an old file's way never takes
 * a name another picture of this batch is about to be saved under.
 */
export const folderDestination = (dir: DirectoryHandle, reserved: ReadonlySet<string> = new Set()): Destination => {
  const taken = new Set<string>();
  return {
    kind: "folder",
    label: tr("batch.output.theFolderName", { name: dir.name }),
    write: async (name, blob, policy) => {
      let target = name;
      if (policy !== "overwrite" && (await exists(dir, target))) {
        if (policy === "skip") return null;
        for (let n = 2; ; n += 1) {
          target = numberedName(name, n);
          const key = target.toLowerCase();
          if (!taken.has(key) && !reserved.has(key) && !(await exists(dir, target))) break;
          if (n > 9999) throw new Error(tr("batch.output.couldntFindAFreeNameFor", { name }));
        }
      }
      taken.add(target.toLowerCase());
      const handle = await dir.getFileHandle(target, { create: true });
      const out = await handle.createWritable();
      try {
        await out.write(blob);
        await out.close();
      } catch (error) {
        // Nothing half written is left under the name.
        await out.abort?.().catch(() => {});
        throw error;
      }
      return target;
    },
    finish: async () => [],
  };
};

/* ---------------------------------------------------------------------
 * A zip
 * ------------------------------------------------------------------ */

const bytesOf = (blob: Blob): Promise<Uint8Array> => {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer().then((b) => new Uint8Array(b));
  // Engines without Blob.arrayBuffer still have a reader.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error(tr("batch.output.theFileCouldntBeReadBack")));
    reader.readAsArrayBuffer(blob);
  });
};

/** A zip is closed and a new one started at this size, well inside what the format (4 GB) and browsers hold. */
export const ZIP_PART_BYTES = 1_000_000_000;

export const zipDestination = (baseName: string, partBytes = ZIP_PART_BYTES): Destination => {
  const done: BatchDownload[] = [];
  let entries: { name: string; data: Blob; crc: number }[] = [];
  let bytes = 0;
  const close = () => {
    if (entries.length === 0) return;
    done.push({ name: "", blob: new Blob(zipBlobParts(entries) as BlobPart[], { type: "application/zip" }), files: entries.length });
    entries = [];
    bytes = 0;
  };
  return {
    kind: "zip",
    label: tr("batch.output.aZipDownload"),
    write: async (name, blob) => {
      if (entries.length > 0 && (bytes + blob.size > partBytes || entries.length >= ZIP_MAX_FILES)) close();
      // The checksum needs the bytes once; after that only the Blob is kept.
      const crc = zipCrc(await bytesOf(blob));
      entries.push({ name, data: blob, crc });
      bytes += blob.size;
      return name;
    },
    finish: async () => {
      close();
      return done.map((d, i) => ({ ...d, name: done.length === 1 ? `${baseName}.zip` : `${baseName}-part${i + 1}.zip` }));
    },
  };
};

let webp: boolean | undefined;
/** Whether this browser writes WebP (Safari before 17 does not; nor do tests, which have no canvas). */
export const canWriteWebp = (): boolean => {
  if (webp === undefined) {
    try {
      webp = typeof document !== "undefined" && !/jsdom/i.test(navigator.userAgent) && document.createElement("canvas").toDataURL("image/webp").startsWith("data:image/webp");
    } catch {
      webp = false;
    }
  }
  return webp;
};

/** Hand a file to the browser to save. */
export const saveDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // The download reads the URL after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
