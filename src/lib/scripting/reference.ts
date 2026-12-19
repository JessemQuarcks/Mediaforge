/**
 * The scripting API, written down: every name a script or an extension's
 * command can use on `app`, a document, a layer or a group, with what it
 * takes, what it gives and what it is for. The console shows this list, and
 * a test holds it to the API itself (guestApi.ts) and to the published
 * types (examples/extensions/label-studio-extension.d.ts) — a name in one
 * and not the others fails the build, so the three can't drift apart.
 */

export type ReferenceOwner = "app" | "Document" | "Layer" | "Group" | "console" | "labelStudio";

export interface ReferenceEntry {
  owner: ReferenceOwner;
  /** The member's name, as it is on the object. */
  name: string;
  /** How it is written: `doc.duplicate(name?) → Document`. */
  signature: string;
  description: string;
}

// i18n-ignore: the reference is written in the API's own language, like the API.
const TABLE = `
app | documents | app.documents → Document[] | Every document of the project, open in a tab or not. A new list each time: adding to it adds nothing.
app | openDocuments | app.openDocuments → Document[] | The documents that have a tab, in tab order.
app | activeDocument | app.activeDocument → Document | The document on the canvas. Set it to switch to another.
app | document | app.document(name) → Document or null | The document of that name (or with that id).
app | createDocument | app.createDocument({ name, width, height, background }?) → Document | A new, empty document, with a tab at the end of them. Sizes are millimetres.
app | moveDocument | app.moveDocument(doc, index) | Put a document at another place among the project's documents.
app | selection | app.selection → (Layer or Group)[] | What is selected in the active document. Set it to select other layers or groups.
app | print | app.print → { startNumber, count, gap } | The print run. Set its fields; gap is millimetres.
app | actions | app.actions → string[] | The names of the actions doc.play() can play.
app | batch | app.batch → { index, count, fileName } or null | In a batch: which picture this is (index from 0). Null anywhere else.
app | limits | app.limits → { documents, layers, groups } | The most a project and a document hold.
app | newId | app.newId() → string | An id no layer, group or document has.
app | apiVersion | app.apiVersion → number | The API version this editor speaks.
Document | layers | doc.layers → Layer[] | The layers, bottom to top. It is the document's own list (doc.elements).
Document | index | doc.index → number | Its place among the documents, from 0.
Document | isActive | doc.isActive → boolean | Whether it is the document on the canvas.
Document | isOpen | doc.isOpen → boolean | Whether it has a tab. A document without one is still in the project (it shows on Home).
Document | openTab | doc.openTab() → Document | Give it a tab, at the end of them.
Document | closeTab | doc.closeTab() → Document | Take its tab away; the document stays in the project. The one on the canvas keeps its tab.
Document | layer | doc.layer(name) → Layer or null | The topmost layer of that name (a string, a RegExp, or an id).
Document | find | doc.find(query) → Layer[] | The layers a query fits: a function, a name, a RegExp, or { type, name, text, visible, group }.
Document | groupNamed | doc.groupNamed(name) → Group or null | The group of that name (or with that id). The groups themselves are doc.groups.
Document | set | doc.set({ name, width, height, background, … }) → Document | Set several properties at once. They can also be set one by one: doc.name = "…".
Document | add | doc.add(type, props?) → Layer | A new layer on top, in the middle: "text", "number", "shape", "image" or "barcode", as the editor makes it, then props.
Document | addText | doc.addText(text, props?) → Layer | A new text layer saying text.
Document | addShape | doc.addShape(shape, props?) → Layer | A new shape layer: "rectangle", "ellipse", "triangle", "polygon", "star", "line", …
Document | addImage | doc.addImage(src, props?) → Layer | A new image layer showing src (an address, or a data: URL).
Document | remove | doc.remove(layerOrGroup) | Delete a layer, or a group with everything in it.
Document | group | doc.group(layers, name?) → Group | Put layers of this document in a new group.
Document | duplicate | doc.duplicate(name?) → Document | A copy of the document, in a tab beside it, with layer ids of its own.
Document | delete | doc.delete() | Delete the document from the project (not just its tab). The last one can't be deleted.
Document | activate | doc.activate() → Document | Make it the document on the canvas, opening its tab.
Document | play | await doc.play(actionName, { select }?) | Play one of the editor's actions on the document. The one call to await; layers held from before are stale after it.
Layer | document | layer.document → Document | The document the layer is in.
Layer | group | layer.group → Group or null | The group it is in.
Layer | index | layer.index → number | Its place in the stack: 0 is the bottom.
Layer | set | layer.set(props) → Layer | Set several properties at once; an object within (typography, border) keeps its other fields.
Layer | remove | layer.remove() | Delete the layer.
Layer | duplicate | layer.duplicate(name?) → Layer | A copy, just above it.
Layer | moveTo | layer.moveTo(index) → Layer | Put it at another place in the stack.
Layer | bringToFront | layer.bringToFront() → Layer | Put it on top of every other layer.
Layer | sendToBack | layer.sendToBack() → Layer | Put it beneath every other layer.
Layer | moveToGroup | layer.moveToGroup(groupOrNull) → Layer | Put it in a group of its document, or (null) in none.
Group | document | group.document → Document | The document the group is in.
Group | parent | group.parent → Group or null | The group this one is in.
Group | layers | group.layers → Layer[] | Every layer in it and in the groups inside it, bottom to top.
Group | set | group.set({ name, visible, collapsed }) → Group | Set several properties at once.
Group | ungroup | group.ungroup() | Take the group away and leave its layers where they are.
Group | remove | group.remove() | Delete the group and everything in it.
console | log | console.log(…values) | Print to the console's output. Also info, debug, warn and error.
console | info | console.info(…values) | Print, as information.
console | debug | console.debug(…values) | Print, as log does.
console | warn | console.warn(…values) | Print, as a warning.
console | error | console.error(…values) | Print, as an error. (It does not stop the script: throw for that.)
labelStudio | apiVersions | labelStudio.apiVersions → number[] | The API versions this editor provides.
labelStudio | app | labelStudio.app → app | The same app, for code that isn't handed it. Only there while a script or command runs.
labelStudio | register | labelStudio.register(extension) | For extension files (Edit ▸ Extensions…), not scripts: declares filters, tools and commands.
`;

/** The API, entry by entry, in the order it is shown. */
export const API_REFERENCE: readonly ReferenceEntry[] = TABLE.trim()
  .split("\n")
  .map((line) => {
    const [owner, name, signature, description] = line.split(" | ").map((part) => part.trim());
    return { owner: owner as ReferenceOwner, name, signature, description };
  });

export const REFERENCE_OWNERS: readonly ReferenceOwner[] = ["app", "Document", "Layer", "Group", "console", "labelStudio"];
