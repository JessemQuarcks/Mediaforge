import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vm from "node:vm";
import { ExtensionError, fitValues, reachOf, readControls, readManifest, readPicture, readRect } from "./api";
import type { Picture } from "./api";
import { guestSource } from "./guest";
import { ExtensionRunner, LIMITS } from "./host";
import {
  MAX_STRIKES,
  describeOptions,
  disableAllExtensions,
  getExtensions,
  initExtensions,
  installExtension,
  offeredFilters,
  offeredTools,
  onExtensionNotice,
  removeExtension,
  resetExtensions,
  restartExtension,
  runExtensionFilter,
  setExtensionEnabled,
} from "./manager";
import type { ExtensionFilterSettings } from "./manager";
import { setSpawner } from "./sandbox";
import { saveStored } from "./store";
import { StrokeSurface } from "./surface";
import { filterLabel } from "../filters";
import { INVERT_KIT as INVERT, filterExtension } from "../../test/extensionSamples";
import { inlineSpawner, killSandboxes, liveSandboxes, threadSpawner } from "../../test/extensionSandbox";

const picture = (width = 4, height = 3, fill = [10, 20, 30, 255]): Picture => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(fill, i);
  return { width, height, data };
};
const settings = (extension: string, filter: string, values: Record<string, number | boolean | string> = {}): ExtensionFilterSettings => ({ kind: "extension", extension, filter, name: filter, values });
const state = (id: string) => getExtensions().find((e) => e.id === id);

