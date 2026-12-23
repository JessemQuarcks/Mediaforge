import { afterEach, describe, expect, it, vi } from "vitest";
import { crc32, deflateSync } from "node:zlib";
import { MAX_SVG_PARTS, notAPictureMessage, pictureCompleteness, readPicture, svgPartCount } from "./pictureFiles";
import { FileRefused } from "./fileKind";

/** A picture file checked all the way: whole, really a picture, and readable — or refused, saying why. */

/** A real PNG, w × h, one colour. */
const png = (w = 4, h = 2): Uint8Array => {
  const chunk = (type: string, data: Uint8Array) => {
    const t = new TextEncoder().encode(type);
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(t, 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(Buffer.concat([t, data])));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = new Uint8Array(h * (1 + w * 3));
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))];
  return Uint8Array.from(parts.flatMap((p) => [...p]));
};
/** A JPEG's outline: start, a start-of-scan, data (no 0xFF 0xD9 in it), end. */
const jpeg = (whole = true) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...Array(14).fill(1), 0xff, 0xda, 0, 8, 1, 2, 3, 4, 5, 6, 0x11, 0xff, 0x00, 0x22, 0xff, 0xd3, 0x33, ...(whole ? [0xff, 0xd9] : [])]);

describe("pictureCompleteness", () => {
  it("passes a whole PNG", () => {
    expect(pictureCompleteness(png(), "png")).toBe("ok");
    expect(pictureCompleteness(png(40, 30), "png")).toBe("ok");
  });

  it("says a PNG cut short anywhere ends early", () => {
    const whole = png(40, 30);
    for (const cut of [9, 20, 40, whole.length - 20, whole.length - 1]) expect(pictureCompleteness(whole.subarray(0, cut), "png")).toBe("truncated");
  });

  it("says a PNG with a chunk changed inside is damaged", () => {
    const bad = png(40, 30).slice();
    bad[45] ^= 0xff;
    expect(pictureCompleteness(bad, "png")).toBe("damaged");
  });

  it("wants a JPEG's data to reach its end marker", () => {
    expect(pictureCompleteness(jpeg(true), "jpeg")).toBe("ok");
    expect(pictureCompleteness(jpeg(false), "jpeg")).toBe("truncated");
    // Cut before the scan even starts.
    expect(pictureCompleteness(jpeg(true).subarray(0, 12), "jpeg")).toBe("truncated");
  });

  it("wants a GIF's trailer, a WebP's or BMP's stated length", () => {
    expect(pictureCompleteness(new TextEncoder().encode("GIF89a....;"), "gif")).toBe("ok");
    expect(pictureCompleteness(Uint8Array.from([..."GIF89a....;"].map((c) => c.charCodeAt(0)).concat([0, 0])), "gif")).toBe("ok");
    expect(pictureCompleteness(new TextEncoder().encode("GIF89a...."), "gif")).toBe("truncated");
    const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 20, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, ...Array(20).fill(0)]);
    expect(pictureCompleteness(webp, "webp")).toBe("ok");
    expect(pictureCompleteness(webp.subarray(0, 20), "webp")).toBe("truncated");
    const bmp = Uint8Array.from([0x42, 0x4d, 30, 0, 0, 0, ...Array(24).fill(0)]);
    expect(pictureCompleteness(bmp, "bmp")).toBe("ok");
    expect(pictureCompleteness(bmp.subarray(0, 20), "bmp")).toBe("truncated");
  });

  it("can't check other kinds, and doesn't pretend to", () => {
    expect(pictureCompleteness(new Uint8Array([1, 2, 3]), "avif")).toBe("ok");
    expect(pictureCompleteness(new Uint8Array([1, 2, 3]), "svg")).toBe("ok");
  });
});

describe("svgPartCount", () => {
  it("counts an SVG's parts, and stops counting past the limit", () => {
    expect(svgPartCount('<svg><rect/><g><circle/></g><!-- x --></svg>')).toBe(4);
    expect(svgPartCount("<svg>" + "<rect/>".repeat(MAX_SVG_PARTS + 500) + "</svg>")).toBe(MAX_SVG_PARTS + 1);
    expect(svgPartCount("a < b")).toBe(0);
  });
});

