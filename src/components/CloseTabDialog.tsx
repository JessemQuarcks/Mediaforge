import { Modal } from "./Dialogs";
import { Button } from "./controls";
import type { UnsavedWork } from "../lib/unsavedWork";
import { tr } from "../i18n";

/**
 * Asked before a document tab closes over work that closing would throw away
 * (lib/unsavedWork.ts): an edit still in progress on that document. The
 * design itself is never at stake — it stays in the library — so the dialog
 * says what would go, and nothing more. Esc, the ×, and a click outside all
 * keep editing: only the one button discards.
 */
const CloseTabDialog = ({ name, work, onKeep, onDiscard }: { name: string; work: readonly UnsavedWork[]; onKeep: () => void; onDiscard: () => void }) => (
  <Modal title={tr("closeTab.closeName", { name })} onClose={onKeep} width="26rem">
    <div className="flex flex-col gap-3 text-[12px] leading-snug">
      <p>{tr("closeTab.closingThisTabLoses")}</p>
      <ul aria-label={tr("closeTab.wouldBeLost")} className="flex list-disc flex-col gap-1 pl-5 text-[var(--text)]">
        {work.map((w, i) => (
          <li key={i}>{w.what}</li>
        ))}
      </ul>
      <p className="text-[11px] text-[var(--text-dim)]">{tr("closeTab.theDesignItselfStaysSaved")}</p>
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="danger" onClick={onDiscard}>
          {tr("closeTab.discardAndClose")}
        </Button>
        <Button variant="primary" onClick={onKeep}>
          {tr("closeTab.keepEditing")}
        </Button>
      </div>
    </div>
  </Modal>
);

export default CloseTabDialog;