const limits = { ...LIMITS };
beforeEach(() => {
  setSpawner(inlineSpawner);
});
afterEach(() => {
  resetExtensions();
  killSandboxes();
  setSpawner(null);
  Object.assign(LIMITS, limits);
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ what an extension may say */

describe("reading what an extension sends", () => {
  it("accepts a manifest for an API this build provides, and cleans it", () => {
    const m = readManifest({
      api: 1,
      id: "com.example.kit",
      name: "  Kit\u0007 ",
      version: 2,
      filters: [{ id: "one", name: "One", options: [{ type: "slider", id: "amount", label: "Amount", min: 0, max: 10, default: 99 }], reach: 12.5, extra: () => 1 }],
      tools: [{ id: "brush", cursor: "pointer" }],
      evil: "<script>",
    });
    expect(m).toEqual({
      api: 1,
      id: "com.example.kit",
      name: "Kit",
      version: "0",
      author: "",
      description: "",
      filters: [{ id: "one", name: "One", description: "", dynamic: false, reach: 12.5, options: [{ type: "slider", id: "amount", label: "Amount", min: 0, max: 10, step: 0.1, default: 10 }] }],
      tools: [{ id: "brush", name: "brush", description: "", dynamic: false, options: [], cursor: "crosshair" }],
      commands: [],
    });
    // Version 2 adds commands; an extension written for version 1 has none, whatever it lists.
    const command = { id: "tidy", name: "Tidy", options: [{ type: "toggle", id: "deep" }], run: 1 };
    expect(readManifest({ api: 2, id: "x", commands: [command] }).commands).toEqual([{ id: "tidy", name: "Tidy", description: "", dynamic: false, options: [{ type: "toggle", id: "deep", label: "deep", default: false }] }]);
    expect(readManifest({ api: 1, id: "x", filters: [{ id: "f" }], commands: [command] }).commands).toEqual([]);
  });

  it("refuses another API version by name, and what isn't an extension at all", () => {
    expect(() => readManifest({ api: 3, id: "x", filters: [{ id: "f" }] })).toThrow(/written for extension API version 3; this version of the editor provides 1, 2/);
    expect(() => readManifest({ id: "x", filters: [{ id: "f" }] })).toThrow(/API version \?/);
    expect(() => readManifest(null)).toThrow(ExtensionError);
    expect(() => readManifest({ api: 1, id: "Not An Id", filters: [{ id: "f" }] })).toThrow(/id is missing or not valid/);
    expect(() => readManifest({ api: 1, id: "x" })).toThrow(/neither a filter nor a tool/);
    expect(() => readManifest({ api: 1, id: "x", filters: [{ id: "f" }, { id: "f" }] })).toThrow(/used twice/);
    expect(() => readManifest({ api: 1, id: "x", filters: "all of them" })).toThrow(/not a list/);
  });

  it("reads controls strictly: a bad one is an error, not a guess", () => {
    expect(readControls(undefined)).toEqual([]);
    expect(() => readControls({})).toThrow(/list of controls/);
    expect(() => readControls([{ type: "slider", id: "a", min: 5, max: 5 }])).toThrow(/Option 1 is not valid: check its range/);
    expect(() => readControls([{ type: "toggle", id: "a" }, { type: "toggle", id: "a" }])).toThrow(/Option 2 is not valid: check its id/);
    expect(() => readControls([{ type: "html", id: "a" }])).toThrow(/its type/);
    expect(() => readControls([{ type: "select", id: "a", choices: [] }])).toThrow(/its choices/);
    expect(readControls([{ type: "note", text: "Hello" }, { type: "color", id: "c", default: "red" }, { type: "text", id: "t", maxLength: 4, default: "abcdefgh" }])).toEqual([
      { type: "note", text: "Hello" },
      { type: "color", id: "c", label: "c", default: "#000000" },
      { type: "text", id: "t", label: "t", maxLength: 4, default: "abcd" },
    ]);
  });

  it("fits values to their controls, and keeps nothing the controls don't name", () => {
    const controls = readControls([
      { type: "slider", id: "amount", min: 0, max: 10, default: 5 },
      { type: "toggle", id: "on", default: true },
      { type: "select", id: "mode", choices: [{ value: "a", label: "A" }, "b"], default: "b" },
      { type: "color", id: "ink", default: "#123456" },
      { type: "text", id: "word", maxLength: 3 },
      { type: "note", text: "x" },
    ]);
    expect(fitValues(controls, { amount: 99, on: "yes", mode: "zzz", ink: "javascript:alert(1)", word: "abcdef", stray: 1, __proto__: { polluted: true } })).toEqual({
      amount: 10,
      on: true,
      mode: "b",
      ink: "#123456",
      word: "abc",
    });
    expect(fitValues(controls, { amount: -3, on: false, mode: "a", ink: "#ABC" })).toEqual({ amount: 0, on: false, mode: "a", ink: "#abc", word: "" });
    expect(fitValues(controls, null)).toEqual({ amount: 5, on: true, mode: "b", ink: "#123456", word: "" });
  });

  it("works out how far a filter reaches", () => {
    expect(reachOf(7, {})).toBe(7);
    expect(reachOf({ option: "radius", times: 2, plus: 1 }, { radius: 4 })).toBe(9);
    expect(reachOf({ option: "radius", times: 2, plus: 0 }, { radius: "wide" })).toBe(0);
  });

  it("takes back only a picture of the size it sent", () => {
    const ok = readPicture({ width: 2, height: 1, data: new Uint8ClampedArray(8) }, 2, 1);
    expect(ok.data).toHaveLength(8);
    expect(readPicture({ width: 2, height: 1, data: new Uint8Array(8) }, 2, 1).data).toBeInstanceOf(Uint8ClampedArray);
    expect(() => readPicture({ width: 3, height: 1, data: new Uint8ClampedArray(12) }, 2, 1)).toThrow(/2 × 1 pixels/);
    expect(() => readPicture({ width: 2, height: 1, data: new Uint8ClampedArray(4) }, 2, 1)).toThrow(ExtensionError);
    expect(() => readPicture({ width: 2, height: 1, data: [0, 0, 0, 0, 0, 0, 0, 0] }, 2, 1)).toThrow(ExtensionError);
    expect(() => readPicture("picture", 2, 1)).toThrow(ExtensionError);
  });

  it("cuts rectangles to the picture", () => {
    expect(readRect({ x: -2, y: 1.5, width: 4, height: 100 }, 10, 5)).toEqual({ x: 0, y: 1, width: 2, height: 4 });
    expect(readRect({ x: 20, y: 0, width: 4, height: 4 }, 10, 5)).toBeNull();
    expect(readRect({ x: 0, y: 0, width: NaN, height: 4 }, 10, 5)).toBeNull();
  });
});

/* ------------------------------------------------------------------ the guest */

describe("the guest", () => {
  it("stands on its own: its source runs in an empty world", () => {
    // A context with nothing of this module's in it — the way a worker starts.
    const scope: Record<string, unknown> = {};
    const context = vm.createContext({ self: scope });
    expect(() => vm.runInContext(guestSource(), context)).not.toThrow();
    expect(typeof scope.onmessage).toBe("function");
    expect(Object.keys(scope.labelStudio as object)).toEqual(["apiVersions", "app", "register"]);
    // The documents are only there while a script or a command runs.
    expect(() => (scope.labelStudio as { app: unknown }).app).toThrow(/only there while/);
  });

  it("takes the network, storage and other workers out of the scope before the extension runs", async () => {
    const context = vm.createContext({});
    vm.runInContext(
      `var seen = {}; var self = globalThis;
       for (const n of ["fetch", "XMLHttpRequest", "WebSocket", "indexedDB", "caches", "importScripts", "Worker", "BroadcastChannel", "postMessage"]) globalThis[n] = function () {};
       globalThis.navigator = { storage: {}, serviceWorker: {} };`,
      context
    );
    vm.runInContext(guestSource(), context);
    const left = vm.runInContext(`["fetch", "XMLHttpRequest", "WebSocket", "indexedDB", "caches", "importScripts", "Worker", "BroadcastChannel", "postMessage"].filter((n) => globalThis[n] !== undefined)`, context) as string[];
    expect([...left]).toEqual([]);
    expect(vm.runInContext(`Object.keys(navigator).sort().join()`, context)).toBe("hardwareConcurrency,language,userAgent");
    // And they can't be put back.
    expect(vm.runInContext(`try { fetch = function () {}; } catch (e) {} typeof fetch`, context)).toBe("undefined");
    expect(vm.runInContext(`try { Object.defineProperty(globalThis, "fetch", { value: 1 }); "redefined" } catch (e) { "refused" }`, context)).toBe("refused");
  });
});

/* ------------------------------------------------------------------ one extension, running */

describe("a running extension", () => {
  it("loads, says what it registered, and filters a copy of the picture", async () => {
    const runner = new ExtensionRunner(INVERT);
    const manifest = (await runner.start())!;
    expect(manifest.name).toBe("Invert kit");
    expect(manifest.filters.map((f) => [f.id, f.dynamic, f.reach])).toEqual([
      ["invert", false, 0],
      ["glow", true, { option: "radius", times: 2, plus: 0 }],
      ["flip", false, 0],
    ]);
    expect(manifest.tools.map((t) => t.id)).toEqual(["stamp"]);
    const progress: number[] = [];
    const data = new Uint8ClampedArray([10, 20, 30, 255]);
    const out = await runner.call<Picture>("filter.apply", { id: "invert", image: { width: 1, height: 1, data }, values: { strength: 100, alpha: false }, context: {} }, { timeout: 2000, onProgress: (f) => progress.push(f) });
    expect([...out.data]).toEqual([245, 235, 225, 255]);
    expect(progress).toEqual([1]);
    runner.stop();
  });

  it.each([
    ["a syntax error", "labelStudio.register({", /failed while loading/],
    ["an exception", "throw new Error('boom at load');", /failed while loading: boom at load/],
    ["never registering", "const nothing = 1;", /never called labelStudio.register/],
    ["registering twice", "const d = { api: 1, id: 'x', filters: [{ id: 'f', apply() {} }] }; labelStudio.register(d); labelStudio.register(d);", /called twice/],
    ["a filter with no function", "labelStudio.register({ api: 1, id: 'x', filters: [{ id: 'f' }] });", /missing its function/],
    ["another API version", "labelStudio.register({ api: 7, id: 'x', filters: [{ id: 'f', apply() {} }] });", /API version 7/],
    ["what can't be sent", "labelStudio.register({ api: 1, id: 'x', filters: [{ id: 'f', apply() {}, options: [{ type: 'slider', id: 'a', min: 0n }] }] });", /failed while loading/],
  ])("refuses to load %s, with a reason", async (_what, source, reason) => {
    const runner = new ExtensionRunner(source);
    await expect(runner.start()).rejects.toThrow(reason);
    expect(runner.running).toBe(false);
    expect(liveSandboxes()).toBe(0);
  });

  it("can't register once it has loaded", async () => {
    const runner = new ExtensionRunner(`
      labelStudio.register({ api: 1, id: "late", filters: [{ id: "f", apply(image) { labelStudio.register({ api: 1, id: "other", filters: [] }); } }] });`);
    await runner.start();
    await expect(runner.call("filter.apply", { id: "f", image: picture(1, 1), values: {}, context: {} }, { timeout: 2000 })).rejects.toThrow(/must be called while the extension loads/);
    runner.stop();
  });

  it("reports the extension's own errors as errors, and stays up", async () => {
    const runner = new ExtensionRunner(filterExtension("thrower", "if (values.fail) throw new Error('no can do'); return image;", "options: [{ type: 'toggle', id: 'fail' }],"));
    await runner.start();
    await expect(runner.call("filter.apply", { id: "f", image: picture(1, 1), values: { fail: true }, context: {} }, { timeout: 2000 })).rejects.toThrow("no can do");
    await expect(runner.call("filter.apply", { id: "f", image: picture(1, 1), values: { fail: false }, context: {} }, { timeout: 2000 })).resolves.toMatchObject({ width: 1 });
    await expect(runner.call("filter.apply", { id: "nope", image: picture(1, 1), values: {}, context: {} }, { timeout: 2000 })).rejects.toThrow(/does not provide/);
    await expect(runner.call("made.up", {}, { timeout: 2000 })).rejects.toThrow(/does not provide/);
    expect(runner.running).toBe(true);
    runner.stop();
  });

  it("says so when a filter returns something that isn't a picture", async () => {
    const runner = new ExtensionRunner(filterExtension("liar", "return 'a string';"));
    await runner.start();
    await expect(runner.call("filter.apply", { id: "f", image: picture(1, 1), values: {}, context: {} }, { timeout: 2000 })).rejects.toThrow(/did not return a picture/);
    runner.stop();
  });

  it("runs calls one at a time, in order, and drops one that was called off before it began", async () => {
    const runner = new ExtensionRunner(filterExtension("slow", "await new Promise((r) => setTimeout(r, 40)); image.data[0] = values.n; return image;", "options: [{ type: 'number', id: 'n', min: 0, max: 255 }],"));
    const stop = new AbortController();
    const call = (n: number, signal?: AbortSignal) => runner.call<Picture>("filter.apply", { id: "f", image: picture(1, 1), values: { n }, context: {} }, { timeout: 2000, signal });
    const first = call(1);
    const second = call(2, stop.signal);
    const third = call(3);
    stop.abort();
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    expect((await first).data[0]).toBe(1);
    expect((await third).data[0]).toBe(3);
    runner.stop();
  });

  it("refuses everything once it is stopped", async () => {
    const runner = new ExtensionRunner(INVERT);
    await runner.start();
    const pending = runner.call("filter.apply", { id: "invert", image: picture(), values: {}, context: {} }, { timeout: 2000 });
    runner.stop();
    await expect(pending).rejects.toThrow(/switched off/);
    await expect(runner.start()).rejects.toThrow(/switched off/);
    expect(liveSandboxes()).toBe(0);
  });
});

/* ------------------------------------------------------------------ a bad one, in a real thread */

describe("an extension that misbehaves (in a thread of its own)", () => {
  beforeEach(() => setSpawner(threadSpawner));

  it("is ended mid-loop when it runs out of time — and starts afresh for the next call", async () => {
    const failures: string[] = [];
    const runner = new ExtensionRunner(filterExtension("looper", "if (values.hang) { for (;;) {} } image.data[0] = 7; return image;", "options: [{ type: 'toggle', id: 'hang' }],"), {
      onHardFailure: (kind) => failures.push(kind),
    });
    await runner.start();
    const started = Date.now();
    await expect(runner.call("filter.apply", { id: "f", image: picture(1, 1), values: { hang: true }, context: {} }, { timeout: 300 })).rejects.toThrow(/did not finish within 1 seconds and was stopped/);
    // The editor's own thread was never held up: it got its answer about when the limit said.
    expect(Date.now() - started).toBeLessThan(2500);
    expect(failures).toEqual(["timeout"]);
    expect(runner.running).toBe(false);
    const out = await runner.call<Picture>("filter.apply", { id: "f", image: picture(1, 1), values: { hang: false }, context: {} }, { timeout: 5000 });
    expect(out.data[0]).toBe(7);
    expect(runner.running).toBe(true);
    runner.stop();
  });

  it("is ended when it loops while loading", async () => {
    LIMITS.load = 400;
    const runner = new ExtensionRunner("for (;;) {}");
    await expect(runner.start()).rejects.toThrow(/took too long to load/);
    expect(liveSandboxes()).toBe(0);
  });

  it("is ended when it floods the editor with messages", async () => {
    const failures: string[] = [];
    // Progress is throttled inside the guest, so the flood is of requests nobody asked for.
    const runner = new ExtensionRunner(
      `labelStudio.register({ api: 1, id: "flood", tools: [{ id: "t", name: "T", onStart(stroke) { for (let i = 0; i < 20000; i += 1) stroke.read(0, 0, 1, 1); return new Promise(() => {}); } }] });`,
      { onHardFailure: (kind) => failures.push(kind) }
    );
    await runner.start();
    await expect(
      runner.call("tool.start", { id: "t", stroke: 1, surface: { width: 1, height: 1, scale: 1 }, values: {}, point: { x: 0, y: 0, pressure: 1 } }, { timeout: 5000, onRequest: () => ({ x: 0, y: 0, width: 1, height: 1, data: new Uint8ClampedArray(4) }) })
    ).rejects.toThrow(/too many messages/);
    expect(failures).toEqual(["flood"]);
    expect(runner.running).toBe(false);
  });

  it("can't reach the network or storage from inside", async () => {
    const runner = new ExtensionRunner(
      filterExtension("probe", "image.data[0] = [typeof fetch, typeof indexedDB, typeof XMLHttpRequest, typeof WebSocket, typeof importScripts, typeof postMessage].every((t) => t === 'undefined') ? 1 : 0; return image;")
    );
    await runner.start();
    const out = await runner.call<Picture>("filter.apply", { id: "f", image: picture(1, 1), values: {}, context: {} }, { timeout: 5000 });
    expect(out.data[0]).toBe(1);
    runner.stop();
  });

  it("is ended a moment after a long call is called off", async () => {
    const runner = new ExtensionRunner(filterExtension("stubborn", "for (;;) {}"));
    await runner.start();
    LIMITS.abandon = 300;
    const stop = new AbortController();
    const call = runner.call("filter.apply", { id: "f", image: picture(1, 1), values: {}, context: {} }, { timeout: 60_000, signal: stop.signal });
    await new Promise((r) => setTimeout(r, 50));
    stop.abort();
    await expect(call).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(runner.running).toBe(false), { timeout: 4000 });
    expect(liveSandboxes()).toBe(0);
  });
});

/* ------------------------------------------------------------------ the manager */

describe("the extension manager", () => {
  it("adds an extension from its file and offers what it provides", async () => {
    const added = await installExtension("invert-kit.js", INVERT);
    expect(added).toMatchObject({ id: "test.invert", fileName: "invert-kit.js", enabled: true, status: "ready", problem: null, isolation: "test" });
    expect(offeredFilters().map((f) => `${f.extensionName} ▸ ${f.name}`)).toEqual(["Invert kit ▸ Invert", "Invert kit ▸ Glow", "Invert kit ▸ Flip"]);
    expect(offeredTools().map((t) => t.id)).toEqual(["stamp"]);
  });

  it("adds nothing that doesn't load", async () => {
    await expect(installExtension("broken.js", "this is not javascript")).rejects.toThrow(/failed while loading/);
    await expect(installExtension("empty.js", "")).rejects.toThrow(/never called labelStudio.register/);
    await expect(installExtension("huge.js", "x".repeat(1024 * 1024 + 1))).rejects.toThrow(/too large/);
    expect(getExtensions()).toEqual([]);
    expect(liveSandboxes()).toBe(0);
  });

  it("filters a copy, checks what comes back, and fits the values on the way in", async () => {
    await installExtension("invert-kit.js", INVERT);
    const original = picture(2, 2, [0, 100, 200, 255]);
    const out = await runExtensionFilter(settings("test.invert", "invert", { strength: 500, alpha: "yes", stray: "x" }), original, { scale: 1, margin: 0 });
    // Strength clamped to 100, the non-boolean ignored: a plain invert.
    expect([...out!.data.slice(0, 4)]).toEqual([255, 155, 55, 255]);
    // The caller's picture is as it was.
    expect([...original.data.slice(0, 4)]).toEqual([0, 100, 200, 255]);
  });

  it("refuses a result of another size", async () => {
    await installExtension("grow.js", filterExtension("grower", "return { width: image.width * 2, height: image.height, data: new Uint8ClampedArray(image.width * 2 * image.height * 4) };"));
    await expect(runExtensionFilter(settings("grower", "f"), picture(), { scale: 1, margin: 0 })).rejects.toThrow(/grower: It did not send back a picture of 4 × 3 pixels/);
    expect(state("grower")?.status).toBe("ready");
  });

  it("asks an extension whose controls depend on the values, and only that one", async () => {
    await installExtension("invert-kit.js", INVERT);
    expect((await describeOptions("filter", "test.invert", "glow", { mode: "soft" })).map((c) => (c.type === "note" ? "" : c.id))).toEqual(["radius", "mode"]);
    expect((await describeOptions("filter", "test.invert", "glow", { mode: "hard" })).map((c) => (c.type === "note" ? "" : c.id))).toEqual(["radius", "mode", "tint"]);
    expect(await describeOptions("filter", "test.invert", "invert", {})).toBe(state("test.invert")!.manifest.filters[0].options);
    await expect(describeOptions("filter", "test.invert", "nope", {})).rejects.toThrow(/not available/);
  });

  it("leaves a picture alone when the extension isn't there, and says so in the filter's name", async () => {
    const s = settings("test.invert", "invert");
    expect(await runExtensionFilter(s, picture(), { scale: 1, margin: 0 })).toBeNull();
    expect(filterLabel(s)).toBe("invert (extension missing)");
    await installExtension("invert-kit.js", INVERT);
    expect(filterLabel(s)).toBe("invert");
    await setExtensionEnabled("test.invert", false);
    expect(state("test.invert")).toMatchObject({ enabled: false, status: "off" });
    expect(offeredFilters()).toEqual([]);
    expect(await runExtensionFilter(s, picture(), { scale: 1, margin: 0 })).toBeNull();
    expect(filterLabel(s)).toBe("invert (extension missing)");
    expect(liveSandboxes()).toBe(0);
    await setExtensionEnabled("test.invert", true);
    expect(state("test.invert")?.status).toBe("ready");
    expect(await runExtensionFilter(s, picture(), { scale: 1, margin: 0 })).not.toBeNull();
  });

  it("replaces an extension added again, and removes one for good", async () => {
    await installExtension("v1.js", filterExtension("kit", "image.data[0] = 1; return image;"));
    await installExtension("v2.js", filterExtension("kit", "image.data[0] = 2; return image;"));
    expect(getExtensions().map((e) => e.fileName)).toEqual(["v2.js"]);
    expect((await runExtensionFilter(settings("kit", "f"), picture(), { scale: 1, margin: 0 }))!.data[0]).toBe(2);
    expect(liveSandboxes()).toBe(1);
    await removeExtension("kit");
    expect(getExtensions()).toEqual([]);
    expect(liveSandboxes()).toBe(0);
  });

  it("switches every extension off at once", async () => {
    await installExtension("a.js", filterExtension("a", "return image;"));
    await installExtension("b.js", filterExtension("b", "return image;"));
    disableAllExtensions();
    expect(getExtensions().map((e) => [e.id, e.enabled, e.status])).toEqual([
      ["a", false, "off"],
      ["b", false, "off"],
    ]);
    expect(liveSandboxes()).toBe(0);
  });

  it("switches an extension off after it has had to be stopped three times running, and says why", async () => {
    setSpawner(threadSpawner);
    await installExtension("looper.js", filterExtension("looper", "if (values.hang) { for (;;) {} } return image;", "options: [{ type: 'toggle', id: 'hang', default: true }],"));
    const notices: string[] = [];
    const off = onExtensionNotice((n) => notices.push(n.message));
    LIMITS.preview = 300;
    for (let i = 1; i <= MAX_STRIKES; i += 1) {
      await expect(runExtensionFilter(settings("looper", "f", { hang: true }), picture(1, 1), { scale: 1, margin: 0, preview: true })).rejects.toThrow(/looper: It did not finish within 1 seconds and was stopped/);
      if (i < MAX_STRIKES) expect(state("looper")).toMatchObject({ enabled: true, status: "ready", problem: expect.stringMatching(/did not finish/) });
    }
    expect(state("looper")).toMatchObject({ enabled: false, status: "off", problem: expect.stringMatching(/^Switched off after failing 3 times in a row\. The last time: It did not finish/) });
    expect(notices).toEqual(["The extension “looper” was switched off after failing 3 times in a row. See Edit ▸ Extensions."]);
    expect(liveSandboxes()).toBe(0);
    off();
    // Switched back on by hand, it gets a clean slate.
    await setExtensionEnabled("looper", true);
    expect(state("looper")).toMatchObject({ enabled: true, status: "ready", problem: null });
    expect(await runExtensionFilter(settings("looper", "f", { hang: false }), picture(1, 1), { scale: 1, margin: 0 })).not.toBeNull();
  }, 30_000);

  it("clears the count when a call works", async () => {
    setSpawner(threadSpawner);
    await installExtension("looper.js", filterExtension("looper", "if (values.hang) { for (;;) {} } return image;", "options: [{ type: 'toggle', id: 'hang' }],"));
    LIMITS.preview = 300;
    const hang = () => expect(runExtensionFilter(settings("looper", "f", { hang: true }), picture(1, 1), { scale: 1, margin: 0, preview: true })).rejects.toThrow(/was stopped/);
    await hang();
    await hang();
    expect(await runExtensionFilter(settings("looper", "f", { hang: false }), picture(1, 1), { scale: 1, margin: 0 })).not.toBeNull();
    expect(state("looper")).toMatchObject({ enabled: true, problem: null });
    await hang();
    await hang();
    expect(state("looper")).toMatchObject({ enabled: true, status: "ready" });
  }, 30_000);

  it("starts the stored extensions that are on, and only those", async () => {
    const manifest = readManifest({ api: 1, id: "kit", filters: [{ id: "f" }] });
    await saveStored({ id: "kit", fileName: "kit.js", source: filterExtension("kit", "return image;"), enabled: true, addedAt: 1, manifest });
    await saveStored({ id: "idle", fileName: "idle.js", source: filterExtension("idle", "return image;"), enabled: false, addedAt: 2, manifest: { ...manifest, id: "idle" } });
    await saveStored({ id: "rotten", fileName: "rotten.js", source: "throw new Error('gone bad')", enabled: true, addedAt: 3, manifest: { ...manifest, id: "rotten" } });
    await initExtensions();
    expect(getExtensions().map((e) => [e.id, e.status, e.problem])).toEqual([
      ["kit", "ready", null],
      ["idle", "off", null],
      ["rotten", "failed", "It failed while loading: gone bad"],
    ]);
    expect(liveSandboxes()).toBe(1);
    // One that failed can be tried again.
    await restartExtension("rotten");
    expect(state("rotten")?.status).toBe("failed");
  });

  it("starts none of them when the editor did not finish starting last time", async () => {
    const manifest = readManifest({ api: 1, id: "kit", filters: [{ id: "f" }] });
    await saveStored({ id: "kit", fileName: "kit.js", source: filterExtension("kit", "return image;"), enabled: true, addedAt: 1, manifest });
    localStorage.setItem("label-number-generator:extensions:starting", "123");
    const notices: string[] = [];
    const off = onExtensionNotice((n) => notices.push(n.message));
    await initExtensions();
    off();
    expect(state("kit")).toMatchObject({ enabled: false, status: "off", problem: "Switched off because the editor did not finish starting last time." });
    expect(notices).toEqual([expect.stringMatching(/^1 extension was switched off because the editor did not finish starting last time/)]);
    expect(liveSandboxes()).toBe(0);
    expect(localStorage.getItem("label-number-generator:extensions:starting")).toBeNull();
  });

  it("leaves the mark only while it is starting them", async () => {
    const manifest = readManifest({ api: 1, id: "kit", filters: [{ id: "f" }] });
    await saveStored({ id: "kit", fileName: "kit.js", source: filterExtension("kit", "return image;"), enabled: true, addedAt: 1, manifest });
    const set = vi.spyOn(Storage.prototype, "setItem");
    await initExtensions();
    expect(set.mock.calls.map((c) => c[0])).toContain("label-number-generator:extensions:starting");
    expect(localStorage.getItem("label-number-generator:extensions:starting")).toBeNull();
  });

  it("says extensions can't run where there is nothing to wall them off with", async () => {
    setSpawner(null);
    await expect(installExtension("kit.js", INVERT)).rejects.toThrow(/can't run in this browser/);
  });
});

/* ------------------------------------------------------------------ what a tool paints on */

describe("a stroke's surface", () => {
  const filled = () => new StrokeSurface(4, 3, picture(4, 3, [1, 2, 3, 4]).data);

  it("starts as a copy of the layer, or empty", () => {
    const layer = picture(4, 3, [1, 2, 3, 4]).data;
    const surface = new StrokeSurface(4, 3, layer);
    surface.write({ x: 0, y: 0, width: 1, height: 1, data: new Uint8ClampedArray([9, 9, 9, 9]) });
    expect([...layer.slice(0, 4)]).toEqual([1, 2, 3, 4]);
    expect(new StrokeSurface(2, 2, null).data.every((v) => v === 0)).toBe(true);
    // Pixels of the wrong size are not the layer's: start empty rather than skewed.
    expect(new StrokeSurface(2, 2, new Uint8ClampedArray(4)).data).toHaveLength(16);
  });

  it("reads a rectangle cut to the surface", () => {
    const surface = filled();
    expect(surface.read({ x: 2, y: 1, width: 10, height: 10 })).toMatchObject({ x: 2, y: 1, width: 2, height: 2 });
    expect(surface.read({ x: 2, y: 1, width: 10, height: 10 }).data).toHaveLength(16);
    expect(surface.read({ x: 50, y: 50, width: 1, height: 1 })).toMatchObject({ width: 0, height: 0 });
    expect(surface.read("everything")).toMatchObject({ width: 0 });
  });

  it("writes only whole pictures that lie inside it", () => {
    const surface = filled();
    const patch = { x: 1, y: 1, width: 2, height: 1, data: new Uint8ClampedArray([9, 9, 9, 9, 8, 8, 8, 8]) };
    surface.write(patch);
    expect([...surface.read({ x: 0, y: 1, width: 4, height: 1 }).data]).toEqual([1, 2, 3, 4, 9, 9, 9, 9, 8, 8, 8, 8, 1, 2, 3, 4]);
    expect(surface.changed).toBe(true);
    expect(surface.takeDirty()).toEqual({ x: 1, y: 1, width: 2, height: 1 });
    expect(surface.takeDirty()).toBeNull();
    for (const bad of [{ ...patch, x: 3 }, { ...patch, y: -1 }, { ...patch, width: 3 }, { ...patch, x: 1.5 }, { ...patch, data: [9, 9, 9, 9, 8, 8, 8, 8] }, { ...patch, data: new Uint8ClampedArray(4) }, null, "paint"]) {
      expect(() => surface.write(bad)).toThrow(ExtensionError);
    }
    // Nothing of the refused ones landed.
    expect([...surface.read({ x: 3, y: 1, width: 1, height: 1 }).data]).toEqual([1, 2, 3, 4]);
  });

  it("keeps writes inside the pixel selection, however often a pixel is written", () => {
    // Selected: the left column fully, the second half-way, the rest not at all.
    const clip = new Uint8ClampedArray(4 * 3);
    for (let y = 0; y < 3; y += 1) {
      clip[y * 4] = 255;
      clip[y * 4 + 1] = 128;
    }
    const surface = new StrokeSurface(4, 3, picture(4, 3, [0, 0, 0, 255]).data, clip);
    const white = { x: 0, y: 0, width: 4, height: 1, data: new Uint8ClampedArray(16).fill(255) };
    surface.write(white);
    surface.write(white);
    expect([...surface.read({ x: 0, y: 0, width: 4, height: 1 }).data].filter((_, i) => i % 4 === 0)).toEqual([255, 128, 0, 0]);
  });
});
