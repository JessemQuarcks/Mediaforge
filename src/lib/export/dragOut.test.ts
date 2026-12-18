import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { NO_BORDER } from "../defaults";
import type { LabelDesign, LabelElement, LayerGroup } from "../../types";
import type { ExportJob } from "./plan";
import { EXPORT_SETTINGS_KEY } from "./plan";
import { downloadUrlPayload, dragOutSettings, endedOutside, layerExportTarget, useDragOut } from "./dragOut";
import { runExport, saveBlob } from "./render";

// Drawing needs a real canvas; here the drag is what is under test.
vi.mock("./render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./render")>();
  return { ...actual, runExport: vi.fn(), saveBlob: vi.fn(), supportsWebp: () => true };
});
const run = vi.mocked(runExport);

const layer = (id: string, name: string, groupId?: string): LabelElement =>
  ({ id, type: "shape", name, x: 0, y: 0, width: 10, height: 10, rotation: 0, visible: true, fill: "#f00", border: { ...NO_BORDER }, ...(groupId ? { groupId } : {}) }) as LabelElement;
const group: LayerGroup = { id: "g1", name: "Badges", visible: true, collapsed: false };
const elements = [layer("a", "Logo"), layer("b", "Seal", "g1"), layer("c", "Stamp", "g1")];
const state = { elements, groups: [group] };
const design: LabelDesign = { id: "d1", name: "Jar", width: 60, height: 30, unit: "mm", background: "#fff", border: { ...NO_BORDER }, elements, groups: [group] };

describe("layerExportTarget", () => {
  it("is one layer under its own name, or a group's members under the group's", () => {
    expect(layerExportTarget(["a"], state)).toEqual({ layerIds: ["a"], only: { name: "Logo", kind: "layer" } });
    expect(layerExportTarget(["g1"], state)).toEqual({ layerIds: ["b", "c"], only: { name: "Badges", kind: "group" } });
    // A group selected along with one of its members is still just the group.
    expect(layerExportTarget(["g1", "b"], state)?.only).toEqual({ name: "Badges", kind: "group" });
  });

  it("is several layers together, and nothing for none", () => {
    expect(layerExportTarget(["a", "b"], state)).toEqual({ layerIds: ["a", "b"], only: { name: "2 layers", kind: "layers" } });
    expect(layerExportTarget([], state)).toBeNull();
    expect(layerExportTarget(["gone"], state)).toBeNull();
  });
});

describe("dragOutSettings", () => {
  it("takes the chosen file type, and resolution and quality from the Export dialog's last settings", () => {
    const s = dragOutSettings("jpeg", {}, { format: "pdf", source: "sheet", dpi: 150, quality: 60, transparent: false, color: "cmyk" });
    expect(s).toMatchObject({ format: "jpeg", source: "selection", dpi: 150, quality: 60, transparent: true, color: "rgb", annotations: false });
    // Nothing stored: print resolution. A design with a resolution of its own exports at it.
    expect(dragOutSettings("png", {}, null)).toMatchObject({ format: "png", dpi: 300 });
    expect(dragOutSettings("png", { resolution: 72 }, { dpi: 150 })).toMatchObject({ dpi: 72 });
  });
});

describe("the drag itself", () => {
  it("writes the DownloadURL payload as type:name:url", () => {
    expect(downloadUrlPayload("image/png", "Logo.png", "blob:http://x/1")).toBe("image/png:Logo.png:blob:http://x/1");
    expect(downloadUrlPayload("image/png", "a:b.png", "blob:x")).toBe("image/png:ab.png:blob:x");
  });

  it("knows a drag that ended outside the window", () => {
    const win = { innerWidth: 800, innerHeight: 600 };
    expect(endedOutside({ clientX: 400, clientY: 300 }, win)).toBe(false);
    expect(endedOutside({ clientX: -5, clientY: 300 }, win)).toBe(true);
    expect(endedOutside({ clientX: 400, clientY: 900 }, win)).toBe(true);
  });
});

describe("useDragOut", () => {
  const notify = vi.fn();
  const job = (ids: string[]): ExportJob | null => {
    const target = layerExportTarget(ids, state);
    return target ? { design, number: 1, print: { startNumber: 1, count: 1, gap: 4 }, selection: null, ...target } : null;
  };
  const transfer = () => {
    const data: Record<string, string> = {};
    return { data, effectAllowed: "none", setData: (type: string, value: string) => void (data[type] = value), setDragImage: vi.fn() } as unknown as DataTransfer & { data: Record<string, string> };
  };
  const hook = (format: "png" | "jpeg" = "png") => renderHook(() => useDragOut({ job, format, notify })).result;

  beforeEach(() => {
    run.mockReset();
    notify.mockReset();
    vi.mocked(saveBlob).mockReset();
    localStorage.removeItem(EXPORT_SETTINGS_KEY);
    URL.createObjectURL = vi.fn(() => "blob:test/1");
    URL.revokeObjectURL = vi.fn();
    run.mockImplementation(async (j) => ({ blob: new Blob(["png"]), filename: `${j.only?.name}.png`, pages: 1 }));
  });

  it("makes the file ahead of the drag, once, and the drag carries it", async () => {
    const api = hook();
    act(() => api.current.prepare(["a"]));
    act(() => api.current.prepare(["a"]));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toMatchObject({ layerIds: ["a"], only: { name: "Logo", kind: "layer" } });
    expect(run.mock.calls[0][1]).toMatchObject({ format: "png", source: "selection" });
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());

    const dt = transfer();
    await act(async () => api.current.start({ dataTransfer: dt }, ["a"]));
    expect(dt.data.DownloadURL).toBe("image/png:Logo.png:blob:test/1");
    expect(dt.effectAllowed).toBe("copyMove");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("exports in the file type chosen in the settings", async () => {
    const api = hook("jpeg");
    act(() => api.current.prepare(["g1"]));
    expect(run.mock.calls[0][0]).toMatchObject({ layerIds: ["b", "c"], only: { name: "Badges", kind: "group" } });
    expect(run.mock.calls[0][1]).toMatchObject({ format: "jpeg" });
  });

  it("saves the file as a download when the drag left the window before it could be handed over", async () => {
    const api = hook();
    // The drag starts cold: nothing was prepared, so it carries no file.
    const dt = transfer();
    act(() => api.current.start({ dataTransfer: dt }, ["a"]));
    expect(dt.data.DownloadURL).toBeUndefined();
    await act(async () => api.current.end({ clientX: -40, clientY: 200 }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "Logo.png"));
    expect(notify).toHaveBeenCalledWith("info", expect.stringContaining("Logo.png"));
  });

  it("does nothing when the drag ends inside the window: that was a reorder", async () => {
    const api = hook();
    act(() => api.current.start({ dataTransfer: transfer() }, ["a"]));
    await act(async () => api.current.end({ clientX: 100, clientY: 100 }));
    await Promise.resolve();
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
