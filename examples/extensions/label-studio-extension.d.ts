/**
 * Label Studio extension API, version 1 — what an extension file can use.
 *
 * For editor help while writing an extension, put this at the top of the
 * file:
 *
 *   /// <reference path="./label-studio-extension.d.ts" />
 *
 * An extension is one JavaScript file. It runs in a sandbox — a worker with
 * no page, no network and no storage — and calls `labelStudio.register()`
 * once, while it loads.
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

  interface Extension {
    /** The API version this extension was written for. */
    api: 1;
    /** Lower-case letters, digits, dots, dashes, underscores; unique among the user's extensions. */
    id: string;
    name: string;
    version?: string;
    author?: string;
    description?: string;
    filters?: Filter[];
    tools?: Tool[];
  }
}

declare const labelStudio: {
  /** The API versions this editor provides. */
  readonly apiVersions: readonly number[];
  /** Register the extension. Call it once, while the file loads. */
  register(extension: LabelStudio.Extension): void;
};
