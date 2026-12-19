import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionDef } from "../actions/model";
import { DEFAULT_TYPOGRAPHY } from "../defaults";
import { LIMITS } from "../extensions/host";
import { getExtensions, installExtension, offeredCommands, resetExtensions } from "../extensions/manager";
import { setSpawner } from "../extensions/sandbox";
import { inlineSpawner, killSandboxes, liveSandboxes, threadSpawner } from "../../test/extensionSandbox";
import type { LabelDesign, LabelElement, PrintSettings, ShapeElement, TextElement } from "../../types";
import type { ScriptHost } from "./engine";
import { runCommand, runScript, runScriptOnDesign } from "./engine";
import { EXAMPLE_SCRIPTS } from "./examples";
import { documentApi } from "./guestApi";
import { API_REFERENCE, REFERENCE_OWNERS } from "./reference";
import type { Outcome } from "./session";
import { ScriptError, closeSession, openSession } from "./session";
import { deleteScript, freeScriptName, getScripts, loadScripts, resetScriptsForTests, saveScript } from "./store";

const NONE = { style: "none" as const, width: 0, color: "#000000", radius: 0 };
const box = (id: string, name = id, extra: Partial<ShapeElement> = {}): ShapeElement => ({ id, name, type: "shape", x: 10, y: 10, width: 30, height: 20, rotation: 0, visible: true, fill: "#336699", border: NONE, ...extra });
const word = (id: string, name: string, text: string): TextElement => ({ id, name, type: "text", x: 5, y: 5, width: 60, height: 12, rotation: 0, visible: true, text, typography: { ...DEFAULT_TYPOGRAPHY } });
const design = (id: string, name: string, elements: LabelElement[], extra: Partial<LabelDesign> = {}): LabelDesign => ({ id, name, width: 100, height: 50, unit: "mm", background: "#ffffff", border: NONE, fonts: [], elements, ...extra });

/** An editor to run scripts against: its documents, and every change a script made to them. */
const editor = (designs: LabelDesign[], selection: string[] = []) => {
  const state = { designs: designs as readonly LabelDesign[], activeId: designs[0].id as string | null, print: { startNumber: 1, count: 10, gap: 4 } as PrintSettings, selection: selection as readonly string[], open: [designs[0].id] as readonly string[] };
  const applied: { outcome: Outcome; label: string }[] = [];
  const host: ScriptHost = {
    read: () => ({ ...state }),
    apply: (outcome, label) => {
      applied.push({ outcome, label });
      Object.assign(state, { designs: outcome.designs, activeId: outcome.activeId, print: outcome.print, selection: outcome.selection, open: outcome.open });
      return true;
    },
  };
  return { state, applied, host };
};

const jar = () => design("d1", "Jar", [box("band", "Band", { groupId: "g" }), word("title", "Title", "LIME"), box("other", "Shape 3", { x: 60 })], { groups: [{ id: "g", name: "Art", visible: true, collapsed: false }] });

const limits = { ...LIMITS };
beforeEach(() => setSpawner(inlineSpawner));
afterEach(() => {
  resetExtensions();
  killSandboxes();
  setSpawner(null);
  Object.assign(LIMITS, limits);
});

