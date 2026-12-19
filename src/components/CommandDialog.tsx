import { useState } from "react";
import { Modal } from "./Dialogs";
import { Button } from "./controls";
import { ExtensionOptions } from "./ExtensionOptions";
import type { OptionValues } from "../lib/extensions/api";
import { fitValues } from "../lib/extensions/api";
import type { OfferedCommand } from "../lib/extensions/manager";
import { tr } from "../i18n";

/**
 * An extension's command that has options: they are set here — drawn by the
 * editor from what the extension described, like a filter's — and the
 * command runs with them.
 */
const CommandDialog = ({ command, onRun, onClose }: { command: OfferedCommand; onRun: (values: OptionValues) => void; onClose: () => void }) => {
  const [values, setValues] = useState<OptionValues>(() => fitValues(command.options, {}));
  return (
    <Modal title={command.name} onClose={onClose} width="26rem">
      <div className="flex flex-col gap-3">
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {command.description || tr("commandDialog.fromTheExtensionExtensionname", { extensionName: command.extensionName })}
        </p>
        <ExtensionOptions kind="command" extension={command.extension} id={command.id} values={values} onChange={setValues} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{tr("commandDialog.cancel")}</Button>
          <Button variant="primary" onClick={() => onRun(values)}>
            {tr("commandDialog.run")}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default CommandDialog;
