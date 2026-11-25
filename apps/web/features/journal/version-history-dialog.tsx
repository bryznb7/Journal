"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DaybookContext } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { useResetOn } from "../../components/use-reset-on";
import type { JournalVersion } from "../../lib/types";
import { countWords } from "./journal-page";

// Lists the earlier versions of one journal day. Mounted only while open; the page owns focus on close.
export function VersionHistoryDialog({ api, date, canRestore, onRestore, onClose }: {
  api: DaybookContext["api"];
  date: string;
  canRestore: boolean;
  onRestore(content: string): Promise<void>;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [versions, setVersions] = useState<JournalVersion[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");
  const [restoring, setRestoring] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useResetOn([api, attempt, date], () => { setVersions(null); setLoadError(false); });
  useEffect(() => {
    const controller = new AbortController();
    api<JournalVersion[]>(`/api/journal/versions/${date}`, { signal: controller.signal })
      .then((list) => { if (!controller.signal.aborted) setVersions(list); })
      .catch((cause: Error) => { if (!controller.signal.aborted && cause.name !== "AbortError") setLoadError(true); });
    return () => controller.abort();
  }, [api, attempt, date]);

  const copy = async (content: string) => {
    try { await navigator.clipboard.writeText(content); setCopyStatus("Copied."); }
    catch { setCopyStatus("Copy failed."); }
  };

  return <>
    {createPortal(<dialog ref={dialog} className="types-dialog" aria-labelledby="version-history-title" onClose={onClose}>
      <div className="types-dialog-head">
        <h2 id="version-history-title">Version history</h2>
        <button type="button" className="ghost" onClick={onClose}>Done</button>
      </div>
      {loadError ? <div role="alert" className="journal-load-error"><p>Unable to load versions.</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div>
        : versions === null ? <p role="status" className="note">Loading versions…</p>
        : versions.length === 0 ? <p className="note">No earlier versions yet.</p>
        : <>
          {!canRestore && <p className="note">{"Restore is available once this day's text is saved."}</p>}
          <ul className="list version-list">{versions.map((version, index) => {
            const label = new Date(version.savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
            const position = `version ${index + 1} of ${versions.length}, saved ${label}`;
            return <li key={`${version.savedAt}-${index}`}>
              <p><time dateTime={version.savedAt}>{label}</time> · {countWords(version.content)} words</p>
              <pre>{version.content}</pre>
              <button type="button" aria-label={`Copy ${position}`} onClick={() => { void copy(version.content); }}>Copy</button>
              <button type="button" aria-label={`Restore ${position}`} disabled={!canRestore} onClick={() => setRestoring(version.content)}>Restore</button>
            </li>;
          })}</ul>
          {deleteError && <p role="alert">Unable to delete history.</p>}
          <button type="button" className="danger" onClick={() => setDeleting(true)}>Delete history for this day</button>
        </>}
      <p role="status" className="note">{copyStatus}</p>
    </dialog>, document.body)}
    {restoring !== null && <ConfirmDialog title="Please confirm" description="Replace this day's text with this version? The current text is kept in version history." confirmLabel="Restore"
      onClose={() => setRestoring(null)} onConfirm={() => onRestore(restoring)} />}
    {deleting && <ConfirmDialog title="Please confirm" description="Delete all earlier versions of this day? This cannot be undone. The current text stays." confirmLabel="Delete history"
      onClose={() => setDeleting(false)} onConfirm={async () => {
        setDeleteError(false);
        try { await api<null>(`/api/journal/versions/${date}`, { method: "DELETE" }); setVersions([]); }
        catch { setDeleteError(true); }
      }} />}
  </>;
}
