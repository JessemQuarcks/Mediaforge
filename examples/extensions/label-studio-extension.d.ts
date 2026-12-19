/**
 * Label Studio API, versions 1 and 2 — what an extension file and a script
 * in the script console can use. It is one API: a script is handed the same
 * `app` an extension's command is.
 *
 * For editor help while writing either, put this at the top of the file:
 *
 *   /// <reference path="./label-studio-extension.d.ts" />
 *
 * An **extension** is one JavaScript file. It runs in a sandbox — a worker
 * with no page, no network and no storage — and calls
 * `labelStudio.register()` once, while it loads. Version 1: filters and
 * tools, which work on pixels. Version 2 adds commands, which work on the
 * documents.
 *
 * A **script** (File ▸ Scripts ▸ Script console…) is the body of an async
 * function, run in a sandbox of its own, with `app`, `console` and
 * `labelStudio` to hand:
 *
 *   const copy = app.activeDocument.duplicate("Lemon");
 *   copy.layer("Title").text = "LEMON";
 *
 * Scripts and commands work on a copy of the documents. When they end, what
 * they made of it is checked and becomes the documents, as one undo step;
 * one that throws, is stopped or runs out of time changes nothing.
 */

declare namespace LabelStudio {
  /** RGBA, 8 bits a channel, straight (not premultiplied) alpha, row by row from the top-left. */
  interface Picture {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }

