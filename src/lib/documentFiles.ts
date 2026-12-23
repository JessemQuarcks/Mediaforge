/**
 * Reading a document file — a project (.labelproj) or exported designs
 * (.json) — far enough to know whether it can be opened at all, before any
 * of it reaches the editor: not too big, really a file of that sort, and
 * readable through to the end. Whatever is wrong is said in so many words,
 * naming the file and what it actually is, and nothing is changed.
 */
import { blobBytes, blobText, FileRefused, kindName, MAX_BYTES, sizeText, sniffFile, type FileKind } from "./fileKind";
import { tr } from "../i18n";
import { ImportProblem, importFromParsed, type ImportResult } from "./storage";
import { openProject, ProjectError, type OpenedProject } from "./project/format";
import { isRecord } from "./sanitize";

/** What the person was doing: opening a project (in place of what is open), or importing designs (beside it). */
export type DocumentAction = "open" | "import";

const PICTURES: ReadonlySet<FileKind> = new Set(["png", "jpeg", "gif", "webp", "avif", "bmp", "svg", "heic", "tiff"]);

/** "Couldn't open “x”: …" or "Couldn't import “x”: …". */
export const couldnt = (action: DocumentAction, name: string, why: string): string =>
  action === "open" ? tr("documentFiles.couldntOpenNameWhy", { name, why }) : tr("documentFiles.couldntImportNameWhy", { name, why });

/** Why a file of `kind` isn't a document, and what to do with it instead. */
const notADocument = (action: DocumentAction, kind: FileKind): string => {
  if (kind === "empty") return tr("documentFiles.itIsEmpty");
  if (PICTURES.has(kind)) return tr("documentFiles.itIsKindToUseAPicturePlace", { kind: kindName(kind) });
  if (kind === "zip" || kind === "rar" || kind === "7z") return tr("documentFiles.itIsKindUnpackItFirst", { kind: kindName(kind) });
  if (kind === "binary") return tr("documentFiles.itIsntALabelProjectOrIsDamaged");
  return action === "open" ? tr("documentFiles.itIsKindNotALabelProject", { kind: kindName(kind) }) : tr("documentFiles.itIsKindNotLabelDesigns", { kind: kindName(kind) });
};

/** Gunzip a file where the browser can (a project compressed to send it). Null where it can't. */
const gunzip = async (file: Blob): Promise<string | null> => {
  if (typeof DecompressionStream === "undefined" || typeof Response === "undefined") return null;
  try {
    const body = new Response(await blobBytes(file)).body;
    return body ? await new Response(body.pipeThrough(new DecompressionStream("gzip"))).text() : null;
  } catch {
    return null;
  }
};

/** A file's text, read as UTF-8 or UTF-16 — whichever its byte-order mark says — without the mark. */
const readText = async (file: Blob): Promise<string> => {
  const head = await blobBytes(file.slice(0, 2));
  const utf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
  const text = utf16 ? new TextDecoder(head[0] === 0xff ? "utf-16le" : "utf-16be").decode(await blobBytes(file)) : await blobText(file);
  return text.replace(/^\uFEFF/, "");
};

/**
 * The text of a document file, checked as far as can be without knowing
 * which sort of document it is. Throws `FileRefused`, its message ready to
 * show, when it can't be read.
 */
export const readDocumentText = async (file: File, action: DocumentAction): Promise<string> => {
  if (file.size > MAX_BYTES.project) {
    throw new FileRefused(couldnt(action, file.name, tr("documentFiles.itIsSizeMoreThanMax", { size: sizeText(file.size), max: sizeText(MAX_BYTES.project) })), "too-large");
  }
  const kind = await sniffFile(file);
  if (kind === "gzip") {
    const text = await gunzip(file);
    if (text !== null && /^\s*[[{]/.test(text.replace(/^\uFEFF/, ""))) return text.replace(/^\uFEFF/, "");
  }
  if (kind !== "json") {
    // Text that isn't JSON from its first character is no document — not even a damaged one.
    throw new FileRefused(couldnt(action, file.name, notADocument(action, kind)), kind);
  }
  return readText(file);
};

/** JSON read from a document, or a `FileRefused` that says how it is broken: cut short, or damaged inside. */
export const parseDocumentJson = (text: string, name: string, action: DocumentAction): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    // Nesting deeper than the browser can follow: a file no editor wrote.
    if (error instanceof RangeError) throw new FileRefused(couldnt(action, name, tr("documentFiles.itIsntALabelProjectOrIsDamaged")), "damaged");
    const end = text.trimEnd().slice(-1);
    const cutShort = end !== "}" && end !== "]";
    throw new FileRefused(couldnt(action, name, cutShort ? tr("documentFiles.itEndsEarly") : tr("documentFiles.itIsDamaged")), "damaged");
  }
};

/* ---------------------------------------------------------------------------
 * The two ways in: opening a project, importing designs
 * ------------------------------------------------------------------------ */

/** File ▸ Open project…: the project in a file, read and checked, or a `FileRefused` saying why not. */
export const readProjectToOpen = async (file: File): Promise<OpenedProject> => {
  const parsed = parseDocumentJson(await readDocumentText(file, "open"), file.name, "open");
  try {
    return openProject(parsed);
  } catch (error) {
    if (!(error instanceof ProjectError)) throw error;
    const why =
      error.reason === "newer"
        ? tr("documentFiles.itWasSavedByANewerVersion")
        : error.reason === "empty"
          ? tr("documentFiles.itHasNoDesignsThatCanBeOpened")
          : isRecord(parsed) && parsed.external
            ? tr("documentFiles.itIsAPartOfAnAutosave")
            : // Designs exported with File ▸ Export… are no project, but Import takes them.
              hasDesigns(parsed)
              ? tr("documentFiles.itHoldsDesignsUseImport")
              : notADocument("open", "json");
    throw new FileRefused(couldnt("open", file.name, why), "damaged");
  }
};

/** File ▸ Import… (and a design file dropped on the canvas): the designs in a file, or a `FileRefused` saying why not. */
export const readDesignsToImport = async (file: File): Promise<ImportResult> => {
  const parsed = parseDocumentJson(await readDocumentText(file, "import"), file.name, "import");
  try {
    return importFromParsed(parsed);
  } catch (error) {
    if (!(error instanceof ImportProblem)) throw error;
    const why = error.reason === "newer" ? tr("documentFiles.itWasSavedByANewerVersion") : tr("documentFiles.itIsAJsonFileWithNoDesigns");
    throw new FileRefused(couldnt("import", file.name, why), "damaged");
  }
};

const hasDesigns = (parsed: unknown): boolean => {
  try {
    return importFromParsed(parsed).designs.length > 0;
  } catch {
    return false;
  }
};