describe("a script", () => {
  it("makes variant labels from the open one, as one change", async () => {
    const { state, applied, host } = editor([jar(), design("d2", "Lid", [box("ring")])]);
    const [first, lid] = state.designs;
    const log: string[] = [];
    const report = await runScript(
      `const base = app.activeDocument;
       for (const [i, flavour] of ["Lemon", "Orange", "Mint"].entries()) {
         const doc = base.duplicate(base.name + " – " + flavour);
         doc.layer("Title").text = flavour.toUpperCase();
         for (const band of doc.find({ type: "shape", name: /^band/i })) band.fill = i % 2 ? "#111111" : "#f4d03f";
       }
       console.log("made", app.documents.length - 2);
       return [app.documents.map((d) => d.name), app.openDocuments.map((d) => d.name)];`,
      host,
      { name: "Variants", onLog: (level, text) => log.push(`${level}: ${text}`) }
    );
    expect(report).toMatchObject({ changed: true, summary: { added: 3, removed: 0, changed: 0 } });
    // The project's documents in order — and the tabs: the copies open beside the one they came from; "Lid" has none.
    expect(JSON.parse(report.returned!)).toEqual([
      ["Jar", "Jar – Mint", "Jar – Orange", "Jar – Lemon", "Lid"],
      ["Jar", "Jar – Mint", "Jar – Orange", "Jar – Lemon"],
    ]);
    expect(applied[0].outcome.open).toEqual(applied[0].outcome.designs.slice(0, 4).map((d) => d.id));
    expect(log).toEqual(["log: made 3"]);
    // One step, named for the script.
    expect(applied.map((a) => a.label)).toEqual(["Script: Variants"]);
    const out = applied[0].outcome.designs;
    // What the script never touched is the editor's own, not a copy of it.
    expect(out[0]).toBe(first);
    expect(out[4]).toBe(lid);
    const lemon = out[3];
    expect((lemon.elements[1] as TextElement).text).toBe("LEMON");
    expect((lemon.elements[0] as ShapeElement).fill).toBe("#f4d03f");
    expect((out[2].elements[0] as ShapeElement).fill).toBe("#111111");
    // A copy has ids of its own, and its groups came with it.
    expect(lemon.id).not.toBe("d1");
    expect(lemon.elements.map((e) => e.id)).not.toContain("band");
    expect(lemon.groups).toEqual(first.groups);
    expect(lemon.updatedAt).toBeGreaterThan(0);
    expect(liveSandboxes()).toBe(0);
  });

  it("renames layers from a pattern in the open documents, and leaves the rest of the project alone", async () => {
    const { applied, host, state } = editor([jar(), design("d2", "Lid", [box("ring", "Shape 9")])]);
    const lid = state.designs[1];
    const report = await runScript(EXAMPLE_SCRIPTS.find((e) => e.id === "example.rename")!.source, host);
    expect(report.summary).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(applied[0].outcome.designs[0].elements.map((e) => e.name)).toEqual(["Band", "Title", "shape 01"]);
    expect(applied[0].outcome.designs[1]).toBe(lid);
    expect(applied[0].label).toBe("Script");
  });

  it("changes nothing when it fails, and says where", async () => {
    const { applied, host } = editor([jar()]);
    await expect(runScript(`app.activeDocument.name = "Changed";\nconst t = app.activeDocument.layer("Nope");\nt.text = "x";`, host)).rejects.toThrow(/^TypeError: .*null.* \(line 3\)$/);
    await expect(runScript(`app.activeDocument.delete();`, host)).rejects.toThrow(/a project keeps at least one document \(line 1\)/);
    await expect(runScript(`app.activeDocument.closeTab();`, host)).rejects.toThrow(/keeps its tab/);
    await expect(runScript(`for (;;) {`, host)).rejects.toThrow(/^SyntaxError: /);
    await expect(runScript(`throw new Error("no good")`, host)).rejects.toBeInstanceOf(ScriptError);
    expect(applied).toEqual([]);
    expect(liveSandboxes()).toBe(0);
  });

  it("does nothing, and makes no undo step, when it changes nothing", async () => {
    const { applied, host } = editor([jar()]);
    const report = await runScript(`return app.activeDocument.layers.length;`, host);
    expect(report).toMatchObject({ changed: false, returned: "3", summary: { added: 0, removed: 0, changed: 0 } });
    expect(applied).toEqual([]);
  });

  it("selects, switches document and sets the print run", async () => {
    const { applied, host } = editor([jar(), design("d2", "Lid", [box("ring")])], ["band"]);
    const report = await runScript(
      `const was = app.selection.map((l) => l.name);
       const lid = app.document("lid");
       app.activeDocument = lid;
       app.selection = lid.layers;
       app.print.startNumber = 500; app.print.count = 25;
       return was;`,
      host
    );
    expect(JSON.parse(report.returned!)).toEqual(["Band"]);
    // Activating a document opens its tab.
    expect(applied[0].outcome).toMatchObject({ activeId: "d2", open: ["d1", "d2"], selection: ["ring"], print: { startNumber: 500, count: 25, gap: 4 }, summary: { added: 0, removed: 0, changed: 0 } });
    // Tabs open and close without the documents going anywhere; deleting one is another matter.
    const report2 = await runScript(`const [jar, lid] = app.documents; jar.closeTab(); const was = [jar.isOpen, lid.isOpen]; jar.openTab(); jar.delete(); return [was, app.documents.length];`, host);
    expect(JSON.parse(report2.returned!)).toEqual([[false, true], 1]);
    expect(applied[1].outcome).toMatchObject({ activeId: "d2", open: ["d2"], summary: { added: 0, removed: 1, changed: 0 } });
  });

  it("adds, groups, reorders and removes layers the way the editor would make them", async () => {
    const { applied, host } = editor([jar()]);
    await runScript(
      `const doc = app.activeDocument;
       const note = doc.addText("Hello there", { typography: { fontSize: 20 }, y: 2 });
       const dot = doc.addShape("ellipse", { name: "Dot", width: 8, height: 8, fill: "#ff0000" });
       const group = doc.group([note, dot], "Extras");
       doc.layer("Band").bringToFront();
       doc.layer("Shape 3").remove();
       dot.duplicate("Dot 2").set({ x: 1, border: { style: "solid", width: 1 } });
       if (group.layers.length !== 3) throw new Error("the copy should be in the group");
       if (note.document !== doc || note.group !== group) throw new Error("layers know where they are");`,
      host
    );
    const out = applied[0].outcome.designs[0];
    expect(out.elements.map((e) => e.name)).toEqual(["Title", "Hello there", "Dot", "Dot 2", "Band"]);
    const note = out.elements[1] as TextElement;
    // The editor's own defaults, with what the script set on top.
    expect(note).toMatchObject({ type: "text", text: "Hello there", y: 2, typography: { fontSize: 20, fontFamily: DEFAULT_TYPOGRAPHY.fontFamily, align: "center" } });
    expect(out.elements[2]).toMatchObject({ shape: "ellipse", width: 8, height: 8, x: 46, y: 21, fill: "#ff0000" });
    expect(out.elements[3]).toMatchObject({ x: 1, border: { style: "solid", width: 1, color: "#000000" } });
    expect(out.groups!.map((g) => g.name)).toEqual(["Art", "Extras"]);
    expect(out.elements.slice(1, 4).every((e) => e.groupId === out.groups![1].id)).toBe(true);
  });

  it("never sees pictures, and they are still there afterwards", async () => {
    const src = `data:image/png;base64,${"A".repeat(5000)}`;
    const picture: LabelElement = { id: "pic", name: "Photo", type: "image", x: 0, y: 0, width: 10, height: 10, rotation: 0, visible: true, src, fit: "fill" };
    const { applied, host } = editor([design("d1", "Jar", [picture])]);
    const report = await runScript(`const p = app.activeDocument.layer("Photo"); p.name = "Renamed"; app.activeDocument.duplicate(); return p.src.length;`, host);
    expect(Number(report.returned)).toBeLessThan(100);
    const out = applied[0].outcome.designs;
    expect(out[0].elements[0]).toMatchObject({ name: "Renamed", src });
    expect((out[1].elements[0] as typeof picture).src).toBe(src);
  });

  it("can put nothing in a document that a damaged file couldn't", async () => {
    const { applied, host } = editor([jar()]);
    await runScript(
      `const doc = app.activeDocument;
       doc.width = -5; doc.background = "url(javascript:alert(1))"; doc.smartContentOf = { designId: "x", sourceId: "y" };
       doc.layers.push("not a layer", { type: "shape", name: "Raw", fill: "expression(alert(1))", x: 1e99 });
       doc.layer("Band").id = doc.layer("Title").id;
       doc.layer("Title").typography = "big";`,
      host
    );
    const out = applied[0].outcome.designs[0];
    expect(out.width).toBeGreaterThan(0);
    expect(out.background).toBe("#ffffff");
    expect(out.smartContentOf).toBeUndefined();
    expect(out.elements).toHaveLength(4);
    expect(new Set(out.elements.map((e) => e.id)).size).toBe(4);
    const raw = out.elements[3] as ShapeElement;
    expect(raw.fill).not.toContain("expression");
    expect(raw.x).toBeLessThanOrEqual(2000);
    expect((out.elements[1] as TextElement).typography.fontFamily).toBe(DEFAULT_TYPOGRAPHY.fontFamily);
    // Too much of anything fails the run rather than being cut short.
    await expect(runScript(`const d = app.activeDocument; for (let i = 0; i < 250; i++) d.elements.push({ type: "shape", name: "s" + i });`, host)).rejects.toThrow(/“Jar” would have 25\d layers: a document holds 200/);
    await expect(runScript(`for (let i = 0; i < 200; i++) app.activeDocument.duplicate();`, host)).rejects.toThrow(/A project holds 100 documents/);
    expect(applied).toHaveLength(1);
  });

  it("is refused if the documents were edited while it ran", async () => {
    const { applied, host, state } = editor([jar()]);
    const run = runScript(`await new Promise((r) => setTimeout(r, 30)); app.activeDocument.name = "Late";`, host);
    state.designs = [{ ...state.designs[0], name: "Edited by hand" }];
    await expect(run).rejects.toThrow(/edited while the script ran/);
    expect(applied).toEqual([]);
  });

  it("plays the editor's actions on a document", async () => {
    const hide: ActionDef = { id: "a1", name: "Hide title", created: 1, steps: [{ id: "s1", label: "Hide", enabled: true, ops: [{ op: "editLayers", target: { kind: "named", names: ["Title"] }, layerType: "text", patch: { set: { visible: false }, merge: {}, remove: [] } }] }] };
    const { applied, host } = editor([jar()]);
    const withActions: ScriptHost = { ...host, actions: () => [hide] };
    const report = await runScript(`const doc = app.activeDocument; await doc.play("hide title"); return [app.actions, doc.layer("Title").visible];`, withActions);
    expect(JSON.parse(report.returned!)).toEqual([["Hide title"], false]);
    expect(applied[0].outcome.designs[0].elements[1].visible).toBe(false);
    await expect(runScript(`await app.activeDocument.play("Nope")`, withActions)).rejects.toThrow(/There is no action called “Nope”/);
  });

  it("runs on one document for a batch, with the picture's place in it", async () => {
    const d = design("p", "IMG_0042", [box("pic", "IMG_0042")]);
    const out = await runScriptOnDesign(d, ["pic"], EXAMPLE_SCRIPTS.find((e) => e.id === "example.batch")!.source, { batch: { index: 1, count: 12, fileName: "IMG_0042.jpg" } });
    expect(out.design.id).toBe("p");
    expect(out.design.elements.map((e) => e.name)).toEqual(["IMG_0042", "Caption", "Frame"]);
    expect((out.design.elements[1] as TextElement).text).toBe("IMG_0042.jpg · 2/12");
    // A script that does nothing hands the same document back.
    expect((await runScriptOnDesign(d, [], `app.batch;`)).design).toBe(d);
  });
});