  /** A number (slider, number), a boolean (toggle) or a string (select, color, text), by the control's type. */
  type OptionValue = number | boolean | string;
  /** The options' values by control id. Typed loosely so plain JavaScript can use them without casts. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Values = Readonly<Record<string, any>>;

  interface ControlBase {
    /** Lower-case letters, digits, dots, dashes, underscores. The key of its value. */
    id: string;
    label: string;
    /** Not shown; its value is kept. */
    hidden?: boolean;
    /** Shown, but not to be changed. */
    disabled?: boolean;
  }
  /** A control of a filter's or tool's options. The editor draws it; its value arrives in `values[id]`. */
  type Control =
    | (ControlBase & { type: "slider" | "number"; min: number; max: number; step?: number; unit?: string; default?: number })
    | (ControlBase & { type: "toggle"; default?: boolean })
    | (ControlBase & { type: "select"; choices: (string | { value: string; label?: string })[]; default?: string })
    /** A colour, as "#rrggbb". */
    | (ControlBase & { type: "color"; default?: string })
    | (ControlBase & { type: "text"; maxLength?: number; default?: string })
    /** A line of help text. */
    | { type: "note"; text: string };

  /** A list of controls — or a function of the current values, called again whenever one changes. */
  type Options = Control[] | ((values: Values) => Control[]);

  interface FilterContext {
    /** How many of the picture's pixels make one document pixel: scale distances by it. */
    readonly scale: number;
    /** Transparent pixels on every side that are room for the filter to spread into, not part of the layer (see `reach`). */
    readonly margin: number;
    /** True for the small preview in the filter's dialog. */
    readonly preview: boolean;
    /** Say how far along the filter is, 0…1. */
    progress(fraction: number): void;
  }

  interface Filter {
    id: string;
    name: string;
    description?: string;
    options?: Options;
    /**
     * How far the filter draws past the picture's edge, in document pixels:
     * a number, or an option's value times a factor. The picture then arrives
     * with that much transparent margin.
     */
    reach?: number | { option: string; times?: number; plus?: number };
    /**
     * `image` is a copy: change it and return it, or return a new picture of
     * the same size. Anything else is an error. May return a promise.
     */
    apply(image: Picture, values: Values, context: FilterContext): Picture | void | Promise<Picture | void>;
  }

  interface Point {
    /** In the surface's pixels. */
    x: number;
    y: number;
    /** 0…1: a pen's; 1 for a mouse. */
    pressure: number;
  }

  /** A rectangle of the surface's pixels. */
  interface Patch extends Picture {
    x: number;
    y: number;
  }

  interface Stroke {
    readonly tool: string;
    readonly values: Values;
    /** The pixels being painted on, and how many of them make one document pixel. */
    readonly surface: { readonly width: number; readonly height: number; readonly scale: number };
    /** The editor's foreground colour, "#rrggbb". */
    readonly color: string;
    /** Yours, for the length of the stroke. */
    state: Record<string, unknown>;
    /** Where the pointer is. */
    point: Point;
    /** In `onMove`: every point since the last call. */
    points: Point[];
    /** The surface's pixels in a rectangle, cut to the surface. */
    read(x: number, y: number, width: number, height: number): Promise<Patch>;
    /** Put pixels back. The patch must lie inside the surface. With a selection, only the selected part changes. */
    write(patch: Patch): Promise<void>;
  }

  interface Tool {
    id: string;
    name: string;
    description?: string;
    options?: Options;
    cursor?: "crosshair" | "default" | "cell" | "none";
    /** The pointer went down. */
    onStart?(stroke: Stroke): void | Promise<void>;
    /** It moved. Not called again until the last call has finished: points gather in `stroke.points` meanwhile. */
    onMove?(stroke: Stroke): void | Promise<void>;
    /** It lifted. When this returns without an error, what was written becomes the layer, as one undo step. */
    onEnd?(stroke: Stroke): void | Promise<void>;
  }

  /* ------------------------------------------------------------------ the documents (API version 2) */

  /** A colour as CSS writes it: "#rrggbb". */
  type Color = string;

  interface Typography {
    fontFamily: string;
    /** pt */
    fontSize: number;
    fontWeight: number;
    italic: boolean;
    underline: boolean;
    color: Color;
    align: "left" | "center" | "right" | "justify";
    verticalAlign: "top" | "middle" | "bottom";
    /** pt */
    letterSpacing: number;
    lineHeight: number;
    textTransform: "none" | "uppercase" | "lowercase" | "capitalize";
    [more: string]: unknown;
  }

  interface Border {
    style: "none" | "solid" | "dashed" | "dotted" | "double" | "groove" | "ridge";
    /** mm */
    width: number;
    color: Color;
    /** mm */
    radius: number;
  }

  type LayerType = "text" | "number" | "image" | "shape" | "raster" | "adjustment" | "smart" | "barcode";

  /**
   * A layer's data: the editor's own model, to read and to set. Geometry is
   * in millimetres from the document's top-left corner. What a kind of
   * layer has beyond these (a smart object's filters, a barcode's
   * symbology…) is there too, under the names the editor saves it by.
   */
  interface LayerData {
    readonly id: string;
    readonly type: LayerType;
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    /** Degrees, clockwise, about the layer's centre. */
    rotation: number;
    visible: boolean;
    /** Percent; unset is 100. */
    opacity?: number;
    /** The id of the group it is in. See also `layer.group` and `layer.moveToGroup()`. */
    groupId?: string;
    /** Text layers: the words. */
    text?: string;
    /** Text and serial-number layers. */
    typography?: Typography;
    /** Serial-number layers. */
    prefix?: string;
    suffix?: string;
    padTo?: number;
    /** Shape layers: a colour, or "none". */
    fill?: Color | "none";
    border?: Border;
    shape?: string;
    /** Image layers: an address or a data: URL. Pictures stay with the editor: a script sees a short token in their place. */
    src?: string;
    fit?: "contain" | "cover" | "fill";
    [more: string]: unknown;
  }

  interface LayerMethods {
    /** The document the layer is in. */
    readonly document: Document;
    /** The group it is in, or null. */
    readonly group: Group | null;
    /** Its place in the stack: 0 is the bottom. */
    readonly index: number;
    /** Set several properties at once; an object within (typography, border) keeps its other fields. */
    set(props: Partial<LayerData>): Layer;
    /** Delete the layer. */
    remove(): void;
    /** A copy, just above it. */
    duplicate(name?: string): Layer;
    /** Put it at another place in the stack. */
    moveTo(index: number): Layer;
    bringToFront(): Layer;
    sendToBack(): Layer;
    /** Put it in a group of its document, or (null) in none. */
    moveToGroup(group: Group | null): Layer;
  }
  type Layer = LayerData & LayerMethods;

  interface GroupData {
    readonly id: string;
    name: string;
    visible: boolean;
    collapsed: boolean;
    parentId?: string;
  }
  interface GroupMethods {
    readonly document: Document;
    /** The group this one is in, or null. */
    readonly parent: Group | null;
    /** Every layer in it and in the groups inside it, bottom to top. */
    readonly layers: Layer[];
    set(props: Partial<GroupData>): Group;
    /** Take the group away and leave its layers where they are. */
    ungroup(): void;
    /** Delete the group and everything in it. */
    remove(): void;
  }
  type Group = GroupData & GroupMethods;

  /** What `doc.find()` looks for: a function, a name, a RegExp, or fields that must all fit. */
  type LayerQuery =
    | ((layer: Layer) => unknown)
    | string
    | RegExp
    | { type?: LayerType | LayerType[]; name?: string | RegExp; text?: string | RegExp; visible?: boolean; group?: Group | string | null };

  /** A document's data: the editor's own model. Sizes are millimetres. */
  interface DocumentData {
    readonly id: string;
    name: string;
    width: number;
    height: number;
    unit: "mm" | "cm";
    /** A colour, or "transparent". */
    background: string;
    border: Border;
    /** The layers, bottom to top. `doc.layers` is the same list. */
    elements: Layer[];
    groups: Group[];
    [more: string]: unknown;
  }

  interface DocumentMethods {
    /** The layers, bottom to top: the document's own list. */
    readonly layers: Layer[];
    /** Its place among the documents, from 0. */
    readonly index: number;
    readonly isActive: boolean;
    /** Whether it has a tab. A document without one is still in the project (it shows on Home). */
    readonly isOpen: boolean;
    /** Give it a tab, at the end of them. */
    openTab(): Document;
    /** Take its tab away; the document stays in the project. The one on the canvas keeps its tab. */
    closeTab(): Document;
    /** The topmost layer of that name (or with that id); null when there is none. */
    layer(name: string | RegExp): Layer | null;
    /** The layers a query fits, bottom to top. */
    find(query: LayerQuery): Layer[];
    /** The group of that name (or with that id); null when there is none. */
    groupNamed(name: string): Group | null;
    set(props: Partial<DocumentData>): Document;
    /** A new layer on top, in the middle, as the editor makes it — then `props`. */
    add(type: "text" | "number" | "shape" | "image" | "barcode", props?: Partial<LayerData>): Layer;
    addText(text: string, props?: Partial<LayerData>): Layer;
    /** "rectangle", "ellipse", "triangle", "polygon", "star", "line", "arrow", "heart", … */
    addShape(shape: string, props?: Partial<LayerData>): Layer;
    addImage(src: string, props?: Partial<LayerData>): Layer;
    /** Delete a layer, or a group with everything in it. */
    remove(item: Layer | Group): void;
    /** Put layers of this document in a new group. */
    group(layers: Layer[], name?: string): Group;
    /** A copy of the document, in a tab beside it, with layer ids of its own. */
    duplicate(name?: string): Document;
    /** Delete the document from the project (not just its tab). The last one can't be deleted. */
    delete(): void;
    /** Make it the document on the canvas, opening its tab. */
    activate(): Document;
    /**
     * Play one of the editor's actions on the document (see `app.actions`).
     * The editor does it, so this is the one call to `await`; layers held
     * from before are stale afterwards — ask the document again.
     */
    play(action: string, options?: { select?: (Layer | Group)[] }): Promise<void>;
  }
  type Document = DocumentData & DocumentMethods;

  interface App {
    /** The API version this editor speaks. */
    readonly apiVersion: number;
    /** The most a project and a document hold. */
    readonly limits: { readonly documents: number; readonly layers: number; readonly groups: number };
    /** Every document of the project, open in a tab or not. A new list each time. */
    readonly documents: Document[];
    /** The documents that have a tab, in tab order. */
    readonly openDocuments: Document[];
    /** The document on the canvas. Set it to switch to another. */
    activeDocument: Document;
    /** The document of that name (or with that id); null when there is none. */
    document(name: string): Document | null;
    /** A new, empty document, with a tab at the end of them. */
    createDocument(options?: Partial<DocumentData>): Document;
    moveDocument(doc: Document, index: number): void;
    /** What is selected in the active document. Set it to select other layers or groups. */
    selection: (Layer | Group)[];
    /** The print run. Set its fields; `gap` is millimetres. */
    readonly print: { startNumber: number; count: number; gap: number };
    /** The names of the actions `doc.play()` can play. */
    readonly actions: readonly string[];
    /** In a batch: which picture this is (`index` from 0). Null anywhere else. */
    readonly batch: { readonly index: number; readonly count: number; readonly fileName: string } | null;
    /** An id no layer, group or document has. */
    newId(): string;
  }

  /** Something an extension does to the documents. It appears in File ▸ Scripts and in the script console. */
  interface Command {
    id: string;
    name: string;
    description?: string;
    /** Asked for before it runs; their values arrive in `values`. */
    options?: Options;
    /** May be async. What it returns is shown in the console. */
    run(app: App, values: Values): unknown;
  }

  interface Extension {
    /** The API version this extension was written for: 2 for one with commands. */
    api: 1 | 2;
    /** Lower-case letters, digits, dots, dashes, underscores; unique among the user's extensions. */
    id: string;
    name: string;
    version?: string;
    author?: string;
    description?: string;
    filters?: Filter[];
    tools?: Tool[];
    /** API version 2. */
    commands?: Command[];
  }
}

declare const labelStudio: {
  /** The API versions this editor provides. */
  readonly apiVersions: readonly number[];
  /** The documents — the same object a script or command is handed. Only there while one runs. */
  readonly app: LabelStudio.App;
  /** Register the extension. Call it once, while the file loads. (Not for scripts.) */
  register(extension: LabelStudio.Extension): void;
};

/** In a script: the documents. (A command is handed it as its first argument.) */
declare const app: LabelStudio.App;
