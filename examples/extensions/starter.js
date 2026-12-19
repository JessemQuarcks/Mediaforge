/// <reference path="./label-studio-extension.d.ts" />
/*
 * A starter extension for Label Studio: two filters, a tool and a command.
 *
 * Add it in Edit ▸ Extensions… (Add extension…, or drop this file there).
 * Its filters then appear under Filter ▸ Extensions, its tool in the
 * Extension slot of the tool strip, and its command under File ▸ Scripts.
 *
 * An extension is one JavaScript file that calls labelStudio.register() once,
 * while it loads. It runs in a sandbox: a worker with no page, no network and
 * no storage. Everything it knows of the editor is what it is handed —
 * pictures and option values for a filter or a tool, a copy of the documents
 * for a command — and everything it can do is hand them back, to be checked.
 * Types for all of this are in label-studio-extension.d.ts, beside this file.
 */

/** "#rrggbb" → [r, g, b]. */
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Average each block × block square of a picture, in place. */
const pixelate = (picture, block) => {
  const { width, height, data } = picture;
  for (let by = 0; by < height; by += block) {
    for (let bx = 0; bx < width; bx += block) {
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (let y = by; y < Math.min(by + block, height); y += 1) {
        for (let x = bx; x < Math.min(bx + block, width); x += 1) {
          const i = (y * width + x) * 4;
          const a = data[i + 3];
          // Colours are averaged by how opaque they are, so see-through pixels don't darken the block.
          sum[0] += data[i] * a;
          sum[1] += data[i + 1] * a;
          sum[2] += data[i + 2] * a;
          sum[3] += a;
          n += 1;
        }
      }
      const a = sum[3] / n;
      const colour = sum[3] > 0 ? [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]] : [0, 0, 0];
      for (let y = by; y < Math.min(by + block, height); y += 1) {
        for (let x = bx; x < Math.min(bx + block, width); x += 1) {
          const i = (y * width + x) * 4;
          data[i] = colour[0];
          data[i + 1] = colour[1];
          data[i + 2] = colour[2];
          data[i + 3] = a;
        }
      }
    }
  }
};

