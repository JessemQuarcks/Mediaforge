/** Extensions for tests to add. Each is the text of an extension file, as a user would load it. */

/**
 * "Invert kit": a filter with a slider and a toggle, a filter whose controls
 * depend on its values, and a tool that stamps a red square where it is
 * pressed and dragged.
 */
export const INVERT_KIT = `
labelStudio.register({
  api: 1,
  id: "test.invert",
  name: "Invert kit",
  version: "1.2.0",
  author: "Tests",
  description: "Inverts things.",
  filters: [
    {
      id: "invert",
      name: "Invert",
      description: "Turns every colour into its opposite.",
      options: [
        { type: "slider", id: "strength", label: "Strength", min: 0, max: 100, default: 100, unit: "%" },
        { type: "toggle", id: "alpha", label: "Invert transparency too", default: false },
      ],
      apply(image, values, context) {
        const k = values.strength / 100;
        const d = image.data;
        for (let i = 0; i < d.length; i += 4) {
          for (let c = 0; c < 3; c += 1) d[i + c] = d[i + c] + (255 - 2 * d[i + c]) * k;
          if (values.alpha) d[i + 3] = 255 - d[i + 3];
        }
        context.progress(1);
        return image;
      },
    },
    {
      id: "glow",
      name: "Glow",
      reach: { option: "radius", times: 2 },
      options: (values) => [
        { type: "number", id: "radius", label: "Radius", min: 0, max: 50, default: 4 },
        { type: "select", id: "mode", label: "Mode", choices: ["soft", "hard"], default: "soft" },
        ...(values.mode === "hard" ? [{ type: "color", id: "tint", label: "Tint", default: "#ff0000" }] : []),
      ],
      apply() {},
    },
    { id: "flip", name: "Flip", apply(image) { image.data.reverse(); for (let i = 0; i < image.data.length; i += 4) image.data.subarray(i, i + 4).reverse(); } },
  ],
  tools: [
    {
      id: "stamp",
      name: "Stamp",
      description: "Stamps a square in the foreground colour.",
      options: [{ type: "number", id: "size", label: "Size", min: 1, max: 8, default: 2 }],
      async onStart(stroke) { stroke.state.count = 0; await paint(stroke); },
      async onMove(stroke) { await paint(stroke); },
      async onEnd(stroke) { if (stroke.values.size === 8) throw new Error("too big to finish"); },
    },
  ],
});
async function paint(stroke) {
  const s = stroke.values.size;
  const r = parseInt(stroke.color.slice(1, 3), 16), g = parseInt(stroke.color.slice(3, 5), 16), b = parseInt(stroke.color.slice(5, 7), 16);
  const patch = await stroke.read(Math.floor(stroke.point.x), Math.floor(stroke.point.y), s, s);
  for (let i = 0; i < patch.data.length; i += 4) patch.data.set([r, g, b, 255], i);
  await stroke.write(patch);
  stroke.state.count += 1;
}
`;

/** An extension with one filter, `f`, whose body is given. */
export const filterExtension = (id: string, body: string, extra = "") => `
labelStudio.register({ api: 1, id: "${id}", name: "${id}", version: "1", filters: [{ id: "f", name: "F", ${extra} async apply(image, values, context) { ${body} } }] });
`;
