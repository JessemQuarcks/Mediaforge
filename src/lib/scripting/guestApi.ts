/**
 * The document API, as a script or an extension's command sees it: `app`,
 * its documents, their layers and groups.
 *
 * It runs inside the sandbox (see extensions/sandbox.ts), on a *copy* of the
 * documents the editor sent in. So everything here is plain and immediate —
 * `layer.x = 10`, `doc.duplicate()` — with nothing to wait for; when the
 * script ends, what the copy has become goes back to the editor, which
 * checks every field of it before any of it reaches a real document (see
 * session.ts). A script that throws, or is stopped, changes nothing.
 *
 * A project holds every document; some of them are open in tabs. A script
 * sees them all (`app.documents`) and which are open (`app.openDocuments`).
 *
 * Documents, layers and groups are the editor's own model (types.ts) as
 * plain objects: their data is their own properties, to read and to set.
 * What is listed in reference.ts — `doc.layer()`, `layer.remove()` — lives
 * on their prototypes, so it never travels with the data.
 *
 * Like the guest it is part of, `documentApi` is turned into text and
 * started in a worker: it must stand entirely on its own. No imports, no
 * helpers from outside its body, no classes.
 */

export interface GuestEnv {
  /** Ask the editor for something only it can do (play an action); resolves with its answer. */
  request: (op: string, args: Record<string, unknown>) => Promise<unknown>;
}

export interface GuestSession {
  app: Record<string, unknown>;
  /** What the documents have become, as plain data to send back. */
  outcome: () => Record<string, unknown>;
}

