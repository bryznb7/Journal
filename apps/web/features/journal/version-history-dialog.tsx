"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDaybook, type DaybookContext } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { useResetOn } from "../../components/use-reset-on";
import { dayTime } from "../../lib/dates";
import type { JournalVersion } from "../../lib/types";
import { countWords } from "./day-editor";
import styles from "./version-history-dialog.module.css";

export function VersionHistoryDialog({ api, date, initial = null, canRestore, onRestore, onClose }: {
  api: DaybookContext["api"];
  date: string;
  initial?: string | null;
  canRestore: boolean;
  onRestore(content: string): Promise<void>;
  onClose(): void;
}) {
  const { today } = useDaybook();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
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

  useEffect(() => {
    if (!versions || !initial) return;
    const item = [...(list.current?.children ?? [])].find((element) => element.getAttribute("data-saved-at") === initial);
    item?.scrollIntoView({ block: "nearest" });
  }, [initial, versions]);

  const copy = async (content: string) => {
    try { await navigator.clipboard.writeText(content); setCopyStatus("Copied."); }
    catch { setCopyStatus("Copy failed."); }
  };

  return <>
    {createPortal(<dialog ref={dialog} className={styles.dialog} aria-labelledby="version-history-title" onClose={onClose}>
      <div className={styles.head}>
        <h2 id="version-history-title">Version history</h2>
        <button type="button" className="secondary" onClick={onClose}>Done</button>
      </div>
      {loadError ? <div role="alert" className={styles.alert}><p>Unable to load versions.</p><button type="button" className="secondary" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div>
        : versions === null ? <p role="status" className={styles.note}>Loading versions…</p>
        : versions.length === 0 ? <p className={styles.note}>No earlier versions yet.</p>
        : <>
          {!canRestore && <p className={styles.note}>{"Restore is available once this day's text is saved."}</p>}
          <ul ref={list} className={styles.list}>{versions.map((version, index) => {
            const label = dayTime(new Date(version.savedAt), today);
            const position = `version ${index + 1} of ${versions.length}, saved ${label}`;
            return <li key={`${version.savedAt}-${index}`} data-saved-at={version.savedAt} className={version.savedAt === initial ? styles.chosen : undefined}>
              <p className={styles.meta}><time dateTime={version.savedAt}>{label}</time> · {countWords(version.content)} words</p>
              <pre className={styles.text}>{version.content}</pre>
              <div className={styles.actions}>
                <button type="button" className="secondary" aria-label={`Copy ${position}`} onClick={() => { void copy(version.content); }}>Copy</button>
                <button type="button" className="secondary" aria-label={`Restore ${position}`} disabled={!canRestore} onClick={() => setRestoring(version.content)}>Restore</button>
              </div>
            </li>;
          })}</ul>
          {deleteError && <p role="alert" className={styles.error}>Unable to delete history.</p>}
          <button type="button" className={`danger ${styles.delete}`} onClick={() => setDeleting(true)}>Delete history for this day</button>
        </>}
      <p role="status" className={styles.note}>{copyStatus}</p>
    </dialog>, document.body)}
    {restoring !== null && <ConfirmDialog title="Please confirm" description="Replace this day's text with this version? The current text is kept in version history, and you can undo it right after." confirmLabel="Restore" tone="neutral"
      onClose={() => setRestoring(null)} onConfirm={() => onRestore(restoring)} />}
    {deleting && <ConfirmDialog title="Please confirm" description="Delete all earlier versions of this day? This cannot be undone. The current text stays." confirmLabel="Delete history"
      onClose={() => setDeleting(false)} onConfirm={async () => {
        setDeleteError(false);
        try { await api<null>(`/api/journal/versions/${date}`, { method: "DELETE" }); setVersions([]); }
        catch { setDeleteError(true); }
      }} />}
  </>;
}
