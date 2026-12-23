import { describe, expect, it, vi } from "vitest";
import { ClipboardUnavailable, fetchPicture, pastedName, picturesFromPaste, picturesInHtml, readClipboardPictures } from "./clipboardImages";

/** Finding the picture in what was pasted: an image file, the markup of a copied picture, or its address. */

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const png = (name = "image.png") => new File(["png"], name, { type: "image/png" });

/** A paste event's clipboard, as a browser hands it over. */
const pasted = (over: { files?: File[]; items?: { kind: string; type: string; file?: File }[]; data?: Record<string, string> } = {}) =>
  ({
    files: over.files ?? [],
    items: (over.items ?? []).map((i) => ({ kind: i.kind, type: i.type, getAsFile: () => i.file ?? null })),
    getData: (type: string) => over.data?.[type] ?? "",
  }) as unknown as DataTransfer;

describe("picturesInHtml", () => {
  it("takes the pictures of markup that is nothing but pictures", () => {
    expect(picturesInHtml(`<meta charset="utf-8"><img src="${PNG}" alt="logo">`)).toEqual([PNG]);
    expect(picturesInHtml(`<img src="https://example.com/a.png"><img src="https://example.com/b.jpg">`)).toEqual(["https://example.com/a.png", "https://example.com/b.jpg"]);
  });

  it("leaves copied text alone, even with a picture in it", () => {
    expect(picturesInHtml(`<p>Fresh <img src="${PNG}"> lime juice</p>`)).toEqual([]);
    expect(picturesInHtml("<p>Just words</p>")).toEqual([]);
    expect(picturesInHtml("")).toEqual([]);
  });

  it("takes only addresses it can fetch: no relative or script addresses", () => {
    expect(picturesInHtml(`<img src="/logo.png">`)).toEqual([]);
    expect(picturesInHtml(`<img src="javascript:alert(1)">`)).toEqual([]);
    expect(picturesInHtml(`<img>`)).toEqual([]);
  });
});

describe("picturesFromPaste", () => {
  it("takes the image files of a paste", () => {
    const f = png();
    expect(picturesFromPaste(pasted({ files: [f, new File(["x"], "notes.txt", { type: "text/plain" })] }))).toEqual({ files: [f], urls: [] });
  });

  it("finds a picture listed among the items only", () => {
    const f = png();
    expect(picturesFromPaste(pasted({ items: [{ kind: "string", type: "text/html" }, { kind: "file", type: "image/png", file: f }] }))).toEqual({ files: [f], urls: [] });
  });

  it("prefers the image file to the markup that came with it", () => {
    const f = png();
    expect(picturesFromPaste(pasted({ files: [f], data: { "text/html": `<img src="https://example.com/a.png">` } })).urls).toEqual([]);
  });

  it("falls back to the markup of a copied picture, then to a picture's address copied as text", () => {
    expect(picturesFromPaste(pasted({ data: { "text/html": `<img src="${PNG}">` } }))).toEqual({ files: [], urls: [PNG] });
    expect(picturesFromPaste(pasted({ data: { "text/uri-list": "# comment\nhttps://example.com/photo.webp" } }))).toEqual({ files: [], urls: ["https://example.com/photo.webp"] });
    expect(picturesFromPaste(pasted({ data: { "text/plain": "  https://example.com/photo.JPG  " } }))).toEqual({ files: [], urls: ["https://example.com/photo.JPG"] });
    expect(picturesFromPaste(pasted({ data: { "text/plain": PNG } }))).toEqual({ files: [], urls: [PNG] });
  });

  it("finds nothing in plain text, a link to a page, or nothing at all", () => {
    expect(picturesFromPaste(pasted({ data: { "text/plain": "Organic lime juice" } }))).toEqual({ files: [], urls: [] });
    expect(picturesFromPaste(pasted({ data: { "text/plain": "https://example.com/about" } }))).toEqual({ files: [], urls: [] });
    expect(picturesFromPaste(pasted({ data: { "text/plain": "see https://example.com/a.png here" } }))).toEqual({ files: [], urls: [] });
    expect(picturesFromPaste(null)).toEqual({ files: [], urls: [] });
  });
});

