/**
 * A filter stack with an extension's filter in it, run in passes.
 *
 * The editor's own filters run in its pool of workers, a whole stack in one
 * job. An extension's filter can't: it runs in the extension's sandbox,
 * which only the editor's own thread talks to. So such a stack is taken
 * apart here — the picture opened and given its room, each run of built-in
 * filters sent to the pool, each extension filter sent to its sandbox (and
 * blended as its smart filter's blending options say), and at the end the
 * mask, the trim and the PNG — and comes out the same as if it had run in
 * one go.
 *
 * An extension that isn't there (removed, switched off, failed) is left
 * out: the picture passes through that step as it is, so a design that
 * used it still opens and still shows the rest of its filters.
 *
 * One difference from a stack run whole: a built-in Average in such a stack
 * measures the whole picture rather than the masked part.
 */
import type { StackEntry } from "../filters";
import type { Pixels } from "../filters/noise";
import { runJob } from "../jobs";
import type { RenderOptions, RenderRequest, Rendered } from "../jobs/render";
import { renderPixels } from "../jobs/render";
import { runExtensionFilter } from "./manager";

const isExtension = (entry: StackEntry) => entry.settings.kind === "extension";

export const renderWithExtensions = async (req: RenderRequest, opts: RenderOptions = {}): Promise<Rendered> => {
  const { give: _give, onProgress, ...job } = opts;
  void _give;
  const grow = Math.max(0, Math.round(req.grow ?? 0));
  const pad = (req.pad ?? 0) + grow;
  const masked = !!req.mask || !!req.maskSrc;

  // The stack as runs of built-in filters and single extension filters, in order.
  const runs: StackEntry[][] = [];
  for (const entry of req.stack) {
    const last = runs[runs.length - 1];
    if (last && !isExtension(entry) && !isExtension(last[0])) last.push(entry);
    else runs.push([entry]);
  }
  // Each pass's share of the progress bar: opening, the runs, finishing.
  const passes = runs.length + 2;
  const share = (pass: number) => (onProgress ? (fraction: number) => onProgress((pass + Math.min(1, Math.max(0, fraction))) / passes) : undefined);

  // First pass: the picture opened, with its room around it.
  let base: Pixels;
  if (req.img && !grow) base = req.img;
  else {
    const opened = await renderPixels({ img: req.img, src: req.src, width: req.width, height: req.height, grow, stack: [], pxScale: req.pxScale, pad: req.pad }, { ...job, onProgress: share(0) });
    base = opened.img as Pixels;
  }

  let cur = base;
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i];
    const progress = share(i + 1);
    // A buffer made here, and not needed again, is handed to the worker rather than copied.
    const mine = cur !== req.img && !(cur === base && masked);
    if (!isExtension(run[0])) {
      cur = (await renderPixels({ img: cur, stack: run, pxScale: req.pxScale, pad }, { ...job, onProgress: progress, give: mine })).img as Pixels;
      continue;
    }
    const entry = run[0];
    if (entry.settings.kind !== "extension") continue;
    const out = await runExtensionFilter(entry.settings, cur, { scale: req.pxScale, margin: pad, preview: job.priority === "interactive" }, { signal: job.signal, onProgress: progress });
    // Not there to run: this step leaves the picture as it is.
    if (!out) continue;
    const plain = entry.blendMode === "normal" && entry.opacity >= 100;
    cur = plain ? out : await runJob("combine", { op: "fade", base: cur, top: out, mode: entry.blendMode, opacity: entry.opacity, seed: req.stack.indexOf(entry) + 1 }, job);
  }

  // Last pass: where the filters show, the room cut back, the PNG.
  if (!masked && !(req.trim && grow) && !req.encode) {
    onProgress?.(1);
    return { img: cur, width: cur.width, height: cur.height, margins: { left: grow, top: grow, right: grow, bottom: grow } };
  }
  return renderPixels(
    { img: cur, stack: [], pxScale: req.pxScale, pad, grown: grow, before: masked ? base : undefined, mask: req.mask, maskSrc: req.maskSrc, trim: req.trim, encode: req.encode },
    { ...job, onProgress: share(runs.length + 1) }
  );
};