export const documentApi = (snapshot: Record<string, unknown>, env: GuestEnv): GuestSession => {
  type Rec = Record<string, unknown>;
  interface Item extends Rec {
    id: string;
    name: string;
  }
  interface Layer extends Item {
    type: string;
    x: number;
    y: number;
    width: number;
    height: number;
    groupId?: string;
  }
  interface Group extends Item {
    parentId?: string;
  }
  interface Doc extends Item {
    width: number;
    height: number;
    elements: Layer[];
    groups: Group[];
  }

  const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
  const isRegExp = (v: unknown): v is RegExp => Object.prototype.toString.call(v) === "[object RegExp]";
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  // Messages for whoever wrote the script, in the API's own language.
  const fail = (message: string): never => {
    throw new Error(message);
  };
  const num = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  /** Take out of a list, in place: whoever holds the list holds the same one after. */
  const drop = <T>(list: T[], gone: (item: T) => boolean): void => {
    for (let i = list.length - 1; i >= 0; i -= 1) if (gone(list[i])) list.splice(i, 1);
  };

  let made = 0;
  const newId = (): string => {
    const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
    made += 1;
    const salt = typeof c?.getRandomValues === "function" ? Array.from(c.getRandomValues(new Uint8Array(4)), (b) => b.toString(36)).join("") : "";
    return `s-${Date.now().toString(36)}-${made.toString(36)}-${salt}`;
  };

  const given = isRec(snapshot) ? snapshot : {};
  const lim = isRec(given.limits) ? given.limits : {};
  const limits = Object.freeze({ documents: num(lim.documents, 100), layers: num(lim.layers, 200), groups: num(lim.groups, 100) });
  const templates = isRec(given.templates) ? given.templates : {};
  const blank = isRec(given.blank) ? given.blank : {};

  /** Every document of the project, in order — open in a tab or not. */
  const docs: Doc[] = [];
  /** The ids of the ones that have a tab, in tab order. */
  let open: string[] = Array.isArray(given.open) ? given.open.filter((id): id is string => typeof id === "string") : [];
  let activeId = typeof given.activeId === "string" ? given.activeId : "";
  let selection: string[] = Array.isArray(given.selection) ? given.selection.filter((id): id is string => typeof id === "string") : [];
  const printIn = isRec(given.print) ? given.print : {};
  const print = { startNumber: num(printIn.startNumber, 1), count: num(printIn.count, 1), gap: num(printIn.gap, 0) };
  /** Where each document made here came from, for the editor to fit its type by: new id → the original's, and layer ids likewise. */
  const origins: Record<string, { design: string; layers: Record<string, string> }> = {};
  /** The document a layer or group is in. */
  const owner = new WeakMap<object, Doc>();

  const docOf = (item: object): Doc => owner.get(item) ?? fail("This layer is no longer in a document."); // i18n-ignore
  const inDoc = (doc: Doc, item: unknown): boolean => isRec(item) && owner.get(item) === doc && (doc.elements.includes(item as Layer) || doc.groups.includes(item as Group));

  /** The methods of a kind of object, as a prototype: there to call, never part of the data. */
  const prototypeOf = <T extends object>(members: T): T => {
    const proto = {};
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(members))) Object.defineProperty(proto, name, { ...descriptor, enumerable: false, configurable: false });
    return Object.freeze(proto) as T;
  };

  /** The ids of layers and groups given as themselves or by id. */
  const idsOf = (items: unknown): string[] => {
    const list = Array.isArray(items) ? items : items === undefined || items === null ? [] : [items];
    return list.map((item) => (typeof item === "string" ? item : isRec(item) && typeof item.id === "string" ? item.id : "")).filter(Boolean);
  };

  /** The group a layer is in, and the groups that one is in, innermost first. */
  const chain = (doc: Doc, groupId: unknown): string[] => {
    const out: string[] = [];
    let id = typeof groupId === "string" ? groupId : "";
    while (id && !out.includes(id)) {
      const group = doc.groups.find((g) => g.id === id);
      if (!group) break;
      out.push(id);
      id = typeof group.parentId === "string" ? group.parentId : "";
    }
    return out;
  };

  const matches = (layer: Layer, query: unknown): boolean => {
    if (typeof query === "function") return !!(query as (layer: Layer) => unknown)(layer);
    if (typeof query === "string") return layer.name === query;
    if (isRegExp(query)) return query.test(String(layer.name));
    if (!isRec(query)) return true;
    const test = (value: unknown, wanted: unknown) => (isRegExp(wanted) ? wanted.test(String(value ?? "")) : Array.isArray(wanted) ? wanted.includes(value) : value === wanted);
    if (query.type !== undefined && !test(layer.type, query.type)) return false;
    if (query.name !== undefined && !test(layer.name, query.name)) return false;
    if (query.text !== undefined && !test(layer.text, query.text)) return false;
    if (query.visible !== undefined && (layer.visible !== false) !== !!query.visible) return false;
    if (query.group !== undefined) {
      const doc = docOf(layer);
      const wanted = query.group;
      const groups = chain(doc, layer.groupId);
      if (wanted === null) return groups.length === 0;
      const id = typeof wanted === "string" ? (doc.groups.find((g) => g.name === wanted)?.id ?? wanted) : isRec(wanted) ? wanted.id : "";
      if (!groups.includes(id as string)) return false;
    }
    return true;
  };

  /** Set properties of a layer, group or document: an object within (typography, border) takes the new fields and keeps its others. */
  const assign = (target: Rec, patch: unknown, what: string): void => {
    if (!isRec(patch)) fail(`${what}.set() takes an object of properties`); // i18n-ignore
    for (const [key, value] of Object.entries(patch as Rec)) {
      if (key === "id" || key === "type") {
        if (value !== target[key]) fail(`${what}.set(): "${key}" can't be changed`); // i18n-ignore
        continue;
      }
      if (value === undefined) delete target[key];
      else if (isRec(value) && isRec(target[key])) target[key] = { ...(target[key] as Rec), ...clone(value) };
      else target[key] = isRec(value) || Array.isArray(value) ? clone(value) : value;
    }
  };

  /* ------------------------------------------------------------------ layers */

  const layerProto = prototypeOf<ThisType<Layer> & Rec>({ // NOSONAR: ThisType only works in an intersection
    /** The document this layer is in. */
    get document() {
      return docOf(this);
    },
    /** The group it is in, or null. */
    get group() {
      const doc = docOf(this);
      return doc.groups.find((g) => g.id === this.groupId) ?? null;
    },
    /** Its place in the stack: 0 is the bottom. */
    get index() {
      return docOf(this).elements.indexOf(this);
    },
    set(patch: unknown) {
      assign(this, patch, "layer"); // i18n-ignore
      return this;
    },
    remove() {
      const doc = docOf(this);
      const at = doc.elements.indexOf(this);
      if (at >= 0) doc.elements.splice(at, 1);
      owner.delete(this);
      selection = selection.filter((id) => id !== this.id);
    },
    duplicate(name?: unknown) {
      const doc = docOf(this);
      if (doc.elements.length >= limits.layers) fail(`"${doc.name}" already has ${limits.layers} layers, the most a document holds`); // i18n-ignore
      const copy = clone(this) as Layer;
      copy.id = newId();
      copy.name = typeof name === "string" ? name : `${this.name} copy`; // i18n-ignore
      doc.elements.splice(doc.elements.indexOf(this) + 1, 0, copy);
      adoptLayer(doc, copy);
      return copy;
    },
    moveTo(index: unknown) {
      const doc = docOf(this);
      const from = doc.elements.indexOf(this);
      if (from < 0) return this;
      doc.elements.splice(from, 1);
      doc.elements.splice(Math.min(Math.max(Math.round(num(index, 0)), 0), doc.elements.length), 0, this);
      return this;
    },
    bringToFront() {
      return (this.moveTo as (index: number) => Layer)(docOf(this).elements.length);
    },
    sendToBack() {
      return (this.moveTo as (index: number) => Layer)(0);
    },
    moveToGroup(group: unknown) {
      const doc = docOf(this);
      if (group === null || group === undefined) delete this.groupId;
      else if (inDoc(doc, group) && doc.groups.includes(group as Group)) this.groupId = (group as Group).id;
      else fail("layer.moveToGroup(): that group is not in the layer's document"); // i18n-ignore
      return this;
    },
  });

  const adoptLayer = (doc: Doc, layer: Layer): void => {
    if (Object.getPrototypeOf(layer) !== layerProto) Object.setPrototypeOf(layer, layerProto);
    if (typeof layer.id !== "string" || !layer.id) layer.id = newId();
    owner.set(layer, doc);
  };

  /* ------------------------------------------------------------------ groups */

  const groupProto = prototypeOf<ThisType<Group> & Rec>({ // NOSONAR: ThisType only works in an intersection
    get document() {
      return docOf(this);
    },
    /** The group this one is in, or null. */
    get parent() {
      return docOf(this).groups.find((g) => g.id === this.parentId) ?? null;
    },
    /** Every layer in the group, and in the groups inside it, bottom to top. */
    get layers() {
      const doc = docOf(this);
      return doc.elements.filter((e) => chain(doc, e.groupId).includes(this.id));
    },
    set(patch: unknown) {
      assign(this, patch, "group"); // i18n-ignore
      return this;
    },
    /** Take the group away and leave its layers where they are, in the group above (or none). */
    ungroup() {
      const doc = docOf(this);
      for (const layer of doc.elements) {
        if (layer.groupId !== this.id) continue;
        if (this.parentId) layer.groupId = this.parentId;
        else delete layer.groupId;
      }
      for (const group of doc.groups) {
        if (group.parentId !== this.id) continue;
        if (this.parentId) group.parentId = this.parentId;
        else delete group.parentId;
      }
      doc.groups.splice(doc.groups.indexOf(this), 1);
      owner.delete(this);
      selection = selection.filter((id) => id !== this.id);
    },
    /** Delete the group and everything in it. */
    remove() {
      const doc = docOf(this);
      const inside = new Set(doc.groups.filter((g) => g === this || chain(doc, g.parentId).includes(this.id)).map((g) => g.id));
      const gone = new Set<string>(inside);
      for (const layer of doc.elements) if (typeof layer.groupId === "string" && inside.has(layer.groupId)) gone.add(layer.id);
      drop(doc.elements, (e) => gone.has(e.id));
      drop(doc.groups, (g) => inside.has(g.id));
      selection = selection.filter((id) => !gone.has(id));
    },
  });

  const adoptGroup = (doc: Doc, group: Group): void => {
    if (Object.getPrototypeOf(group) !== groupProto) Object.setPrototypeOf(group, groupProto);
    if (typeof group.id !== "string" || !group.id) group.id = newId();
    owner.set(group, doc);
  };

  /** Everything in a document made its own: lists that are lists, and the layers and groups in them known as its. */
  const adopt = (doc: Doc): Doc => {
    if (!Array.isArray(doc.elements)) doc.elements = [];
    if (!Array.isArray(doc.groups)) doc.groups = [];
    // Anything put in the lists that is no layer or group goes; the lists stay the same lists.
    drop(doc.elements, (e) => !isRec(e));
    drop(doc.groups, (g) => !isRec(g));
    for (const layer of doc.elements) adoptLayer(doc, layer);
    for (const group of doc.groups) adoptGroup(doc, group);
    return doc;
  };

  /* ------------------------------------------------------------------ documents */

  /** What names a layer or holds its words: never an id, whatever it says. */
  const WORDS = new Set(["name", "text", "value", "prefix", "suffix", "src", "fontFamily"]);
  /** Every mention of an id in `node` — as a value or as a key — swapped for its new one. */
  const reId = (node: unknown, ids: Map<string, string>): void => {
    if (Array.isArray(node)) {
      node.forEach((value, i) => {
        if (typeof value === "string") {
          if (ids.has(value)) node[i] = ids.get(value);
        } else reId(value, ids);
      });
    } else if (isRec(node)) {
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (typeof value === "string") {
          if (!WORDS.has(key) && ids.has(value)) node[key] = ids.get(value);
        } else reId(value, ids);
        const renamed = ids.get(key);
        if (renamed !== undefined) {
          node[renamed] = node[key];
          delete node[key];
        }
      }
    }
  };

  const data = (doc: Doc): Rec => {
    const out = clone(doc) as Rec;
    if (Array.isArray(out.groups) && out.groups.length === 0) delete out.groups;
    return out;
  };

  const place = (doc: Doc, type: string, props: unknown): Layer => {
    const template = templates[type];
    if (!isRec(template)) fail(`doc.add(): a script can add ${Object.keys(templates).join(", ")} layers, not "${type}"`); // i18n-ignore
    if (doc.elements.length >= limits.layers) fail(`"${doc.name}" already has ${limits.layers} layers, the most a document holds`); // i18n-ignore
    const layer = clone(template) as Layer;
    layer.id = newId();
    layer.width = Math.min(num(layer.width, 10), doc.width);
    layer.height = Math.min(num(layer.height, 10), doc.height);
    if (props !== undefined && props !== null) assign(layer, props, "layer"); // i18n-ignore
    // In the middle, at the size it was given: where the editor puts a new layer. A place it was given stands.
    const given = isRec(props) ? props : {};
    if (given.x === undefined) layer.x = Math.max(0, (doc.width - num(layer.width, 0)) / 2);
    if (given.y === undefined) layer.y = Math.max(0, (doc.height - num(layer.height, 0)) / 2);
    doc.elements.push(layer);
    adoptLayer(doc, layer);
    return layer;
  };

  const docProto = prototypeOf<ThisType<Doc> & Rec>({ // NOSONAR: ThisType only works in an intersection
    /** The layers, bottom to top: the document's own list (`doc.elements`). */
    get layers() {
      return adopt(this).elements;
    },
    /** Its place among the documents. */
    get index() {
      return docs.indexOf(this);
    },
    get isActive() {
      return this.id === activeId;
    },
    /** Whether it has a tab. A document without one is still in the project (it shows on Home). */
    get isOpen() {
      return open.includes(this.id);
    },
    /** Give it a tab, at the end of them. */
    openTab() {
      if (!docs.includes(this)) fail("doc.openTab(): this document was deleted"); // i18n-ignore
      if (!open.includes(this.id)) open.push(this.id);
      return this;
    },
    /** Take its tab away; the document stays in the project. The one on the canvas keeps its tab. */
    closeTab() {
      if (this.id === activeId) fail("doc.closeTab(): the document on the canvas keeps its tab: activate another first"); // i18n-ignore
      open = open.filter((id) => id !== this.id);
      return this;
    },
    /** The topmost layer of that name (or with that id); null when there is none. */
    layer(name: unknown) {
      const all = [...adopt(this).elements].reverse();
      if (isRegExp(name)) return all.find((e) => name.test(String(e.name))) ?? null;
      const wanted = String(name);
      return all.find((e) => e.name === wanted) ?? all.find((e) => String(e.name).toLowerCase() === wanted.toLowerCase()) ?? all.find((e) => e.id === wanted) ?? null;
    },
    /** The layers a query fits, bottom to top. */
    find(query: unknown) {
      return adopt(this).elements.filter((e) => matches(e, query));
    },
    /** The group of that name (or with that id); null when there is none. */
    groupNamed(name: unknown) {
      const wanted = String(name);
      const all = adopt(this).groups;
      return all.find((g) => g.name === wanted) ?? all.find((g) => String(g.name).toLowerCase() === wanted.toLowerCase()) ?? all.find((g) => g.id === wanted) ?? null;
    },
    set(patch: unknown) {
      assign(this, patch, "doc"); // i18n-ignore
      return this;
    },
    add(type: unknown, props?: unknown) {
      return place(adopt(this), String(type), props);
    },
    addText(text: unknown, props?: unknown) {
      const layer = place(adopt(this), "text", props);
      layer.text = String(text ?? "");
      if (!isRec(props) || props.name === undefined) layer.name = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || layer.name;
      return layer;
    },
    addShape(shape: unknown, props?: unknown) {
      const layer = place(adopt(this), "shape", props);
      if (typeof shape === "string" && shape !== "rectangle") layer.shape = shape;
      return layer;
    },
    addImage(src: unknown, props?: unknown) {
      const layer = place(adopt(this), "image", props);
      layer.src = String(src ?? "");
      return layer;
    },
    /** Delete a layer or a group (with everything in it) of this document. */
    remove(item: unknown) {
      if (!inDoc(adopt(this), item)) fail("doc.remove(): that layer or group is not in this document"); // i18n-ignore
      ((item as Rec).remove as () => void)();
    },
    /** Put layers in a new group. They must be in this document. */
    group(layers: unknown, name?: unknown) {
      const doc = adopt(this);
      const members = (Array.isArray(layers) ? layers : [layers]).filter((l): l is Layer => inDoc(doc, l) && doc.elements.includes(l as Layer));
      if (members.length === 0) fail("doc.group(): give it the layers to group"); // i18n-ignore
      if (doc.groups.length >= limits.groups) fail(`"${doc.name}" already has ${limits.groups} groups, the most a document holds`); // i18n-ignore
      const group = { id: newId(), name: typeof name === "string" && name ? name : "Group", visible: true, collapsed: false } as unknown as Group; // i18n-ignore
      // Inside the group they were all in already, if there is one.
      const parents = new Set(members.map((l) => l.groupId ?? ""));
      const parent = parents.size === 1 ? [...parents][0] : "";
      if (parent) group.parentId = parent;
      doc.groups.push(group);
      adoptGroup(doc, group);
      for (const layer of members) layer.groupId = group.id;
      return group;
    },
    /** A copy of the document, after it in the tabs. */
    duplicate(name?: unknown) {
      if (docs.length >= limits.documents) fail(`A project holds ${limits.documents} documents: there is no room for another`); // i18n-ignore
      const copy = data(adopt(this)) as unknown as Doc;
      const ids = new Map<string, string>();
      for (const layer of this.elements) ids.set(layer.id, newId());
      reId(copy, ids);
      copy.id = newId();
      copy.name = typeof name === "string" && name ? name : `${this.name} copy`; // i18n-ignore
      // A copy stands alone: its own document, edited from now.
      delete copy.artboard;
      delete copy.updatedAt;
      const from = origins[this.id];
      const layers: Record<string, string> = {};
      for (const [old, fresh] of ids) layers[fresh] = from ? (from.layers[old] ?? old) : old;
      origins[copy.id] = { design: from ? from.design : this.id, layers };
      Object.setPrototypeOf(copy, docProto);
      adopt(copy);
      docs.splice(docs.indexOf(this) + 1, 0, copy);
      // A new document has a tab, beside the one it was copied from.
      const tab = open.indexOf(this.id);
      open.splice(tab < 0 ? open.length : tab + 1, 0, copy.id);
      return copy;
    },
    /** Delete the document: it is gone from the project, not just from the tabs. The last one can't be. */
    delete() {
      const at = docs.indexOf(this);
      if (at < 0) return;
      if (docs.length <= 1) fail("doc.delete(): a project keeps at least one document"); // i18n-ignore
      docs.splice(at, 1);
      open = open.filter((id) => id !== this.id);
      if (activeId === this.id) {
        // The tab beside it takes the canvas; with none, the document beside it.
        activeId = open[0] ?? docs[Math.min(at, docs.length - 1)].id;
        if (!open.includes(activeId)) open.push(activeId);
        selection = [];
      }
    },
    /** Make it the document on the canvas (opening its tab). */
    activate() {
      if (!docs.includes(this)) fail("doc.activate(): this document was deleted"); // i18n-ignore
      if (activeId !== this.id) selection = [];
      activeId = this.id;
      if (!open.includes(this.id)) open.push(this.id);
      return this;
    },
    /**
     * Play one of the editor's actions on this document. The editor does it
     * (pixels are its work), so this is the one thing here to `await`.
     * Layers held from before are stale afterwards: ask the document again.
     */
    async play(action: unknown, options?: unknown) {
      const doc = adopt(this);
      if (!docs.includes(doc)) fail("doc.play(): this document was deleted"); // i18n-ignore
      const select = isRec(options) && options.select !== undefined ? idsOf(options.select) : doc.id === activeId ? selection : [];
      const answer = await env.request("play", { action: String(action), design: data(doc), selection: select });
      if (!isRec(answer) || !isRec(answer.design)) fail("doc.play(): the editor gave no document back"); // i18n-ignore
      const next = (answer as Rec).design as Rec;
      for (const key of Object.keys(doc)) delete doc[key];
      Object.assign(doc, next);
      adopt(doc);
      if (doc.id === activeId) selection = idsOf((answer as Rec).selection);
    },
  });

  for (const raw of Array.isArray(given.designs) ? given.designs : []) {
    if (!isRec(raw) || typeof raw.id !== "string") continue;
    Object.setPrototypeOf(raw, docProto);
    docs.push(adopt(raw as unknown as Doc));
  }
  if (!docs.some((d) => d.id === activeId)) activeId = docs[0]?.id ?? "";
  open = open.filter((id) => docs.some((d) => d.id === id));
  if (activeId && !open.includes(activeId)) open.push(activeId);

  /* ------------------------------------------------------------------ app */

  const batchIn = isRec(given.batch) ? given.batch : null;
  const actions = Object.freeze((Array.isArray(given.actions) ? given.actions : []).filter((a): a is string => typeof a === "string"));

  const app = Object.freeze({
    /** The API version this editor speaks. */
    apiVersion: 2,
    limits,
    /** Every document of the project, open in a tab or not. A new list each time: adding to it adds nothing. */
    get documents() {
      return [...docs];
    },
    /** The documents that have a tab, in tab order. */
    get openDocuments() {
      return open.map((id) => docs.find((d) => d.id === id)).filter(Boolean);
    },
    get activeDocument() {
      return docs.find((d) => d.id === activeId) ?? docs[0];
    },
    set activeDocument(doc: unknown) {
      if (!isRec(doc) || !docs.includes(doc as Doc)) fail("app.activeDocument: that is not a document of this project"); // i18n-ignore
      ((doc as Rec).activate as () => void)();
    },
    /** The document of that name (or with that id); null when there is none. */
    document(name: unknown) {
      const wanted = String(name);
      return docs.find((d) => d.name === wanted) ?? docs.find((d) => String(d.name).toLowerCase() === wanted.toLowerCase()) ?? docs.find((d) => d.id === wanted) ?? null;
    },
    /** A new, empty document, with a tab at the end of them. */
    createDocument(options?: unknown) {
      if (docs.length >= limits.documents) fail(`A project holds ${limits.documents} documents: there is no room for another`); // i18n-ignore
      const doc = clone(blank) as unknown as Doc;
      doc.id = newId();
      doc.elements = [];
      doc.groups = [];
      Object.setPrototypeOf(doc, docProto);
      adopt(doc);
      if (options !== undefined && options !== null) assign(doc, options, "doc"); // i18n-ignore
      docs.push(doc);
      open.push(doc.id);
      return doc;
    },
    /** Put a document at another place among the project's documents. */
    moveDocument(doc: unknown, index: unknown) {
      const from = docs.indexOf(doc as Doc);
      if (from < 0) fail("app.moveDocument(): that is not a document of this project"); // i18n-ignore
      docs.splice(from, 1);
      docs.splice(Math.min(Math.max(Math.round(num(index, 0)), 0), docs.length), 0, doc as Doc);
    },
    /** The layers and groups selected in the active document. Set it to select others. */
    get selection() {
      const doc = docs.find((d) => d.id === activeId);
      if (!doc) return [];
      adopt(doc);
      return selection.map((id) => doc.elements.find((e) => e.id === id) ?? doc.groups.find((g) => g.id === id)).filter(Boolean);
    },
    set selection(items: unknown) {
      selection = idsOf(items);
    },
    /** The print run: `startNumber`, `count`, `gap` (mm). Set its fields. */
    print,
    /** The names of the actions `doc.play()` can play. */
    actions,
    /** In a batch: which picture this is. Null anywhere else. */
    batch: batchIn ? Object.freeze({ index: num(batchIn.index, 0), count: num(batchIn.count, 1), fileName: String(batchIn.fileName ?? "") }) : null,
    /** An id no layer, group or document has. */
    newId,
  });

  return {
    app,
    outcome: () => ({ designs: docs.map((d) => data(adopt(d))), activeId, open: [...open], print: { ...print }, selection: [...selection], origins }),
  };
};
