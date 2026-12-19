import { describe, expect, it } from "vitest";
import { crc32, encodePngFallback } from "../selection/pixels";
import { srgbProfile } from "../color/srgbProfile";
import { devicenTransform, pdfName, pdfParts, withJpegDpi, withJpegProfile, withPngDpi, withPngProfile, withProfile, withWebpProfile, zipParts } from "./files";

const fromDataUrl = (url: string) => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
const text = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");
const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** A PNG's chunks, in order. */
const chunks = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset);
  const out: { type: string; at: number; length: number; crcOk: boolean }[] = [];
  for (let at = 8; at < png.length; ) {
    const length = view.getUint32(at);
    out.push({
      type: text(png.subarray(at + 4, at + 8)),
      at,
      length,
      crcOk: view.getUint32(at + 8 + length) === crc32(png, at + 4, at + 8 + length),
    });
    at += 12 + length;
  }
  return out;
};

describe("withPngDpi", () => {
  const png = fromDataUrl(encodePngFallback(new Uint8ClampedArray(2 * 2 * 4).fill(200), 2, 2, 4));

  it("writes the resolution straight after the header, in pixels per metre", () => {
    const out = withPngDpi(png, 300);
    const list = chunks(out);
    expect(list.map((c) => c.type)).toEqual(["IHDR", "pHYs", "IDAT", "IEND"]);
    expect(list.every((c) => c.crcOk)).toBe(true);
    const view = new DataView(out.buffer);
    const at = list[1].at + 8;
    expect(view.getUint32(at)).toBe(11811);
    expect(view.getUint32(at + 4)).toBe(11811);
    expect(out[at + 8]).toBe(1);
    // The picture itself is untouched.
    expect(text(out.subarray(list[2].at))).toBe(text(png.subarray(33)));
  });

  it("replaces a resolution already there, and leaves anything that is not a PNG alone", () => {
    const twice = withPngDpi(withPngDpi(png, 300), 600);
    expect(chunks(twice).map((c) => c.type)).toEqual(["IHDR", "pHYs", "IDAT", "IEND"]);
    expect(new DataView(twice.buffer).getUint32(chunks(twice)[1].at + 8)).toBe(23622);
    const other = new Uint8Array([1, 2, 3]);
    expect(withPngDpi(other, 300)).toBe(other);
  });
});

describe("withJpegDpi", () => {
  const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xdb, 9, 9]);

  it("sets the density of the JFIF header to dots per inch", () => {
    const out = withJpegDpi(jfif, 300);
    expect(out).toHaveLength(jfif.length);
    expect(out[13]).toBe(1);
    expect([out[14], out[15], out[16], out[17]]).toEqual([1, 44, 1, 44]); // 300, twice
    expect(Array.from(out.subarray(18))).toEqual(Array.from(jfif.subarray(18)));
    expect(jfif[13]).toBe(0); // the original is not changed
  });

  it("adds a JFIF header where there is none", () => {
    const bare = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 9, 9]);
    const out = withJpegDpi(bare, 150);
    expect(Array.from(out.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect(text(out.subarray(6, 10))).toBe("JFIF");
    expect([out[13], out[14], out[15], out[16], out[17]]).toEqual([1, 0, 150, 0, 150]);
    expect(Array.from(out.subarray(20))).toEqual([0xff, 0xdb, 9, 9]);
    const other = new Uint8Array([1, 2, 3, 4]);
    expect(withJpegDpi(other, 150)).toBe(other);
  });
});