describe("a script that misbehaves (in a thread of its own)", () => {
  beforeEach(() => setSpawner(threadSpawner));

  it("is ended mid-loop when its time is up, and nothing it did is kept", async () => {
    const { applied, host } = editor([jar()]);
    const started = Date.now();
    await expect(runScript(`app.activeDocument.name = "Half done"; for (;;) {}`, host, { timeout: 300 })).rejects.toThrow(/did not finish within 1 seconds and was stopped/);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(applied).toEqual([]);
    expect(liveSandboxes()).toBe(0);
    // The next run has a sandbox of its own.
    await runScript(`app.activeDocument.name = "Fine";`, host);
    expect(applied[0].outcome.designs[0].name).toBe("Fine");
  });

  it("stops at once when told to", async () => {
    const { applied, host } = editor([jar()]);
    const stop = new AbortController();
    const run = runScript(`for (;;) {}`, host, { signal: stop.signal });
    setTimeout(() => stop.abort(), 100);
    const started = Date.now();
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(Date.now() - started).toBeLessThan(1500);
    expect(applied).toEqual([]);
    // A sandbox that was still starting when it was stopped is ended the moment it is up.
    await vi.waitFor(() => expect(liveSandboxes()).toBe(0));
  });

  it("has nothing to reach outside with, and can't flood the console", async () => {
    const { host } = editor([jar()]);
    const log: string[] = [];
    const report = await runScript(
      `for (let i = 0; i < 5000; i++) console.log("line " + i);
       return [typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof indexedDB, typeof importScripts, typeof Worker, typeof postMessage];`,
      host,
      { onLog: (_level, text) => log.push(text) }
    );
    expect(JSON.parse(report.returned!)).toEqual(Array(7).fill("undefined"));
    expect(log).toHaveLength(501);
    expect(log[500]).toMatch(/more output than the console keeps/);
  });
});