describe("readClipboardPictures", () => {
  const item = (parts: Record<string, Blob>) => ({ types: Object.keys(parts), getType: async (t: string) => parts[t] });

  it("reads the picture off the clipboard as a file", async () => {
    const out = await readClipboardPictures({ read: async () => [item({ "image/png": new Blob(["png"], { type: "image/png" }), "text/html": new Blob(["<img>"]) })] } as never);
    expect(out.urls).toEqual([]);
    expect(out.files).toHaveLength(1);
    expect(out.files[0]).toMatchObject({ name: "image.png", type: "image/png" });
  });

  it("falls back to copied markup, then to an address in the text", async () => {
    expect(await readClipboardPictures({ read: async () => [item({ "text/html": new Blob([`<img src="${PNG}">`]) })] } as never)).toEqual({ files: [], urls: [PNG] });
    expect(await readClipboardPictures({ read: async () => [item({ "text/plain": new Blob(["https://example.com/a.gif"]) })] } as never)).toEqual({ files: [], urls: ["https://example.com/a.gif"] });
    expect(await readClipboardPictures({ read: async () => [item({ "text/plain": new Blob(["words"]) })] } as never)).toEqual({ files: [], urls: [] });
  });

  it("says so when the browser can't be asked, and passes a refusal on", async () => {
    await expect(readClipboardPictures(undefined)).rejects.toBeInstanceOf(ClipboardUnavailable);
    await expect(readClipboardPictures({ read: () => Promise.reject(new DOMException("no", "NotAllowedError")) } as never)).rejects.toThrow("no");
  });
});

describe("fetchPicture", () => {
  const answer = (body: Blob, status = 200) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status, blob: async () => body })) as unknown as typeof fetch;

  it("fetches a picture, named after its address", async () => {
    const f = await fetchPicture("https://example.com/img/Logo%20Mark.png?v=2", answer(new Blob(["png"], { type: "image/png" })));
    expect(f).toMatchObject({ name: "Logo Mark.png", type: "image/png" });
  });

  it("gives a picture with no name in its address a plain one", async () => {
    expect((await fetchPicture("https://example.com/i/12345", answer(new Blob(["x"], { type: "image/jpeg" })))).name).toBe("image.jpg");
    expect((await fetchPicture(PNG)).name).toBe("image.png");
  });

  it("throws for a failed fetch, or something that isn't a picture", async () => {
    await expect(fetchPicture("https://example.com/a.png", answer(new Blob(["nope"]), 404))).rejects.toThrow();
    await expect(fetchPicture("https://example.com/a.png", answer(new Blob(["<html>"], { type: "text/html" })))).rejects.toThrow();
  });

  it("reads a data: picture without the network", async () => {
    const get = vi.fn() as unknown as typeof fetch;
    const f = await fetchPicture("data:image/png;base64,iVBORw0KGgo=", get);
    expect(f.type).toBe("image/png");
    expect(f.size).toBe(8);
    expect(get).not.toHaveBeenCalled();
    // Not base64: an SVG written out.
    const svg = await fetchPicture("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E", get);
    expect(svg).toMatchObject({ type: "image/svg+xml", name: "image.svg" });
  });

  it("turns away a data: address that isn't a picture, or can't be read", async () => {
    await expect(fetchPicture("data:text/html,<b>hi</b>")).rejects.toThrow();
    await expect(fetchPicture("data:image/png;base64,***")).rejects.toThrow();
  });
});

describe("pastedName", () => {
  it("calls a screenshot or copied picture “Pasted image”", () => {
    for (const name of ["image.png", "image.jpeg", "Image.PNG", "", "blob", "clipboard.png", "image"]) expect(pastedName(name)).toBe("Pasted image");
  });

  it("keeps a real file name", () => {
    expect(pastedName("lime-photo.jpg")).toBe("lime-photo");
    expect(pastedName("image of lime.png")).toBe("image of lime");
  });
});