describe("the colour profile in a picture", () => {
  const profile = srgbProfile();
  /** A profile too big for one JPEG segment. */
  const large = Uint8Array.from({ length: 150_000 }, (_, i) => (i * 31) & 0xff);

  it("goes into a PNG straight after the header, in place of anything it said about its colours", () => {
    const png = fromDataUrl(encodePngFallback(new Uint8ClampedArray(4 * 4 * 4).fill(200), 4, 4, 4));
    const out = withPngProfile(png, profile, "sRGB IEC61966-2.1");
    const list = chunks(out);
    expect(list.map((c) => c.type).slice(0, 2)).toEqual(["IHDR", "iCCP"]);
    expect(list.every((c) => c.crcOk)).toBe(true);
    expect(list.filter((c) => c.type !== "iCCP").map((c) => c.type)).toEqual(chunks(png).map((c) => c.type));
    // The chunk: the name, a zero, the method, then a zlib stream of stored blocks holding the profile.
    const at = list[1].at + 8;
    expect(text(out.subarray(at, at + 17))).toBe("sRGB IEC61966-2.1");
    expect([...out.subarray(at + 17, at + 21)]).toEqual([0, 0, 0x78, 0x01]);
    expect(out.subarray(at + 26, at + 26 + profile.length)).toEqual(profile);
    // Again, or after the resolution: still one profile, still first.
    const twice = withPngDpi(withPngProfile(withPngProfile(out, large, "x"), profile, "sRGB IEC61966-2.1"), 300);
    expect(chunks(twice).map((c) => c.type).slice(0, 3)).toEqual(["IHDR", "pHYs", "iCCP"]);
    expect(chunks(twice).filter((c) => c.type === "iCCP")).toHaveLength(1);
    expect(chunks(twice).every((c) => c.crcOk)).toBe(true);
    expect(twice.length).toBe(withPngDpi(out, 300).length);
    const other = new Uint8Array([1, 2, 3]);
    expect(withPngProfile(other, profile, "x")).toBe(other);
  });

  it("goes into a JPEG after its JFIF header, in as many segments as it takes", () => {
    const jfif = withJpegDpi(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xd9]), 300);
    const out = withJpegProfile(jfif, profile);
    expect(out.subarray(0, 20)).toEqual(jfif.subarray(0, 20));
    expect([out[20], out[21]]).toEqual([0xff, 0xe2]);
    expect(new DataView(out.buffer).getUint16(22)).toBe(profile.length + 16);
    expect(text(out.subarray(24, 36))).toBe("ICC_PROFILE\0");
    expect([out[36], out[37]]).toEqual([1, 1]);
    expect(out.subarray(38, 38 + profile.length)).toEqual(profile);
    expect(out.subarray(38 + profile.length)).toEqual(jfif.subarray(20));

    const big = withJpegProfile(jfif, large);
    const view = new DataView(big.buffer);
    const pieces: Uint8Array[] = [];
    for (let at = 20; big[at + 1] === 0xe2; at += 2 + view.getUint16(at + 2)) {
      expect([big[at + 16], big[at + 17]]).toEqual([pieces.length + 1, 3]);
      pieces.push(big.subarray(at + 18, at + 2 + view.getUint16(at + 2)));
    }
    expect(join(pieces)).toEqual(large);
    // A profile already there is replaced, not added to.
    expect(withJpegProfile(big, profile)).toEqual(out);
    const other = new Uint8Array([1, 2, 3, 4]);
    expect(withJpegProfile(other, profile)).toBe(other);
  });

  it("goes into a WebP by making it an extended file that says it has one", () => {
    // A lossy picture, 5 × 3: the frame tag, the start code, then 14-bit width and height.
    const frame = new Uint8Array([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, 5, 0, 3, 0, 0xaa]);
    const riff = (chunksBytes: Uint8Array) => {
      const head = new Uint8Array(12);
      head.set([0x52, 0x49, 0x46, 0x46], 0);
      new DataView(head.buffer).setUint32(4, chunksBytes.length + 4, true);
      head.set([0x57, 0x45, 0x42, 0x50], 8);
      return join([head, chunksBytes]);
    };
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(8 + data.length + (data.length & 1));
      out.set(Array.from(type, (c) => c.charCodeAt(0)), 0);
      new DataView(out.buffer).setUint32(4, data.length, true);
      out.set(data, 8);
      return out;
    };
    const plain = riff(chunk("VP8 ", frame));
    const out = withWebpProfile(plain, profile);
    const view = new DataView(out.buffer);
    expect(view.getUint32(4, true)).toBe(out.length - 8);
    expect(text(out.subarray(12, 16))).toBe("VP8X");
    expect(out[20] & 0x20).toBe(0x20);
    expect([out[24], out[27]]).toEqual([4, 2]); // width − 1, height − 1
    expect(text(out.subarray(30, 34))).toBe("ICCP");
    expect(view.getUint32(34, true)).toBe(profile.length);
    expect(out.subarray(38, 38 + profile.length)).toEqual(profile);
    expect(out.subarray(38 + profile.length)).toEqual(plain.subarray(12));
    // Already extended (a picture with transparency): the flag is set and the profile replaced.
    expect(withWebpProfile(withWebpProfile(plain, large), profile)).toEqual(out);
    const other = new Uint8Array(40);
    expect(withWebpProfile(other, profile)).toBe(other);
  });

  it("is added by the file's type", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    expect(withProfile(jpeg, "image/jpeg", profile, "x")).toEqual(withJpegProfile(jpeg, profile));
    expect(withProfile(jpeg, "image/gif", profile, "x")).toBe(jpeg);
  });
});

