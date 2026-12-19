/**
 * The half of the extension API that runs inside the sandbox, beside the
 * extension's own code: it gives the extension `labelStudio.register()`,
 * and answers the editor's calls ("apply this filter to these pixels",
 * "the stroke moved") by calling what the extension registered.
 *
 * `guestMain` is turned into text (`guestSource`) and started in a worker
 * of its own — in a frame with no origin, no network and no storage where
 * the browser has one (see sandbox.ts). So it must stand entirely on its
 * own: it uses nothing from outside its own body. No imports, no helpers
 * from this file, no classes with fields (a bundler would put a helper
 * outside for those).
 *
 * Before the extension's code runs, everything a worker could use to reach
 * outside itself — the network, storage, other workers — is taken out of
 * its global scope. The sandbox's own walls don't depend on that; it is a
 * second one.
 *
 * Messages (every one is checked again on the editor's side, in host.ts):
 *
 *   editor → guest   { t: "load", source }
 *                    { t: "call", id, method, args }
 *                    { t: "reply", id, value } | { t: "reply", id, error }
 *   guest → editor   { t: "hello" }
 *                    { t: "ready", manifest } | { t: "failed", code, detail }
 *                    { t: "result", id, value } | { t: "error", id, message }
 *                    { t: "progress", id, value }
 *                    { t: "request", id, stroke, op, args }
 *                    { t: "fault", message }
 */

/** What `guestMain` needs of the scope it runs in: a worker's global, or a stand-in for one in tests. */
export type GuestScope = Record<string, unknown>;

