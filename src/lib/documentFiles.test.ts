import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { parseDocumentJson, readDesignsToImport, readDocumentText, readProjectToOpen } from "./documentFiles";
import { FileRefused } from "./fileKind";
import { serializeProject } from "./project/format";
import type { AppState } from "../types";

/** Opening and importing document files: checked through to the end, every refusal said in so many words. */

const design = { id: "d1", name: "Jar", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [], elements: [] };
const state = { version: 1, designs: [design], activeId: "d1", print: { startNumber: 1, count: 1, gap: 4 } } as unknown as AppState;
const project = serializeProject({ state, selections: {} });
const exported = JSON.stringify({ version: 1, designs: [design], print: state.print });

const file = (content: BlobPart | BlobPart[], name: string) => new File(Array.isArray(content) ? content : [content], name);
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof FileRefused ? e.message : `not a refusal: ${String(e)}`;
  }
  return null;
};

describe("readProjectToOpen", () => {
  it("opens a project", async () => {
    expect((await readProjectToOpen(file(project, "jar.labelproj"))).state.designs.map((d) => d.name)).toEqual(["Jar"]);
  });

  it("opens a project saved with a byte-order mark, in UTF-16, or gzip-compressed", async () => {
    expect((await readProjectToOpen(file(["\uFEFF", project], "a.labelproj"))).state.designs).toHaveLength(1);
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...project].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
    expect((await readProjectToOpen(file(utf16, "b.labelproj"))).state.designs).toHaveLength(1);
    expect((await readProjectToOpen(file(gzipSync(project), "c.labelproj.gz"))).state.designs).toHaveLength(1);
  });

  it.each([
    ["", "empty.labelproj", "Couldn't open “empty.labelproj”: it's empty. Nothing was changed."],
    ["   \n ", "blank.labelproj", "Couldn't open “blank.labelproj”: it's empty. Nothing was changed."],
    [project.slice(0, project.length / 2), "cut.labelproj", "Couldn't open “cut.labelproj”: it ends early. It was probably cut short while being saved, downloaded or copied. Nothing was changed."],
    [project.slice(0, -1) + "x}", "bad.labelproj", "Couldn't open “bad.labelproj”: it's damaged: part of it can't be read. Nothing was changed."],
    ["%PDF-1.7\n...", "doc.labelproj", "Couldn't open “doc.labelproj”: it's a PDF, not a label project. File ▸ Open project… opens the .labelproj files the editor saves. Nothing was changed."],
    ['{"name":"my-app","version":"1.0.0"}', "package.json", "Couldn't open “package.json”: it's a JSON file, not a label project. File ▸ Open project… opens the .labelproj files the editor saves. Nothing was changed."],
    [exported, "designs.json", "Couldn't open “designs.json”: it holds label designs exported from here, not a whole project. To add them to what's open, use File ▸ Import… Nothing was changed."],
    [project.replace('"formatVersion":1', '"formatVersion":9'), "new.labelproj", "Couldn't open “new.labelproj”: it was saved by a newer version of the editor. Update the editor to open it. Nothing was changed."],
  ])("refuses %#: %s", async (content, name, message) => {
    expect(await refusal(readProjectToOpen(file(content, name)))).toBe(message);
  });

  it("says what a picture or an archive is, and what to do instead", async () => {
    const pngHead = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    expect(await refusal(readProjectToOpen(file(pngHead, "photo.png")))).toBe(
      "Couldn't open “photo.png”: it's a PNG picture, not a label project. To put a picture on a label, use File ▸ Place Embedded…; to start a design from it, File ▸ Import… Nothing was changed."
    );
    expect(await refusal(readProjectToOpen(file(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2]), "jar.zip")))).toBe(
      "Couldn't open “jar.zip”: it's a ZIP archive. If there's a project in it, unpack it first and open the .labelproj file inside. Nothing was changed."
    );
    expect(await refusal(readProjectToOpen(file(new Uint8Array([0, 1, 2, 250, 251, 0, 3]), "x.labelproj")))).toBe("Couldn't open “x.labelproj”: it isn't a label project, or it's damaged. Nothing was changed.");
  });

  it("refuses a file far too big, before reading any of it", async () => {
    const big = file("{}", "huge.labelproj");
    Object.defineProperty(big, "size", { value: 400 * 1024 * 1024 });
    expect(await refusal(readProjectToOpen(big))).toBe("Couldn't open “huge.labelproj”: it's 400 MB, more than the 300 MB a file can be. Nothing was changed.");
  });
});

describe("readDesignsToImport", () => {
  it("takes exported designs, and the designs of a project", async () => {
    expect((await readDesignsToImport(file(exported, "designs.json"))).designs.map((d) => d.name)).toEqual(["Jar"]);
    expect((await readDesignsToImport(file(project, "jar.labelproj"))).designs.map((d) => d.name)).toEqual(["Jar"]);
  });

  it.each([
    ['{"name":"my-app","dependencies":{"react":"^18"}}', "package.json"],
    ["{}", "empty-object.json"],
    ["[]", "empty-array.json"],
    ['{"hello":"world","list":[1,2,3]}', "data.json"],
    ['[{"x":1},{"y":2}]', "rows.json"],
    ['{"designs":[{"title":"no"}]}', "almost.json"],
  ])("takes nothing from JSON that holds no designs: %s", async (content, name) => {
    expect(await refusal(readDesignsToImport(file(content, name)))).toBe(`Couldn't import “${name}”: it's a JSON file, but there are no label designs in it. Nothing was changed.`);
  });

  it("refuses a project saved by a newer version rather than reading it wrong", async () => {
    expect(await refusal(readDesignsToImport(file(project.replace('"formatVersion":1', '"formatVersion":9'), "new.labelproj")))).toMatch(/newer version of the editor/);
  });

  it("refuses a file cut short", async () => {
    expect(await refusal(readDesignsToImport(file(exported.slice(0, 40), "designs.json")))).toMatch(/^Couldn't import “designs\.json”: it ends early/);
  });
});

describe("readDocumentText and parseDocumentJson", () => {
  it("reads JSON text without its byte-order mark", async () => {
    expect(await readDocumentText(file(["\uFEFF", '{"a":1}'], "a.json"), "import")).toBe('{"a":1}');
  });

  it("tells a file that ends early from one damaged inside", () => {
    expect(() => parseDocumentJson('{"a": [1, 2', "a.json", "import")).toThrow(/ends early/);
    expect(() => parseDocumentJson('{"a": [1, 2]] }', "a.json", "import")).toThrow(/damaged: part of it/);
  });

  it("refuses nesting no editor writes, without overflowing", async () => {
    const deep = "[".repeat(200_000) + "]".repeat(200_000);
    expect(await refusal(readProjectToOpen(file(deep, "deep.labelproj")))).toMatch(/^Couldn't open “deep\.labelproj”: it's a JSON file, not a label project\./);
  });
});