describe("a PDF's colour", () => {
  const page = { width: 10, height: 5, widthMm: 100, heightMm: 50 };
  const profile = srgbProfile();
  const check = (pdf: Uint8Array, objects: number) => {
    const body = text(pdf);
    const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(body)![1]);
    const table = body.slice(xref).split("\n");
    expect(table[1]).toBe(`0 ${objects + 1}`);
    for (let id = 1; id <= objects; id += 1) {
      const at = Number(table[2 + id].slice(0, 10));
      expect(body.slice(at, at + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
    }
    return body;
  };

  it("is the working space's profile for RGB pages", () => {
    const body = check(join(pdfParts([{ ...page, jpeg: new Uint8Array(20).fill(0x41) }, { ...page, jpeg: new Uint8Array(9).fill(0x42) }], { profile }) as Uint8Array[]), 9);
    expect(body.match(/\/ColorSpace \[\/ICCBased 9 0 R\] \/BitsPerComponent 8 \/Filter \/DCTDecode/g)).toHaveLength(2);
    expect(body).toContain(`9 0 obj\n<< /N 3 /Alternate /DeviceRGB /Length ${profile.length} >>\nstream\n`);
    expect(body).not.toContain("/OutputIntents");
    expect(body).not.toContain("/DeviceRGB /BitsPerComponent");
  });

  it("is process colour with the press profile and the printing it is for", () => {
    const press = new Uint8Array(64).fill(0x50);
    const body = check(
      join(pdfParts([{ ...page, cmyk: new Uint8Array(30).fill(0x43) }], { profile: press, condition: { identifier: "FOGRA39", info: "Coated (test) \\ x", registered: true } }) as Uint8Array[]),
      6
    );
    expect(body).toContain("/Width 10 /Height 5 /ColorSpace [/ICCBased 6 0 R] /BitsPerComponent 8 /Filter /FlateDecode /Length 30 >>");
    expect(body).toContain("6 0 obj\n<< /N 4 /Alternate /DeviceCMYK /Length 64 >>");
    expect(body).toContain(
      "/OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier (FOGRA39) /Info (Coated \\(test\\) \\\\ x) /RegistryName (http://www.color.org) /DestOutputProfile 6 0 R >>]"
    );
  });

  it("names the printing condition even with no profile to carry", () => {
    const body = check(join(pdfParts([{ ...page, cmyk: new Uint8Array(30).fill(0x43) }], { condition: { identifier: "My press", info: "é", registered: false } }) as Uint8Array[]), 5);
    expect(body).toContain("/ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /FlateDecode");
    expect(body).toContain("/OutputConditionIdentifier (My press) /Info () >>]");
    expect(body).not.toContain("RegistryName");
  });
});

describe("pdfParts", () => {
  const jpeg = (n: number) => new Uint8Array(n).fill(0x41);
  const pdf = join(
    pdfParts([
      { jpeg: jpeg(100), width: 2480, height: 3508, widthMm: 210, heightMm: 297 },
      { jpeg: jpeg(57), width: 2480, height: 3508, widthMm: 210, heightMm: 297 },
    ]) as Uint8Array[]
  );
  const body = text(pdf);

  it("has a page per picture at the paper's size in points", () => {
    expect(body.startsWith("%PDF-1.4\n")).toBe(true);
    expect(body.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(body).toContain("/Count 2");
    expect(body.match(/\/MediaBox \[0 0 595\.276 841\.89\]/g)).toHaveLength(2);
    expect(body).toContain("q 595.276 0 0 841.89 0 0 cm /Im0 Do Q");
    expect(body).toContain("/Width 2480 /Height 3508 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length 100 >>");
    expect(body).toContain("/Length 57 >>");
  });

  it("points its cross-reference table at every object", () => {
    const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(body)![1]);
    expect(body.slice(xref, xref + 5)).toBe("xref\n");
    const table = body.slice(xref).split("\n");
    expect(table[1]).toBe("0 9");
    expect(table[2]).toBe("0000000000 65535 f ");
    for (let id = 1; id < 9; id += 1) {
      const entry = table[2 + id];
      expect(entry).toMatch(/^\d{10} 00000 n $/);
      const at = Number(entry.slice(0, 10));
      expect(body.slice(at, at + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
    }
    // Each picture's bytes sit whole between `stream` and `endstream`.
    expect(body).toContain(`stream\n${"A".repeat(100)}\nendstream`);
  });
});

describe("zipParts", () => {
  it("stores each file whole, with a directory that finds it", () => {
    const a = new TextEncoder().encode("first page");
    const b = new TextEncoder().encode("second");
    const zip = join(zipParts([{ name: "Jar-sheet-01.png", data: a }, { name: "Jär-02.png", data: b }], new Date(2026, 11, 9, 10, 30, 0)));
    const view = new DataView(zip.buffer);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    let at = view.getUint32(end + 16, true);
    expect(at + view.getUint32(end + 12, true)).toBe(end);

    const decoder = new TextDecoder();
    const found: Record<string, string> = {};
    for (let i = 0; i < 2; i += 1) {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      const crc = view.getUint32(at + 16, true);
      const size = view.getUint32(at + 24, true);
      const nameLength = view.getUint16(at + 28, true);
      const local = view.getUint32(at + 42, true);
      const name = decoder.decode(zip.subarray(at + 46, at + 46 + nameLength));
      // The local header repeats the entry, and the data follows it.
      expect(view.getUint32(local, true)).toBe(0x04034b50);
      expect(view.getUint16(local + 8, true)).toBe(0); // stored
      expect(view.getUint32(local + 14, true)).toBe(crc);
      const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = zip.subarray(dataAt, dataAt + size);
      expect(crc32(data, 0, data.length)).toBe(crc);
      found[name] = decoder.decode(data);
      at += 46 + nameLength;
    }
    expect(found).toEqual({ "Jar-sheet-01.png": "first page", "Jär-02.png": "second" });
  });
});

/** Runs a PostScript calculator function (FunctionType 4) the way a PDF reader does: what it leaves on the stack. */
const runCalculator = (code: string, inputs: number[]): number[] => {
  const tokens = code.match(/[{}]|[^\s{}]+/g)!;
  const parse = (at: number): [unknown[], number] => {
    const out: unknown[] = [];
    while (at < tokens.length) {
      const t = tokens[at++];
      if (t === "{") {
        const [inner, next] = parse(at);
        out.push(inner);
        at = next;
      } else if (t === "}") return [out, at];
      else out.push(t);
    }
    return [out, at];
  };
  const stack: unknown[] = [...inputs];
  const run = (proc: unknown[]) => {
    for (const op of proc) {
      if (Array.isArray(op)) stack.push(op);
      else if (/^-?[\d.]+$/.test(op as string)) stack.push(Number(op));
      else if (op === "index") {
        const depth = stack.pop() as number;
        stack.push(stack[stack.length - 1 - depth]);
      }
      else if (op === "mul") stack.push((stack.pop() as number) * (stack.pop() as number));
      else if (op === "add") stack.push((stack.pop() as number) + (stack.pop() as number));
      else if (op === "dup") stack.push(stack[stack.length - 1]);
      else if (op === "pop") stack.pop();
      else if (op === "gt") {
        const b = stack.pop() as number;
        stack.push((stack.pop() as number) > b);
      } else if (op === "if") {
        const body = stack.pop() as unknown[];
        if (stack.pop()) run(body);
      } else if (op === "roll") {
        const j = stack.pop() as number;
        const n = stack.pop() as number;
        const top = stack.splice(stack.length - n, n);
        const k = ((j % n) + n) % n;
        stack.push(...top.slice(n - k), ...top.slice(0, n - k));
      } else throw new Error(`unknown operator ${String(op)}`);
    }
  };
  run(parse(0)[0][0] as unknown[]);
  return stack as number[];
};

describe("spot inks in a PDF", () => {
  const page = { width: 4, height: 2, widthMm: 40, heightMm: 20 };
  const red = { name: "PANTONE 186 C", alternate: [0, 1, 0.8, 0.05] as [number, number, number, number] };
  const varnish = { name: "Varnish", alternate: [0.05, 0, 0.2, 0] as [number, number, number, number] };

  it("writes names as PDF names, every odd byte escaped", () => {
    expect(pdfName("PANTONE 186 C")).toBe("/PANTONE#20186#20C");
    expect(pdfName("Gold #2 (metallic)")).toBe("/Gold#20#232#20#28metallic#29");
    expect(pdfName("Weiß")).toBe("/Wei#C3#9F");
    expect(pdfName("  ")).toBe("/Spot");
  });

  it("shows the inks through their process stand-ins, capped at full ink", () => {
    const code = devicenTransform([red, varnish]);
    // c m y k, red, varnish → C M Y K.
    expect(runCalculator(code, [0, 0, 0, 0, 0, 0])).toEqual([0, 0, 0, 0]);
    expect(runCalculator(code, [0.1, 0.2, 0.3, 0.4, 0, 0])).toEqual([0.1, 0.2, 0.3, 0.4]);
    const half = runCalculator(code, [0.1, 0, 0, 0, 0.5, 1]);
    expect(half[0]).toBeCloseTo(0.15, 6);
    expect(half[1]).toBeCloseTo(0.5, 6);
    expect(half[2]).toBeCloseTo(0.6, 6);
    expect(half[3]).toBeCloseTo(0.025, 6);
    expect(runCalculator(code, [0, 0.9, 0, 0, 1, 0])[1]).toBe(1);
    expect(runCalculator(devicenTransform([]), [0.1, 0.2, 0.3, 0.4])).toEqual([0.1, 0.2, 0.3, 0.4]);
  });

  it("holds process and spot inks in one DeviceN picture, the inks named", () => {
    const press = new Uint8Array(64).fill(0x50);
    const pages = [
      { ...page, devicen: new Uint8Array(12).fill(0x44), inks: [red, varnish] },
      { ...page, devicen: new Uint8Array(13).fill(0x45), inks: [red, varnish] },
    ];
    const body = text(join(pdfParts(pages, { profile: press, condition: { identifier: "FOGRA39", info: "x", registered: true } }) as Uint8Array[]));
    expect(body.startsWith("%PDF-1.6\n")).toBe(true);
    // Pages 3–8, the profile 9, one tint transform for both pages: 10.
    const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(body)![1]);
    expect(body.slice(xref).split("\n")[1]).toBe("0 11");
    const space =
      "/ColorSpace [/DeviceN [/Cyan /Magenta /Yellow /Black /PANTONE#20186#20C /Varnish] [/ICCBased 9 0 R] 10 0 R " +
      "<< /Subtype /NChannel /Colorants << /PANTONE#20186#20C [/Separation /PANTONE#20186#20C [/ICCBased 9 0 R] << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0.05] /N 1 >>] " +
      "/Varnish [/Separation /Varnish [/ICCBased 9 0 R] << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0.05 0 0.2 0] /N 1 >>] >> " +
      "/Process << /ColorSpace [/ICCBased 9 0 R] /Components [/Cyan /Magenta /Yellow /Black] >> >>]";
    expect(body.split(space)).toHaveLength(3);
    expect(body).toContain("/BitsPerComponent 8 /Filter /FlateDecode /Length 12 >>");
    expect(body).toContain("10 0 obj\n<< /FunctionType 4 /Domain [0 1 0 1 0 1 0 1 0 1 0 1] /Range [0 1 0 1 0 1 0 1] /Length ");
    expect(body).toContain("9 0 obj\n<< /N 4 /Alternate /DeviceCMYK /Length 64 >>");
    expect(body).toContain("/DestOutputProfile 9 0 R");
  });

  it("gives each plate of a separated export a page of its own ink, labelled", () => {
    const cyan = { name: "Cyan", alternate: [1, 0, 0, 0] as [number, number, number, number] };
    const body = text(
      join(
        pdfParts([
          { ...page, separation: new Uint8Array(8), plate: cyan, label: "Cyan" },
          { ...page, separation: new Uint8Array(8), plate: red, label: "PANTONE 186 C" },
        ]) as Uint8Array[]
      )
    );
    expect(body.startsWith("%PDF-1.4\n")).toBe(true);
    expect(body).toContain("/ColorSpace [/Separation /Cyan /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>]");
    expect(body).toContain("/ColorSpace [/Separation /PANTONE#20186#20C /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0.05] /N 1 >>]");
    expect(body).toContain("/PageLabels << /Nums [0 << /P (Cyan) >> 1 << /P (PANTONE 186 C) >>] >>");
  });
});
