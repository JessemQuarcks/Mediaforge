import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { STORAGE_KEY } from "./lib/storage";
import { serializeProject } from "./lib/project/format";
import type { AppState, LabelDesign, LabelElement } from "./types";

/**
 * Files that can't be opened — damaged, cut short, or not what they claim to
 * be — through each way into the editor: refused with a message that names
 * the problem, and the editor left exactly as it was.
 */

/** Decodes only files whose text is "img:WxH"; fails on anything else, as a browser does with a broken picture. */
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  set src(value: string) {
    setTimeout(() => {
      let text = "";
      try {
        text = atob(value.split(",")[1] ?? "");
      } catch {
        text = "";
      }
      const said = /^img:(\d+)x(\d+)$/.exec(text);
      if (!said) return this.onerror?.();
      this.naturalWidth = Number(said[1]);
      this.naturalHeight = Number(said[2]);
      this.onload?.();
    }, 0);
  }
}
/** The Layers panel, standing in for anything that throws while it's drawn: it does when `crash.when` says. */
const crash = vi.hoisted(() => ({ when: ((names: string[]) => names.length < 0) as (names: string[]) => boolean }));
vi.mock("./components/LayerList", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./components/LayerList")>();
  const Real = mod.default;
  const Exploding = (props: Parameters<typeof Real>[0]) => {
    if (crash.when(props.elements.map((e) => e.name))) throw new Error("cannot draw this");
    return <Real {...props} />;
  };
  return { ...mod, default: Exploding };
});

beforeEach(() => {
  vi.stubGlobal("Image", FakeImage);
  crash.when = () => false;
});
afterEach(() => vi.unstubAllGlobals());

const GOOD_SRC = `data:image/png;base64,${btoa("img:378x189")}`;
const start = (): AppState => {
  const design: LabelDesign = {
    id: "sA", name: "Start A", width: 100, height: 50, unit: "mm", background: "#ffffff", border: { style: "none", width: 0, color: "#000000", radius: 0 }, fonts: [],
    elements: [
      { id: "k1", type: "shape", name: "Keep me", x: 10, y: 10, width: 20, height: 12, rotation: 0, visible: true, fill: "#16a34a", border: { style: "none", width: 0, color: "#000000", radius: 0 } } as LabelElement,
      { id: "p1", type: "image", name: "Photo", x: 50, y: 10, width: 30, height: 15, rotation: 0, visible: true, src: GOOD_SRC, fit: "contain" } as LabelElement,
    ],
  };
  return { version: 1, designs: [design], activeId: "sA", print: { startNumber: 1, count: 1, gap: 4 } };
};
const setup = async () => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(start()));
  render(<App />);
  await screen.findByRole("button", { name: "Select Keep me" });
};
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!) as AppState;
/** The editor's document, as saved: what must not change. */
const fingerprint = () => JSON.stringify(saved().designs.map((d) => [d.name, d.elements.map((e) => [e.name, e.type, "src" in e ? e.src : null])]));
const tabs = () => screen.getAllByRole("tab").filter((t) => t.closest('[aria-label="Open designs"]')).map((t) => t.textContent);
const errorToast = () => waitFor(() => {
  const t = [...document.querySelectorAll<HTMLElement>('.app-toast[data-tone="error"] [role="alert"]')].map((n) => n.textContent);
  expect(t.length).toBeGreaterThan(0);
  return t.at(-1)!;
});
const pick = async (label: string, files: File | File[]) => {
  await userEvent.upload(screen.getByLabelText(label), files, { applyAccept: false });
};

const pngHead = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const project = (over: (s: AppState) => void = () => {}) => {
  const s = start();
  s.designs[0] = { ...s.designs[0], id: "pX", name: "From the file" };
  s.activeId = "pX";
  over(s);
  return serializeProject({ state: s, selections: {} });
};

