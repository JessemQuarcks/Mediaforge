import { describe, expect, it } from "vitest";
import { dragContents, dropVerdict, someNames } from "./imageDrop";

/** What a drag of files carries, as far as a page can tell before the drop, and whether the canvas takes it. */

const files = (...types: string[]) => types.map((type) => ({ kind: "file", type }));
const verdict = (...types: string[]) => dropVerdict(dragContents(files(...types)));

describe("dragContents", () => {
  it("counts images, designs, other files and files of no stated type", () => {
    expect(dragContents(files("image/png", "IMAGE/JPEG", "image/svg+xml", "application/json", "text/plain", "application/pdf", "", "application/x-moz-file"))).toEqual({
      images: 3,
      designs: 1,
      others: 2,
      unknown: 2,
    });
  });

  it("counts only files: a drag's text and links are not files", () => {
    expect(dragContents([{ kind: "string", type: "text/plain" }, { kind: "string", type: "text/uri-list" }, { kind: "file", type: "image/png" }])).toEqual({ images: 1, designs: 0, others: 0, unknown: 0 });
    expect(dragContents(undefined)).toEqual({ images: 0, designs: 0, others: 0, unknown: 0 });
  });

  it("doesn't take an image type the editor can't read for an image", () => {
    expect(dragContents(files("image/tiff", "image/heic")).others).toBe(2);
  });
});

describe("dropVerdict", () => {
  it("takes images, saying how many", () => {
    expect(verdict("image/png")).toEqual({ kind: "images", images: 1, skipped: 0 });
    expect(verdict("image/png", "image/webp", "image/gif")).toEqual({ kind: "images", images: 3, skipped: 0 });
  });

  it("takes the images of a mixed drag, and says how many other files it will skip", () => {
    expect(verdict("image/png", "text/plain", "image/jpeg", "application/pdf")).toEqual({ kind: "images", images: 2, skipped: 2 });
  });

  it("turns away a drag with nothing but other kinds of file", () => {
    expect(verdict("text/plain")).toEqual({ kind: "reject", files: 1 });
    expect(verdict("application/pdf", "video/mp4")).toEqual({ kind: "reject", files: 2 });
  });

  it("lets through what it can't judge yet, rather than turn away what may be an image", () => {
    // No type (an extension the system doesn't know), Firefox's catch-all, no items at all.
    expect(verdict("")).toEqual({ kind: "files" });
    expect(verdict("application/x-moz-file", "application/x-moz-file")).toEqual({ kind: "files" });
    expect(verdict("text/plain", "")).toEqual({ kind: "files" });
    expect(verdict("image/png", "")).toEqual({ kind: "files" });
    expect(dropVerdict(dragContents([]))).toEqual({ kind: "files" });
  });

  it("lets designs through: dropped, they are imported", () => {
    expect(verdict("application/json")).toEqual({ kind: "files" });
  });
});

describe("someNames", () => {
  it("names the first two and counts the rest", () => {
    expect(someNames(["a.txt"])).toEqual({ names: "“a.txt”", more: 0 });
    expect(someNames(["a.txt", "b.pdf"])).toEqual({ names: "“a.txt”, “b.pdf”", more: 0 });
    expect(someNames(["a.txt", "b.pdf", "c.doc", "d.zip"])).toEqual({ names: "“a.txt”, “b.pdf”", more: 2 });
  });
});