labelStudio.register({
  // The version of the extension API this file was written for. The editor refuses, by name, a version it doesn't provide.
  // (2 is the version with commands; a file with only filters and tools can say 1.)
  api: 2,
  // Lower-case letters, digits, dots, dashes and underscores. Adding a file with the same id again replaces this one.
  id: "example.starter",
  name: "Starter kit",
  version: "1.0.0",
  author: "Label Studio",
  description: "Duotone and Pixelate filters, a brush that pixelates what it is dragged over, and a command that numbers layers.",

  /*
   * Commands work on the documents rather than on pixels, through `app` — the same object a script in
   * File ▸ Scripts ▸ Script console… is handed, so anything worked out there can be moved here as it is.
   * `app` is a copy: what the command makes of it becomes the documents, as one undo step, when run()
   * returns; if it throws, nothing changes.
   */
  commands: [
    {
      id: "number-layers",
      name: "Number layers by kind",
      description: "Renames the layers of the open document: shape 01, shape 02, text 01…",
      options: [{ type: "toggle", id: "all", label: "Every open document, not just this one", default: false }],
      run(app, values) {
        let renamed = 0;
        for (const doc of values.all ? app.openDocuments : [app.activeDocument]) {
          const counts = {};
          for (const layer of [...doc.layers].reverse()) {
            counts[layer.type] = (counts[layer.type] ?? 0) + 1;
            layer.name = `${layer.type} ${String(counts[layer.type]).padStart(2, "0")}`;
            renamed += 1;
          }
        }
        console.log(`Renamed ${renamed} layers.`); // shown in the script console's output
        return renamed;
      },
    },
  ],

  filters: [
    {
      id: "duotone",
      name: "Duotone",
      description: "Maps dark tones to one colour and light tones to another.",
      // The options, as a list of controls. The editor draws them; their values arrive in apply().
      options: [
        { type: "color", id: "shadows", label: "Shadows", default: "#1b1f3b" },
        { type: "color", id: "highlights", label: "Highlights", default: "#ffd166" },
        { type: "slider", id: "amount", label: "Amount", min: 0, max: 100, default: 100, unit: "%" },
      ],
      /**
       * image:   { width, height, data } — RGBA bytes, straight alpha, row by row. A copy: change it freely.
       * values:  { shadows, highlights, amount } — already fitted to the controls above.
       * context: { scale, margin, preview, progress(fraction) }
       * Return the picture (this one, or a new one of the same size). May be async.
       */
      apply(image, values, context) {
        const dark = rgb(values.shadows);
        const light = rgb(values.highlights);
        const k = values.amount / 100;
        const d = image.data;
        for (let i = 0; i < d.length; i += 4) {
          const t = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
          for (let c = 0; c < 3; c += 1) {
            const duo = dark[c] + (light[c] - dark[c]) * t;
            d[i + c] = d[i + c] + (duo - d[i + c]) * k;
          }
          // Tell the editor how far along this is, now and then: it shows in the progress indicator.
          if (i % 400000 === 0) context.progress(i / d.length);
        }
        return image;
      },
    },

    {
      id: "pixelate",
      name: "Pixelate",
      description: "Averages the picture into square blocks.",
      // Options can also be a function of the current values: here "Soften edges" only shows for large blocks.
      options: (values) => {
        /** @type {LabelStudio.Control[]} */
        const controls = [{ type: "slider", id: "block", label: "Block size", min: 2, max: 64, step: 1, default: 8, unit: "px" }];
        if (values.block >= 16) controls.push({ type: "toggle", id: "soften", label: "Soften edges", default: false });
        controls.push({ type: "note", text: "The block size is in document pixels: a high-resolution layer gets the same look." });
        return controls;
      },
      apply(image, values, context) {
        // context.scale: how many of the picture's pixels make one document pixel.
        const block = Math.max(1, Math.round(values.block * context.scale));
        pixelate(image, block);
        if (values.soften) {
          // A light pass that averages each pixel with its right-hand neighbour.
          const d = image.data;
          for (let i = 0; i + 8 <= d.length; i += 4) for (let c = 0; c < 4; c += 1) d[i + c] = (d[i + c] + d[i + 4 + c]) / 2;
        }
        return image;
      },
    },
  ],

  tools: [
    {
      id: "pixelate-brush",
      name: "Pixelate brush",
      description: "Drag over a pixel layer to pixelate what is under the brush.",
      cursor: "crosshair",
      options: [
        { type: "slider", id: "size", label: "Size", min: 8, max: 200, step: 1, default: 48, unit: "px" },
        { type: "slider", id: "block", label: "Block", min: 2, max: 32, step: 1, default: 6, unit: "px" },
      ],
      /**
       * A stroke: onStart when the pointer goes down, onMove as it moves (with every point since the last
       * call in stroke.points), onEnd when it lifts. Each may be async; the next is not called until the
       * last has finished.
       *
       *   stroke.surface   { width, height, scale } — the layer's pixels
       *   stroke.values    the options' values
       *   stroke.color     the editor's foreground colour, "#rrggbb"
       *   stroke.point     { x, y, pressure } in the surface's pixels
       *   stroke.state     an object of your own, kept for the length of the stroke
       *   stroke.read(x, y, width, height)  → { x, y, width, height, data }, cut to the surface
       *   stroke.write(picture)             puts one back
       *
       * The layer itself changes only when the stroke ends without an error, as one undo step.
       */
      async onStart(stroke) {
        await dab(stroke, stroke.point);
      },
      async onMove(stroke) {
        for (const point of stroke.points) await dab(stroke, point);
      },
    },
  ],
});

async function dab(stroke, point) {
  const size = Math.round(stroke.values.size * stroke.surface.scale);
  const block = Math.max(1, Math.round(stroke.values.block * stroke.surface.scale));
  // Snapped to the block grid, so neighbouring dabs line up.
  const x = Math.floor((point.x - size / 2) / block) * block;
  const y = Math.floor((point.y - size / 2) / block) * block;
  const patch = await stroke.read(x, y, Math.ceil(size / block) * block, Math.ceil(size / block) * block);
  if (patch.width === 0 || patch.height === 0) return;
  pixelate(patch, block);
  await stroke.write(patch);
}