describe("File ▸ Open project… with a file that can't be opened", () => {
  it.each([
    [new File([], "empty.labelproj"), /^Couldn't open “empty\.labelproj”: it's empty\./],
    [new File([project().slice(0, 200)], "cut.labelproj"), /^Couldn't open “cut\.labelproj”: it ends early\./],
    [new File([pngHead], "photo.png"), /^Couldn't open “photo\.png”: it's a PNG picture, not a label project\. To put a picture on a label, use File ▸ Place Embedded…/],
    [new File(['{"name":"my-app"}'], "package.json"), /^Couldn't open “package\.json”: it's a JSON file, not a label project\./],
    [new File([project().replace('"formatVersion":1', '"formatVersion":7')], "new.labelproj"), /saved by a newer version of the editor/],
  ])("%#: refuses it, says why, asks nothing, and changes nothing", async (file, message) => {
    await setup();
    const before = fingerprint();
    const confirm = vi.spyOn(window, "confirm");
    await pick("Open a project file", file);
    expect(await errorToast()).toMatch(message);
    expect(await errorToast()).toMatch(/Nothing was changed\.$/);
    expect(confirm).not.toHaveBeenCalled();
    expect(fingerprint()).toBe(before);
    expect(tabs()).toEqual(["Start A"]);
  });

  it("still opens a good project", async () => {
    await setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await pick("Open a project file", new File([project()], "good.labelproj"));
    await waitFor(() => expect(tabs()).toEqual(["From the file"]));
  });
});

describe("File ▸ Import… with a file that can't be imported", () => {
  it.each([
    [new File(['{"name":"my-app","dependencies":{}}'], "package.json", { type: "application/json" }), /^Couldn't import “package\.json”: it's a JSON file, but there are no label designs in it\./],
    [new File(["{}"], "nothing.json", { type: "application/json" }), /no label designs in it/],
    [new File(['{"designs": [{"name": "Jar", "wid'], "cut.json", { type: "application/json" }), /^Couldn't import “cut\.json”: it ends early\./],
    [new File(["%PDF-1.4\n"], "brochure.pdf"), /^Couldn't import “brochure\.pdf”: it's a PDF\. Import takes label projects and designs/],
    [new File(["not a picture"], "logo.png", { type: "image/png" }), /^“logo\.png” couldn't be read as a picture: it may be damaged\./],
    [new File([pngHead], "cut.png", { type: "image/png" }), /^“cut\.png” ends early/],
    [new File(['<svg xmlns="http://www.w3.org/2000/svg"><rect</svg>'], "broken.svg", { type: "image/svg+xml" }), /“broken\.svg” couldn't be read as a picture/],
  ])("%#: refuses it, and no new design appears", async (file, message) => {
    await setup();
    const before = fingerprint();
    await pick("Import designs or an image as a new design", file);
    expect(await errorToast()).toMatch(message);
    expect(fingerprint()).toBe(before);
    expect(tabs()).toEqual(["Start A"]);
  });

  it("still imports a good picture as a design", async () => {
    await setup();
    await pick("Import designs or an image as a new design", new File(["img:378x189"], "lime.png", { type: "image/png" }));
    await waitFor(() => expect(tabs()).toHaveLength(2));
  });
});

describe("pictures that can't be read", () => {
  it("never replace a good picture (Replace image…)", async () => {
    await setup();
    await userEvent.click(screen.getByRole("button", { name: "Select Photo" }));
    await userEvent.click(screen.getByRole("button", { name: /^Replace image/ }));
    const before = fingerprint();
    await pick("Choose images to place", new File([pngHead], "cut.png", { type: "image/png" }));
    expect(await errorToast()).toMatch(/^“cut\.png” ends early/);
    expect(fingerprint()).toBe(before);
    expect((saved().designs[0].elements[1] as { src: string }).src).toBe(GOOD_SRC);
  });

  it("are never placed as blank layers (Place Embedded…)", async () => {
    await setup();
    const before = fingerprint();
    await pick("Choose images to place", new File(["%PDF-1.4\n"], "flyer.png", { type: "image/png" }));
    expect(await errorToast()).toBe("“flyer.png” is a PDF, not a picture. Use a JPG, PNG, GIF, WebP, AVIF, SVG or BMP.");
    expect(fingerprint()).toBe(before);
  });
});

describe("something brought in that can't be drawn", () => {
  it("is taken back out at once, with a message, rather than breaking the page", async () => {
    crash.when = (names) => names.includes("Explodes");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await setup();
    const before = fingerprint();
    const s = start();
    s.designs[0] = { ...s.designs[0], id: "x", name: "Trouble", elements: [{ ...s.designs[0].elements[0], id: "e", name: "Explodes" } as LabelElement] };
    s.activeId = "x";
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await pick("Open a project file", new File([serializeProject({ state: s, selections: {} })], "trouble.labelproj"));
    expect(await errorToast()).toBe("Couldn't show what came from “trouble.labelproj”: something in it can't be drawn, so it was taken back out. Everything is as it was.");
    await waitFor(() => expect(fingerprint()).toBe(before));
    expect(await screen.findByRole("button", { name: "Select Keep me" })).toBeInTheDocument();
    expect(screen.queryByText("This couldn't be shown")).toBeNull();
    quiet.mockRestore();
  });

  it("otherwise shows a way back, not a blank page", async () => {
    let explode = false;
    crash.when = () => explode;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await setup();
    await userEvent.click(screen.getByRole("button", { name: "Select Keep me" }));
    await userEvent.keyboard("{ArrowRight}");
    explode = true;
    await userEvent.keyboard("{ArrowRight}");
    expect(await screen.findByText("This couldn't be shown")).toBeInTheDocument();
    expect(screen.getByText(/Your work is saved/)).toBeInTheDocument();
    explode = false;
    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "Undo the last change" }));
    });
    expect(await screen.findByRole("button", { name: "Select Keep me" })).toBeInTheDocument();
    expect(screen.queryByText("This couldn't be shown")).toBeNull();
    quiet.mockRestore();
  });
});