describe("readPicture", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** An Image that decodes only what was made as a real picture here, with the size it says. */
  const decodes = (ok: boolean, w = 640, h = 480) =>
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        naturalWidth = 0;
        naturalHeight = 0;
        set src(_: string) {
          setTimeout(() => {
            if (!ok) return this.onerror?.();
            this.naturalWidth = w;
            this.naturalHeight = h;
            this.onload?.();
          });
        }
      }
    );
  const refusal = async (file: File) => {
    try {
      await readPicture(file);
    } catch (e) {
      return e instanceof FileRefused ? { kind: e.kind, message: e.message } : { kind: "other", message: String(e) };
    }
    return null;
  };

  it("reads a whole picture, with its size", async () => {
    decodes(true, 40, 30);
    const p = await readPicture(new File([png(40, 30)], "logo.png", { type: "image/png" }));
    expect(p.kind).toBe("png");
    expect(p.natural).toEqual({ width: 40, height: 30 });
    expect(p.src).toMatch(/^data:image\/png;base64,/);
  });

  it("reads a picture by what it is, whatever its name says", async () => {
    decodes(true);
    const p = await readPicture(new File([png()], "photo.jpg", { type: "image/jpeg" }));
    expect(p.src).toMatch(/^data:image\/png;base64,/);
  });

  it("refuses a picture cut short — though a browser would show its top half", async () => {
    decodes(true);
    const whole = png(40, 30);
    expect(await refusal(new File([whole.subarray(0, whole.length - 30)], "logo.png", { type: "image/png" }))).toEqual({ kind: "damaged", message: "“logo.png” ends early: it was cut short, perhaps by a download or copy that didn't finish." });
  });

  it("refuses a picture the browser can't decode", async () => {
    decodes(false);
    expect(await refusal(new File(["not really a picture"], "logo.png", { type: "image/png" }))).toEqual({ kind: "damaged", message: "“logo.png” couldn't be read as a picture: it may be damaged." });
  });

  it("names what a file is when it's no picture at all", async () => {
    decodes(true);
    expect(await refusal(new File([], "empty.png", { type: "image/png" }))).toEqual({ kind: "empty", message: "“empty.png” is empty: there's no picture in it." });
    expect((await refusal(new File(["%PDF-1.7\n"], "logo.png", { type: "image/png" })))?.message).toBe("“logo.png” is a PDF, not a picture. Use a JPG, PNG, GIF, WebP, AVIF, SVG or BMP.");
    expect((await refusal(new File(["notes"], "notes.txt", { type: "text/plain" })))?.message).toBe("“notes.txt” is a text file, not a picture. Use a JPG, PNG, GIF, WebP, AVIF, SVG or BMP.");
    expect((await refusal(new File([Uint8Array.from([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypheic"), 1, 2])], "IMG_0001.HEIC")))?.message).toBe(
      "“IMG_0001.HEIC” is a HEIC photo (the kind iPhones take), which browsers can't show. Save it as a JPG or PNG and use that."
    );
  });

  it("refuses a picture too big to work with, by bytes or by pixels", async () => {
    decodes(true, 20_000, 20_000);
    expect((await refusal(new File([png()], "huge.png", { type: "image/png" })))?.kind).toBe("too-large");
    const big = new File([new Uint8Array(1)], "big.png", { type: "image/png" });
    Object.defineProperty(big, "size", { value: 150 * 1024 * 1024 });
    expect(await refusal(big)).toEqual({ kind: "too-large", message: "“big.png” is too large to open: it's 150 MB, and the most a file can be is 100 MB." });
  });

  it("refuses an SVG with too many parts to draw without freezing", async () => {
    decodes(true);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg">' + "<rect/>".repeat(MAX_SVG_PARTS + 1) + "</svg>";
    expect((await refusal(new File([svg], "map.svg", { type: "image/svg+xml" })))?.message).toMatch(/^“map\.svg” has more than 50,000 parts/);
  });

  it("words a refusal by kind", () => {
    expect(notAPictureMessage("a.psd", "psd")).toMatch(/Photoshop file, which browsers can't show/);
    expect(notAPictureMessage("a.zip", "zip")).toBe("“a.zip” is a ZIP archive, not a picture. Use a JPG, PNG, GIF, WebP, AVIF, SVG or BMP.");
  });
});
