/**
 * Pictures from the clipboard: what a paste (Ctrl/⌘+V, or Edit ▸ Paste)
 * hands the editor to place as layers (App.tsx `pasteImages`).
 *
 * Where a picture can be on the clipboard:
 * - as an image file — a screenshot, "Copy image" in a browser, an image
 *   file copied in a file manager. The usual case.
 * - only as the web page's markup for it — copying a picture out of some
 *   pages, documents and mail: HTML holding an <img>, with no image file.
 *   The picture is then fetched from its address (a data: address is read
 *   at once; a web address works when its site allows it).
 * - as the bare address of a picture, copied as text ("Copy image address").
 *
 * Copied text that merely has a picture in it (a paragraph with an icon) is
 * not a picture: it is left alone, so nothing unexpected lands on the label.
 */
import { isImageFile } from "./imageFiles";
import { tr } from "../i18n";

/** What a paste holds: image files to place now, and addresses of pictures to fetch first. */
export interface ClipboardPictures {
  files: File[];
  urls: string[];
}

const NONE: ClipboardPictures = { files: [], urls: [] };

/** An address that is a picture: a data: image, or a web address whose path ends like a picture's. */
const PICTURE_ADDRESS = /^data:image\/[\w.+-]+[;,]/i;
const PICTURE_PATH = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const isPictureUrl = (text: string): boolean => {
  if (PICTURE_ADDRESS.test(text)) return true;
  try {
    const u = new URL(text);
    return (u.protocol === "https:" || u.protocol === "http:") && PICTURE_PATH.test(u.pathname);
  } catch {
    return false;
  }
};

/**
 * The pictures in copied HTML — but only when the HTML is nothing but
 * pictures (what copying a picture gives). With any text beside them it is
 * copied text, and none of its pictures are taken.
 */
export const picturesInHtml = (html: string): string[] => {
  if (!html || typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const imgs = [...doc.querySelectorAll("img")];
  if (!imgs.length) return [];
  for (const img of imgs) img.remove();
  if ((doc.body?.textContent ?? "").trim() !== "") return [];
  return imgs.map((img) => img.getAttribute("src")?.trim() ?? "").filter((src) => src && (PICTURE_ADDRESS.test(src) || /^https?:\/\//i.test(src)));
};

/** The picture address in copied text, when the text is one and nothing else. */
const pictureInText = (text: string): string | null => {
  const t = text.trim();
  return t && !/\s/.test(t) && isPictureUrl(t) ? t : null;
};

/** From a paste event's clipboard: the image files, or failing those, the addresses of pictures. */
export const picturesFromPaste = (data: DataTransfer | null | undefined): ClipboardPictures => {
  if (!data) return NONE;
  let files = [...(data.files ?? [])].filter(isImageFile);
  // Some browsers list a pasted picture among the items only.
  if (!files.length) {
    files = [...(data.items ?? [])]
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((f): f is File => !!f && isImageFile(f));
  }
  if (files.length) return { files, urls: [] };
  const html = picturesInHtml(data.getData("text/html"));
  if (html.length) return { files: [], urls: html };
  const fromText = pictureInText(data.getData("text/uri-list").split(/\r?\n/).find((l) => l && !l.startsWith("#")) ?? "") ?? pictureInText(data.getData("text/plain"));
  return fromText ? { files: [], urls: [fromText] } : NONE;
};

/** A blob's text (with a fallback for browsers whose blobs can't say it themselves). */
const blobText = (blob: Blob): Promise<string> =>
  typeof blob.text === "function"
    ? blob.text()
    : new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });

/** The extension a picture type is saved with. */
const EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/svg+xml": "svg", "image/bmp": "bmp" };

/** From the clipboard, read when asked (Edit ▸ Paste, or Ctrl/⌘+V in a browser that sends no paste event). */
export const readClipboardPictures = async (clipboard: Pick<Clipboard, "read"> | undefined = typeof navigator !== "undefined" ? navigator.clipboard : undefined): Promise<ClipboardPictures> => {
  if (!clipboard?.read) throw new ClipboardUnavailable();
  const items = await clipboard.read();
  const files: File[] = [];
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (!type) continue;
    const blob = await item.getType(type);
    files.push(new File([blob], `image.${EXTENSION[type] ?? "png"}`, { type }));
  }
  if (files.length) return { files, urls: [] };
  for (const item of items) {
    if (item.types.includes("text/html")) {
      const urls = picturesInHtml(await blobText(await item.getType("text/html")));
      if (urls.length) return { files: [], urls };
    }
    if (item.types.includes("text/plain")) {
      const url = pictureInText(await blobText(await item.getType("text/plain")));
      if (url) return { files: [], urls: [url] };
    }
  }
  return NONE;
};

/** This browser can't be asked for the clipboard (only a paste hands it over). */
export class ClipboardUnavailable extends Error {
  constructor() {
    super("clipboard unavailable"); // i18n-ignore (never shown)
  }
}

/** The file name a picture's address suggests: the last part of its path, or a plain "image". */
const nameFromUrl = (url: string, type: string): string => {
  if (!PICTURE_ADDRESS.test(url)) {
    try {
      const last = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
      if (last && /\.[a-z0-9]{2,5}$/i.test(last)) return last;
    } catch {
      // (Then the plain name below.)
    }
  }
  return `image.${EXTENSION[type] ?? "png"}`;
};

/** A data: address read into a blob, without the network. Null when it isn't one that can be read. */
const dataUrlBlob = (url: string): Blob | null => {
  const m = /^data:([^;,]*)((?:;[^;,]*)*?)(;base64)?,(.*)$/is.exec(url);
  if (!m) return null;
  const type = (m[1] || "text/plain").toLowerCase();
  try {
    if (m[3]) {
      const bin = atob(m[4].replace(/\s+/g, ""));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type });
    }
    return new Blob([decodeURIComponent(m[4])], { type });
  } catch {
    return null;
  }
};

/** Fetch a picture from its address, as a file to place. Throws when it can't be had, or isn't a picture. */
export const fetchPicture = async (url: string, get: typeof fetch = fetch): Promise<File> => {
  if (/^data:/i.test(url)) {
    const blob = dataUrlBlob(url);
    if (!blob || !blob.type.startsWith("image/")) throw new Error("not a picture"); // i18n-ignore (never shown)
    return new File([blob], nameFromUrl(url, blob.type), { type: blob.type });
  }
  const res = await get(url, { credentials: "omit" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`); // i18n-ignore (never shown: the caller says why in words)
  const blob = await res.blob();
  const type = blob.type.split(";")[0].trim().toLowerCase();
  if (!type.startsWith("image/")) throw new Error(`not a picture: ${type || "unknown type"}`); // i18n-ignore (never shown)
  return new File([blob], nameFromUrl(url, type), { type });
};

/**
 * The name a pasted picture's layer gets: its file's, when it came with a
 * real one (an image file copied in a file manager); "Pasted image" for the
 * placeholder name a screenshot or a copied picture is given ("image.png").
 */
export const pastedName = (fileName: string): string => {
  const base = fileName.replace(/\.[^.]+$/, "").trim();
  return !base || /^(image|blob|clipboard|untitled|unknown)$/i.test(base) ? tr("app.pastedImage") : base;
};
