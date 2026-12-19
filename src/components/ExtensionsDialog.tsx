import { useRef, useState } from "react";
import type { DragEvent } from "react";
import { Modal } from "./Dialogs";
import { Button, Toggle } from "./controls";
import { API_VERSIONS, MAX_SOURCE_BYTES } from "../lib/extensions/api";
import type { ExtensionState } from "../lib/extensions/manager";
import { disableAllExtensions, installExtension, removeExtension, restartExtension, setExtensionEnabled } from "../lib/extensions/manager";
import { sandboxAvailable } from "../lib/extensions/sandbox";
import { useExtensions } from "../lib/extensions/useExtensions";
import { tr } from "../i18n";

/** A file's text. (Read with a FileReader: not every engine's File has `text()`.) */
const readText = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error(tr("extensionsDialog.thatFileCouldNotBeRead")));
    reader.readAsText(file);
  });

const statusText = (e: ExtensionState): string =>
  e.status === "ready" ? tr("extensionsDialog.running") : e.status === "starting" ? tr("extensionsDialog.starting") : e.status === "failed" ? tr("extensionsDialog.failedToStart") : tr("extensionsDialog.switchedOff");

const statusTone = (e: ExtensionState): string =>
  e.status === "ready" ? "bg-[var(--accent-soft)] text-[var(--text)]" : e.status === "failed" ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--surface-3)] text-[var(--text-dim)]";

/**
 * Edit ▸ Extensions… — the extensions this editor has: add one from its
 * file, switch it on or off, start it afresh, remove it. Each row says what
 * the extension provides, whether it is running, how it is walled off, and
 * what last went wrong in it.
 */
const ExtensionsDialog = ({ onClose, notify }: { onClose: () => void; notify: (tone: "info" | "error", message: string) => void }) => {
  const extensions = useExtensions();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const available = sandboxAvailable();

  const add = async (files: File[]) => {
    setError(null);
    setAdding(true);
    try {
      for (const file of files) {
        if (file.size > MAX_SOURCE_BYTES) {
          setError(tr("extensionsDialog.nameMessage", { name: file.name, message: tr("extensions.manager.fileIsTooLarge", { max: Math.round(MAX_SOURCE_BYTES / 1024) }) }));
          continue;
        }
        try {
          const added = await installExtension(file.name, await readText(file));
          notify("info", tr("extensionsDialog.addedNameVersion", { name: added.manifest.name, version: added.manifest.version }));
        } catch (e) {
          setError(tr("extensionsDialog.nameMessage", { name: file.name, message: e instanceof Error ? e.message : String(e) }));
        }
      }
    } finally {
      setAdding(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (available && !adding) void add(Array.from(e.dataTransfer.files));
  };

  return (
    <Modal title={tr("extensionsDialog.extensions")} onClose={onClose} width="44rem">
      <div
        className="flex flex-col gap-3"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <p className="text-[11px] leading-snug text-[var(--text-dim)]">{tr("extensionsDialog.extensionsAddFiltersAndTools", { versions: API_VERSIONS.join(", ") })}</p>
        {!available && (
          <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
            {tr("extensions.sandbox.cantRunHere")}
          </p>
        )}

        <div
          className={`flex items-center gap-3 rounded-[var(--radius)] border border-dashed px-3 py-2.5 ${
            dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-strong)] bg-[var(--surface-2)]"
          }`}
        >
          <Button onClick={() => fileInput.current?.click()} disabled={!available || adding}>
            {adding ? tr("extensionsDialog.adding") : tr("extensionsDialog.addExtension")}
          </Button>
          <span className="text-[11px] leading-snug text-[var(--text-faint)]">{tr("extensionsDialog.orDropItsJsFileHere")}</span>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".js,.mjs,text/javascript,application/javascript"
            aria-label={tr("extensionsDialog.extensionFile")}
            className="hidden"
            onChange={(e) => {
              void add(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
        </div>
        {error && (
          <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
            {error}
          </p>
        )}

        {extensions.length === 0 ? (
          <p className="py-4 text-center text-[11px] text-[var(--text-faint)]">{tr("extensionsDialog.noExtensionsYet")}</p>
        ) : (
          <ul aria-label={tr("extensionsDialog.installedExtensions")} className="flex max-h-[26rem] flex-col gap-2 overflow-y-auto">
            {extensions.map((e) => {
              const { manifest } = e;
              return (
                <li key={e.id} data-extension={e.id} className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="text-[12px] font-semibold text-[var(--text)]">{manifest.name}</span>
                      <span className="ml-1.5 text-[11px] text-[var(--text-faint)]">
                        {manifest.author ? tr("extensionsDialog.versionByAuthor", { version: manifest.version, author: manifest.author }) : tr("extensionsDialog.versionVersion", { version: manifest.version })}
                      </span>
                    </div>
                    <span data-testid="extension-status" className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusTone(e)}`}>
                      {statusText(e)}
                    </span>
                    <Toggle label={tr("extensionsDialog.nameOn", { name: manifest.name })} checked={e.enabled} onChange={(on) => void setExtensionEnabled(e.id, on)} />
                  </div>
                  {manifest.description && <p className="text-[11px] leading-snug text-[var(--text-dim)]">{manifest.description}</p>}
                  <p className="text-[11px] leading-snug text-[var(--text-dim)]">
                    {manifest.filters.length > 0 && <span>{tr("extensionsDialog.filtersNames", { names: manifest.filters.map((f) => f.name).join(", ") })} </span>}
                    {manifest.tools.length > 0 && <span>{tr("extensionsDialog.toolsNames", { names: manifest.tools.map((t) => t.name).join(", ") })} </span>}
                    {manifest.commands.length > 0 && <span>{tr("extensionsDialog.commandsNames", { names: manifest.commands.map((c) => c.name).join(", ") })}</span>}
                  </p>
                  {e.isolation && e.status === "ready" && (
                    <p className="text-[10.5px] leading-snug text-[var(--text-faint)]" data-testid="extension-isolation">
                      {e.isolation === "worker" ? tr("extensionsDialog.reducedIsolation") : tr("extensionsDialog.fullyWalledOff")}
                    </p>
                  )}
                  {e.problem && (
                    <p role={e.status === "failed" ? "alert" : undefined} className="text-[11px] leading-snug text-[var(--danger)]" data-testid="extension-problem">
                      {e.problem}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="mr-auto truncate text-[10.5px] text-[var(--text-faint)]">{tr("extensionsDialog.fileNameApiVersion", { fileName: e.fileName, api: manifest.api })}</span>
                    <Button onClick={() => void restartExtension(e.id)} disabled={!e.enabled || !available} title={tr("extensionsDialog.startItAfreshInANew")}>
                      {tr("extensionsDialog.restart")}
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() => {
                        if (window.confirm(tr("extensionsDialog.removeNameLayersThatUse", { name: manifest.name }))) void removeExtension(e.id);
                      }}
                    >
                      {tr("common.remove")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        {extensions.some((e) => e.enabled) && (
          <div className="mr-auto">
            <Button onClick={disableAllExtensions}>{tr("extensionsDialog.switchAllOff")}</Button>
          </div>
        )}
        <Button variant="primary" onClick={onClose}>
          {tr("extensionsDialog.done")}
        </Button>
      </div>
    </Modal>
  );
};

export default ExtensionsDialog;
