/**
 * A file dropped on a web page that nothing on the page takes is opened by
 * the browser *in place of the page*: miss the canvas by a few pixels with a
 * photo and the editor is gone, replaced by the photo. This takes that
 * default away for the whole window: a file dropped anywhere that doesn't
 * accept it does nothing, and the pointer shows "can't drop here" on the way.
 *
 * Anything that does take files (the canvas, a dialog's drop area) has
 * already accepted the event by the time it reaches the window, and is left
 * alone. Drags that carry no files — text, a layer row, a link — are not
 * this guard's business.
 */

const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

export const guardStrayFileDrops = (target: Pick<Window, "addEventListener" | "removeEventListener"> = window): (() => void) => {
  const over = (event: DragEvent) => {
    if (event.defaultPrevented || !carriesFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
  };
  const drop = (event: DragEvent) => {
    if (event.defaultPrevented || !carriesFiles(event)) return;
    event.preventDefault();
  };
  target.addEventListener("dragover", over as EventListener);
  target.addEventListener("drop", drop as EventListener);
  return () => {
    target.removeEventListener("dragover", over as EventListener);
    target.removeEventListener("drop", drop as EventListener);
  };
};