describe("an extension's command", () => {
  const KIT = `
    labelStudio.register({
      api: 2, id: "test.kit", name: "Kit", version: "1",
      commands: [
        { id: "stamp", name: "Stamp the date", description: "Adds a line of text.",
          options: [{ type: "text", id: "words", label: "Words", default: "Best before" }],
          run(app, values) {
            if (labelStudio.app !== app) throw new Error("one app");
            console.log("stamping", values.words);
            app.activeDocument.addText(values.words + " 2027", { name: "Stamp" });
            return app.activeDocument.layers.length;
          } },
        { id: "bad", name: "Bad", run(app) { app.activeDocument.name = "Half"; throw new Error("gave up"); } },
      ],
    });`;

  it("is offered once its extension is up, and works on the documents through the same app", async () => {
    await installExtension("kit.js", KIT);
    const [stamp, bad] = offeredCommands();
    expect(stamp).toMatchObject({ extension: "test.kit", extensionName: "Kit", id: "stamp", name: "Stamp the date", options: [{ type: "text", id: "words" }] });
    expect(getExtensions()[0].manifest.api).toBe(2);
    const { applied, host } = editor([jar()]);
    const log: string[] = [];
    const report = await runCommand(stamp, { words: "Use by" }, host, { onLog: (_l, text) => log.push(text) });
    expect(report).toMatchObject({ changed: true, returned: "4", summary: { changed: 1 } });
    expect(log).toEqual(["stamping Use by"]);
    expect(applied[0].label).toBe("Stamp the date");
    expect((applied[0].outcome.designs[0].elements[3] as TextElement).text).toBe("Use by 2027");
    // One that fails changes nothing, and is named.
    await expect(runCommand(bad, {}, host)).rejects.toThrow(/^Kit: gave up$/);
    expect(applied).toHaveLength(1);
  });

  it("needs API version 2: an extension written for version 1 has no commands", async () => {
    await expect(installExtension("old.js", KIT.replace("api: 2", "api: 1"))).rejects.toThrow(/registers neither a filter nor a tool/);
    await expect(installExtension("empty.js", `labelStudio.register({ api: 2, id: "empty" })`)).rejects.toThrow(/registers no filter, tool or command/);
    // And the document is not there outside a run.
    await expect(installExtension("eager.js", `labelStudio.app.documents; ${KIT}`)).rejects.toThrow(/only there while a script or an extension's command runs/);
  });
});

describe("the reference", () => {
  const session = documentApi(openSession({ designs: [jar()], activeId: "d1", print: { startNumber: 1, count: 1, gap: 0 }, selection: [] }).snapshot, { request: async () => null });
  const doc = session.app.activeDocument as Record<string, unknown>;
  const members = (o: object) => Object.getOwnPropertyNames(o).sort();
  const actual: Record<string, string[]> = {
    app: members(session.app),
    Document: members(Object.getPrototypeOf(doc)),
    Layer: members(Object.getPrototypeOf((doc.layers as object[])[0])),
    Group: members(Object.getPrototypeOf((doc.groups as object[])[0])),
  };

  it("lists every name the API has, and none it hasn't", () => {
    for (const owner of ["app", "Document", "Layer", "Group"] as const) {
      expect(API_REFERENCE.filter((e) => e.owner === owner).map((e) => e.name).sort(), owner).toEqual(actual[owner]);
    }
    expect(new Set(API_REFERENCE.map((e) => e.owner))).toEqual(new Set(REFERENCE_OWNERS));
    for (const entry of API_REFERENCE) {
      expect(entry.signature, entry.name).toContain(entry.name);
      expect(entry.description.length, entry.name).toBeGreaterThan(10);
    }
  });

  it("is what the published types say too", () => {
    const types = readFileSync(resolve(__dirname, "../../../examples/extensions/label-studio-extension.d.ts"), "utf8");
    const block = (name: string) => new RegExp(`interface ${name}\\b[^{]*\\{([\\s\\S]*?)\\n  \\}`).exec(types)?.[1] ?? "";
    const declared = (text: string) => [...text.matchAll(/^\s*(?:readonly\s+)?(\w+)\??\s*[(:]/gm)].map((m) => m[1]);
    for (const [owner, name] of [["app", "App"], ["Document", "DocumentMethods"], ["Layer", "LayerMethods"], ["Group", "GroupMethods"]] as const) {
      expect([...new Set(declared(block(name)))].sort(), name).toEqual(actual[owner]);
    }
  });
});

describe("a snapshot's answer", () => {
  it("is read back as the editor's own documents where nothing changed", () => {
    const d = jar();
    const session = openSession({ designs: [d, { ...design("tab", "Contents", []), smartContentOf: { designId: "d1", sourceId: "s" } }], activeId: "d1", print: { startNumber: 1, count: 1, gap: 0 }, selection: [] });
    // A smart object's open contents are not a document to a script.
    expect((session.snapshot.designs as unknown[]).length).toBe(1);
    const out = closeSession(session, { designs: session.snapshot.designs, activeId: "d1", selection: ["band", "gone", 7], print: { startNumber: "x" } });
    expect(out.designs[0]).toBe(d);
    expect(out).toMatchObject({ selection: ["band"], print: { startNumber: 1 }, summary: { added: 0, removed: 0, changed: 0 } });
    expect(() => closeSession(session, { designs: [] })).toThrow(/at least one/);
    expect(() => closeSession(session, { designs: [7] })).toThrow(ScriptError);
    expect(() => closeSession(session, null)).toThrow(ScriptError);
    // Two documents under one id are two documents.
    const twice = closeSession(session, { designs: [session.snapshot.designs, session.snapshot.designs].flat() });
    expect(twice.designs[0]).toBe(d);
    expect(twice.designs[1].id).not.toBe("d1");
    expect(twice.summary).toEqual({ added: 1, removed: 0, changed: 0 });
  });
});

describe("saved scripts", () => {
  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    resetScriptsForTests();
    await loadScripts();
  });
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it("are saved, renamed, saved over and deleted — and still there after a reload", async () => {
    const a = saveScript({ name: "Variants", source: "1" });
    const b = saveScript({ name: "variants", source: "2" });
    if (!a.ok || !b.ok) throw new Error("saved");
    // A new script never takes another's name.
    expect(b.script.name).toBe("variants 2");
    expect(freeScriptName("Variants")).toBe("Variants 3");
    expect(saveScript({ id: b.script.id, name: "Variants", source: "2" })).toEqual({ ok: false, message: "Another script is called “Variants”." });
    expect(saveScript({ id: b.script.id, name: " ", source: "2" })).toMatchObject({ ok: false });
    expect(saveScript({ id: b.script.id, name: "Rename layers", source: "3" })).toMatchObject({ ok: true, script: { name: "Rename layers", source: "3", createdAt: b.script.createdAt } });
    expect(getScripts().scripts.map((s) => s.name)).toEqual(["Rename layers", "Variants"]);
    deleteScript(a.script.id);
    await settle();
    resetScriptsForTests();
    expect(getScripts().scripts).toEqual([]);
    await loadScripts();
    expect(getScripts()).toMatchObject({ ready: true, persisted: true, scripts: [{ id: b.script.id, name: "Rename layers", source: "3" }] });
  });
});
