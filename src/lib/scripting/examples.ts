/**
 * Scripts that come with the editor: starting points, shown in the console
 * beside the user's own. Each is a whole script — the text of an async
 * function's body, with `app` and `console` to hand.
 */
import { tr } from "../../i18n";

export interface ExampleScript {
  id: string;
  name: string;
  /** One line on what it does. */
  about: string;
  source: string;
}

// i18n-ignore: code.
const VARIANTS = `// One label per flavour, from the open one.
// Edit the list, and the layer names to match your design.
const flavours = [
  { name: "Lime",   colour: "#7ac143" },
  { name: "Lemon",  colour: "#f4d03f" },
  { name: "Orange", colour: "#f39c12" },
];

const base = app.activeDocument;
for (const [i, flavour] of flavours.entries()) {
  const doc = base.duplicate(\`\${base.name} – \${flavour.name}\`);

  // The layer called "Title" says the flavour…
  const title = doc.layer("Title");
  if (title) title.text = flavour.name.toUpperCase();

  // …every shape called "Band" takes its colour…
  for (const band of doc.find({ type: "shape", name: /^band/i })) band.fill = flavour.colour;

  // …and logic an action can't hold: every other label is flipped light on dark.
  if (i % 2 === 1) doc.background = "#222222";
}

console.log(\`Made \${flavours.length} labels from "\${base.name}".\`);
`;

// i18n-ignore: code.
const RENAME = `// Rename layers from a pattern, in every document that is open in a tab:
// "shape 01", "shape 02", "text 01"… counted per kind, top to bottom.
// (app.documents would reach the whole project, tabs or no tabs.)
let renamed = 0;
for (const doc of app.openDocuments) {
  const counts = {};
  for (const layer of [...doc.layers].reverse()) {
    // Layers already named by hand (anything not "Text", "Shape 3"…) are left alone.
    if (!/^(text|shape|image|rectangle|ellipse|layer)( \\d+)?( copy)*$/i.test(layer.name)) continue;
    counts[layer.type] = (counts[layer.type] ?? 0) + 1;
    layer.name = \`\${layer.type} \${String(counts[layer.type]).padStart(2, "0")}\`;
    renamed += 1;
  }
}
console.log(\`Renamed \${renamed} layers in \${app.openDocuments.length} documents.\`);
`;

// i18n-ignore: code.
const BATCH = `// A batch post-process: pick it in File ▸ Batch process… ▸ "Then run script".
// It runs on every picture, after the action: here, a caption with the file's
// name and its place in the batch, in the bottom-left corner.
const doc = app.activeDocument;
const which = app.batch ? \`\${app.batch.fileName} · \${app.batch.index + 1}/\${app.batch.count}\` : doc.name;

const size = doc.height * 0.045;                       // the type's height: 4.5 % of the picture's, in millimetres
doc.addText(which, {
  name: "Caption",
  textMode: "point",                                   // never wraps: its box follows the words
  x: size, y: doc.height - size * 2.4,
  typography: { fontSize: size * 2.83, color: "#ffffff", align: "left" },   // 1 mm is 2.83 pt
});

// Wide pictures only: a thin white frame.
if (doc.width > doc.height * 1.2) {
  doc.addShape("rectangle", {
    name: "Frame", x: 0, y: 0, width: doc.width, height: doc.height,
    fill: "none", border: { style: "solid", width: doc.height * 0.01, color: "#ffffff", radius: 0 },
  });
}
`;

export const EXAMPLE_SCRIPTS: readonly ExampleScript[] = [
  { id: "example.variants", get name() { return tr("scripting.examples.variantLabels"); }, get about() { return tr("scripting.examples.oneLabelPerFlavourFromThe"); }, source: VARIANTS },
  { id: "example.rename", get name() { return tr("scripting.examples.renameLayersFromAPattern"); }, get about() { return tr("scripting.examples.numbersTheLayersOfEveryDocument"); }, source: RENAME },
  { id: "example.batch", get name() { return tr("scripting.examples.batchCaptionAndFrame"); }, get about() { return tr("scripting.examples.aBatchPostProcessACaption"); }, source: BATCH },
];
