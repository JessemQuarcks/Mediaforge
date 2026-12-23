import { describe, expect, it } from "vitest";
import { checkSize, FileRefused, kindOfBytes, sizeText, sniffFile } from "./fileKind";

/** Telling what a file really is from its first bytes, whatever its name says. */

const bytes = (...parts: (string | number[])[]) => {
  const out: number[] = [];
  for (const p of parts) out.push(...(typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p));
  return new Uint8Array(out);
};
const kind = (...parts: (string | number[])[]) => kindOfBytes(bytes(...parts));

describe("kindOfBytes", () => {
  it("knows the pictures the editor reads", () => {
    expect(kind([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 13])).toBe("png");
    expect(kind([0xff, 0xd8, 0xff, 0xe0])).toBe("jpeg");
    expect(kind("GIF89a", [1, 0])).toBe("gif");
    expect(kind("GIF87a")).toBe("gif");
    expect(kind("RIFF", [0, 0, 0, 0], "WEBPVP8 ")).toBe("webp");
    expect(kind([0, 0, 0, 0x1c], "ftypavif")).toBe("avif");
    expect(kind("BM", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe("bmp");
    expect(kind('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe("svg");
    expect(kind("  <!-- made by hand -->\n<svg width='1'/>")).toBe("svg");
  });

  it("knows the files people pick by mistake", () => {
    expect(kind([0, 0, 0, 0x18], "ftypheic")).toBe("heic");
    expect(kind("II*", [0])).toBe("tiff");
    expect(kind("MM", [0, 0x2a])).toBe("tiff");
    expect(kind("8BPS", [0, 1])).toBe("psd");
    expect(kind("%PDF-1.7\n")).toBe("pdf");
    expect(kind("PK", [3, 4, 20, 0])).toBe("zip");
    expect(kind([0x1f, 0x8b, 8, 0])).toBe("gzip");
    expect(kind("Rar!", [0x1a, 7])).toBe("rar");
    expect(kind([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])).toBe("7z");
    expect(kind("wOF2", [0, 1])).toBe("font");
    expect(kind([0, 1, 0, 0, 0, 0x10])).toBe("font");
  });

  it("tells JSON from other text — with a byte-order mark, in UTF-16, after spaces", () => {
    expect(kind('{"format":"label-project"}')).toBe("json");
    expect(kind("  \n[1, 2]")).toBe("json");
    expect(kind([0xef, 0xbb, 0xbf], '{"a":1}')).toBe("json");
    const utf16 = [0xff, 0xfe, ...[...'{"a":1}'].flatMap((c) => [c.charCodeAt(0), 0])];
    expect(kindOfBytes(new Uint8Array(utf16))).toBe("json");
    expect(kind("Just some notes\n")).toBe("text");
    expect(kind("<html><body>hi</body></html>")).toBe("text");
    // Nothing but spaces: as good as empty.
    expect(kind("   \n\t ")).toBe("empty");
  });

  it("calls bytes that are no text, and no format it knows, binary", () => {
    expect(kind([0, 1, 2, 3, 250, 251, 0, 0, 9])).toBe("binary");
    expect(kind([200, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toBe("binary");
  });

  it("calls a file of no bytes empty", () => {
    expect(kindOfBytes(new Uint8Array(0))).toBe("empty");
    expect(kindOfBytes(new Uint8Array(0), 0)).toBe("empty");
  });
});

describe("sniffFile", () => {
  it("reads only the start of a file", async () => {
    const big = new Blob([bytes("%PDF-1.4\n"), new Uint8Array(5_000_000)]);
    expect(await sniffFile(big)).toBe("pdf");
    expect(await sniffFile(new Blob([]))).toBe("empty");
  });
});

describe("checkSize", () => {
  it("refuses a file over the limit, naming its size and the limit", () => {
    expect(() => checkSize({ name: "huge.labelproj", size: 400 * 1024 * 1024 }, 300 * 1024 * 1024)).toThrow(FileRefused);
    expect(() => checkSize({ name: "huge.labelproj", size: 400 * 1024 * 1024 }, 300 * 1024 * 1024)).toThrow(/huge\.labelproj.*400 MB.*300 MB/);
    expect(() => checkSize({ name: "fine", size: 10 }, 300)).not.toThrow();
  });

  it("writes sizes in words", () => {
    expect(sizeText(12)).toBe("12 B");
    expect(sizeText(2048)).toBe("2 KB");
    expect(sizeText(5 * 1024 * 1024)).toBe("5 MB");
  });
});
