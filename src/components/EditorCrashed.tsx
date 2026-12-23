import { Button } from "./controls";
import { tr } from "../i18n";

/**
 * In place of the editor, when something in the design couldn't be drawn
 * (see ErrorBoundary): what happened, and the ways back — undo the change
 * that did it, try drawing again, or reload. The work itself is saved.
 */
const EditorCrashed = ({ canUndo, onUndo, onRetry }: { canUndo: boolean; onUndo: () => void; onRetry: () => void }) => (
  <div role="alert" className="flex flex-1 items-center justify-center p-8">
    <div className="flex max-w-md flex-col gap-3 rounded-[calc(var(--radius)+4px)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl">
      <h2 className="text-[15px] font-semibold text-[var(--text)]">{tr("errorBoundary.thisCouldntBeShown")}</h2>
      <p className="text-[12px] leading-snug text-[var(--text-dim)]">{tr("errorBoundary.somethingCantBeDrawn")}</p>
      <div className="flex flex-wrap gap-2 pt-1">
        {canUndo && (
          <Button variant="primary" onClick={onUndo}>
            {tr("errorBoundary.undoTheLastChange")}
          </Button>
        )}
        <Button onClick={onRetry}>{tr("errorBoundary.tryAgain")}</Button>
        <Button onClick={() => window.location.reload()}>{tr("errorBoundary.reload")}</Button>
      </div>
    </div>
  </div>
);

export default EditorCrashed;