export const guestMain = (scope: GuestScope): void => {
  type Rec = Record<string, unknown>;
  type Fn = (...args: unknown[]) => unknown;
  interface Port {
    postMessage: (message: unknown, transfer?: unknown[]) => void;
    onmessage: ((event: { data: unknown }) => void) | null;
  }
  interface Part {
    id: string;
    def: Rec;
  }
  interface Stroke extends Rec {
    point: unknown;
    points: unknown[];
  }

  const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null;
  const isFn = (v: unknown): v is Fn => typeof v === "function";
  /** The memory behind an array of bytes, to hand over rather than copy — whichever realm the array is from. */
  const bufferOf = (v: unknown): unknown => (isRec(v) && typeof v.byteLength === "number" && isRec(v.buffer) && typeof v.buffer.byteLength === "number" ? v.buffer : null);
  const text = (e: unknown): string => {
    let s = "";
    try {
      s = e instanceof Error ? e.message : String(e);
    } catch {
      s = "";
    }
    return s.slice(0, 500);
  };
  /** Only what can be sent as a message, and nothing that could carry code: through JSON and back. */
  const plain = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

  /* ---------- nothing to reach outside with ---------- */

  // Names of things in a worker's scope, not text: the network, storage, other workers, and a font (which can be loaded from an address).
  // i18n-ignore
  const BLOCKED = "fetch XMLHttpRequest WebSocket WebSocketStream EventSource WebTransport RTCPeerConnection RTCDataChannel indexedDB caches CacheStorage cookieStore importScripts FontFace fonts BroadcastChannel Worker SharedWorker Notification postMessage close".split(" ");
  const hide = (name: string, value: unknown) => {
    // From wherever it is defined — the scope itself or the interfaces it inherits from — so it can't be fetched back from there.
    for (let o: object | null = scope; o && o !== Object.prototype; o = Object.getPrototypeOf(o) as object | null) {
      try {
        delete (o as Rec)[name];
      } catch {
        // Not removable there: the own property below still covers it.
      }
    }
    try {
      Object.defineProperty(scope, name, { value, writable: false, configurable: false, enumerable: false });
    } catch {
      // Already pinned by the engine.
    }
  };
  for (const name of BLOCKED) hide(name, undefined);
  // What libraries look at, and none of what reaches out (storage, locks, devices, service workers).
  hide("navigator", Object.freeze({ userAgent: "", language: "en", hardwareConcurrency: 1 }));

  /* ---------- the channel to the editor ---------- */

  let port: Port | null = null;
  const post = (message: Rec, transfer?: unknown[]) => {
    if (!port) return;
    try {
      port.postMessage(message, transfer && transfer.length ? transfer : undefined);
    } catch (e) {
      // Something in it could not be sent (a function, say): say so instead of going quiet.
      if (message.t === "result" || message.t === "ready") port.postMessage(message.t === "ready" ? { t: "failed", code: "threw", detail: text(e) } : { t: "error", id: message.id, message: text(e) });
    }
  };

  /* ---------- labelStudio.register() ---------- */

  let loaded = false;
  let registered: { def: Rec; filters: Part[]; tools: Part[] } | null = null;

  const parts = (list: unknown, what: string, check: (def: Rec) => boolean): Part[] => {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) throw new TypeError(`${what} must be an array`); // i18n-ignore
    return list.map((def: unknown) => {
      if (!isRec(def) || typeof def.id !== "string") throw new TypeError(`every entry of ${what} needs an id`); // i18n-ignore
      if (!check(def)) throw new TypeError(`${what}: "${def.id}" is missing its function`); // i18n-ignore
      return { id: def.id, def };
    });
  };

  const api = Object.freeze({
    /** The API versions this editor provides. */
    apiVersions: Object.freeze([1]),
    register: (def: unknown) => {
      if (loaded) throw new Error("labelStudio.register() must be called while the extension loads"); // i18n-ignore
      if (registered) throw new Error("labelStudio.register() was called twice"); // i18n-ignore
      if (!isRec(def)) throw new TypeError("labelStudio.register() takes one object"); // i18n-ignore
      registered = {
        def,
        filters: parts(def.filters, "filters", (f) => isFn(f.apply)),
        tools: parts(def.tools, "tools", (t) => isFn(t.onStart) || isFn(t.onMove) || isFn(t.onEnd)),
      };
    },
  });
  hide("labelStudio", api);

  const find = (kind: unknown, id: unknown): Rec => {
    const list = registered ? (kind === "tool" ? registered.tools : registered.filters) : [];
    const part = list.find((p) => p.id === id);
    if (!part) throw new Error("unknown-part");
    return part.def;
  };
  /** A filter's or tool's controls at these values: its list, or what its function makes of the values. */
  const optionsOf = (def: Rec, values: unknown): unknown => plain(isFn(def.options) ? def.options(Object.freeze({ ...(isRec(values) ? values : {}) })) : def.options);

  const describe = (): Rec => {
    const reg = registered as NonNullable<typeof registered>;
    const info = (p: Part) => ({
      id: p.id,
      name: p.def.name,
      description: p.def.description,
      options: optionsOf(p.def, {}),
      dynamic: isFn(p.def.options),
      reach: plain(p.def.reach),
      cursor: p.def.cursor,
    });
    return {
      api: reg.def.api,
      id: reg.def.id,
      name: reg.def.name,
      version: reg.def.version,
      author: reg.def.author,
      description: reg.def.description,
      filters: reg.filters.map(info),
      tools: reg.tools.map(info),
    };
  };

  const load = (source: unknown) => {
    if (loaded) return;
    let failure: string | null = null;
    try {
      // The extension's code, with `labelStudio` to hand. It runs here, in the sandbox, and nowhere else.
      // i18n-ignore
      const run = new Function("labelStudio", `${String(source)}\n//# sourceURL=extension.js`) as Fn;
      run.call(undefined, api);
    } catch (e) {
      failure = text(e) || "error";
    }
    loaded = true;
    if (failure !== null) return post({ t: "failed", code: "threw", detail: failure });
    if (!registered) return post({ t: "failed", code: "none", detail: "" });
    try {
      post({ t: "ready", manifest: plain(describe()) });
    } catch (e) {
      post({ t: "failed", code: "threw", detail: text(e) });
    }
  };

  /* ---------- the editor's calls ---------- */

  /** Requests this side has made of the editor (a stroke reading or writing pixels), waiting for their answer. */
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let requests = 0;
  const request = (stroke: unknown, op: string, args: Rec): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = (requests += 1);
      waiting.set(id, { resolve, reject });
      post({ t: "request", id, stroke, op, args });
    });

  const strokes = new Map<unknown, { def: Rec; stroke: Stroke }>();
  let lastProgress = 0;

  const methods: Record<string, (args: Rec, callId: unknown) => Promise<{ value: unknown; transfer?: unknown[] }>> = {
    options: async (args) => ({ value: optionsOf(find(args.kind, args.id), args.values) }),

    "filter.apply": async (args, callId) => {
      const def = find("filter", args.id);
      const image = args.image as Rec;
      const context = Object.freeze({
        ...(isRec(args.context) ? args.context : {}),
        /** Say how far along the filter is, 0…1: the editor shows it. */
        progress: (fraction: unknown) => {
          const now = Date.now();
          if (typeof fraction !== "number" || now - lastProgress < 50) return;
          lastProgress = now;
          post({ t: "progress", id: callId, value: fraction });
        },
      });
      const returned = await (def.apply as Fn)(image, Object.freeze({ ...(args.values as Rec) }), context);
      // Changing the picture it was given and returning nothing is fine too.
      const out = returned === undefined ? image : returned;
      const buffer = isRec(out) ? bufferOf(out.data) : null;
      if (!isRec(out) || !buffer) throw new Error("bad-picture");
      return { value: { width: out.width, height: out.height, data: out.data }, transfer: [buffer] };
    },

    "tool.start": async (args) => {
      const def = find("tool", args.id);
      const key = args.stroke;
      const stroke: Stroke = {
        tool: args.id,
        values: Object.freeze({ ...(args.values as Rec) }),
        /** The pixels being painted on: their size, and how many of them there are to a document pixel. */
        surface: Object.freeze({ ...(args.surface as Rec) }),
        color: args.color,
        /** The extension's own, for the length of the stroke. */
        state: {},
        point: args.point,
        points: [args.point],
        /** The surface's pixels in a rectangle (cut to the surface): `{ x, y, width, height, data }`. */
        read: (x: unknown, y: unknown, width: unknown, height: unknown) => request(key, "read", { x, y, width, height }),
        /** Put a picture back: one from `read`, changed, or any `{ x, y, width, height, data }` inside the surface. */
        write: (picture: unknown) => {
          const p = isRec(picture) ? picture : {};
          return request(key, "write", { x: p.x, y: p.y, width: p.width, height: p.height, data: p.data });
        },
      };
      strokes.set(key, { def, stroke });
      if (isFn(def.onStart)) await def.onStart(stroke);
      return { value: null };
    },

    "tool.move": async (args) => {
      const entry = strokes.get(args.stroke);
      if (!entry) throw new Error("unknown-stroke");
      const points = Array.isArray(args.points) ? args.points : [];
      entry.stroke.points = points;
      if (points.length) entry.stroke.point = points[points.length - 1];
      if (isFn(entry.def.onMove)) await entry.def.onMove(entry.stroke);
      return { value: null };
    },

    "tool.end": async (args) => {
      const entry = strokes.get(args.stroke);
      if (!entry) return { value: null };
      strokes.delete(args.stroke);
      entry.stroke.points = [];
      // A stroke that was called off ends without the extension's last word.
      if (args.cancelled !== true && isFn(entry.def.onEnd)) await entry.def.onEnd(entry.stroke);
      return { value: null };
    },
  };

  const call = async (m: Rec) => {
    const method = typeof m.method === "string" ? methods[m.method] : undefined;
    try {
      if (!method || !loaded || !registered) throw new Error("unknown-method");
      const out = await method(isRec(m.args) ? m.args : {}, m.id);
      post({ t: "result", id: m.id, value: out.value }, out.transfer);
    } catch (e) {
      post({ t: "error", id: m.id, message: text(e) });
    }
  };

  const onMessage = (m: unknown) => {
    if (!isRec(m)) return;
    if (m.t === "load") load(m.source);
    else if (m.t === "call") void call(m);
    else if (m.t === "reply") {
      const pending = waiting.get(m.id as number);
      if (!pending) return;
      waiting.delete(m.id as number);
      if (typeof m.error === "string") pending.reject(new Error(m.error));
      else pending.resolve(m.value);
    }
  };

  /* ---------- start ---------- */

  // What goes wrong outside a call (a timer, a promise nobody waited for) is told to the editor, not lost.
  scope.onerror = (message: unknown) => {
    post({ t: "fault", message: text(message) });
    return true;
  };
  scope.onunhandledrejection = (event: unknown) => {
    post({ t: "fault", message: text(isRec(event) ? event.reason : event) });
  };

  // The first message brings the port everything else is said over; nothing after it is listened to here.
  scope.onmessage = (event: unknown) => {
    const data = isRec(event) ? event.data : null;
    if (port || !isRec(data) || !isRec(data.port)) return;
    port = data.port as unknown as Port;
    scope.onmessage = null;
    port.onmessage = (e) => onMessage(e.data);
    // Up and listening: whoever started the sandbox waits for this before using it.
    post({ t: "hello" });
  };
};

/** The guest as the text of a worker's script. */
export const guestSource = (): string => `(${guestMain.toString()})(self);`;
