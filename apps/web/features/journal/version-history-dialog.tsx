"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNowment, type NowmentContext } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { useResetOn } from "../../components/use-reset-on";
import { dayTime } from "../../lib/dates";
import type { JournalVersionPreview } from "../../lib/types";
import { chosenVersion, deleteVersionHistory, loadVersion, loadVersionPreviews } from "../../lib/versions";
import { plural } from "./leaf-date";
import styles from "./version-history-dialog.module.css";

export function VersionHistoryDialog({ api, date, initial = null, canRestore, onRestore, onClose }: {
  api: NowmentContext["api"];
  date: string;
  initial?: number | null;
  canRestore: boolean;
  onRestore(content: string): Promise<void>;
  onClose(): void;
}) {
  const { today } = useNowment();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const textId = useId();
  const [versions, setVersions] = useState<JournalVersionPreview[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chosenId, setChosenId] = useState(initial);
  const [text, setText] = useState<{ id: number; content: string } | null>(null);
  const [textError, setTextError] = useState(false);
  const [textAttempt, setTextAttempt] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");
  const [restoring, setRestoring] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const openId = versions ? chosenVersion(versions, chosenId)?.id ?? null : null;
  const shown = text !== null && text.id === openId ? text.content : null;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useResetOn([api, attempt, date], () => { setVersions(null); setLoadError(false); });
  useEffect(() => {
    const controller = new AbortController();
    loadVersionPreviews(api, date, controller.signal)
      .then((list) => { if (!controller.signal.aborted) setVersions(list); })
      .catch((cause: Error) => { if (!controller.signal.aborted && cause.name !== "AbortError") setLoadError(true); });
    return () => controller.abort();
  }, [api, attempt, date]);

  useResetOn([api, date, openId, textAttempt], () => { setText(null); setTextError(false); setCopyStatus(""); });
  useEffect(() => {
    if (openId === null) return;
    const controller = new AbortController();
    loadVersion(api, date, openId, controller.signal)
      .then((version) => { if (!controller.signal.aborted) setText({ id: openId, content: version.content }); })
      .catch((cause: Error) => { if (!controller.signal.aborted && cause.name !== "AbortError") setTextError(true); });
    return () => controller.abort();
  }, [api, date, openId, textAttempt]);

  useEffect(() => {
    if (!versions || initial === null) return;
    const item = [...(list.current?.children ?? [])].find((element) => element.getAttribute("data-version-id") === String(initial));
    item?.scrollIntoView({ block: "nearest" });
  }, [initial, versions]);

  const copy = async (content: string) => {
    try { await navigator.clipboard.writeText(content); setCopyStatus("Copied."); }
    catch { setCopyStatus("Copy failed."); }
  };
  const retryText = () => {
    list.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
    setTextAttempt((value) => value + 1);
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
            const words = plural(version.words, "word", "words");
            const position = `version ${index + 1} of ${versions.length}, saved ${label}`;
            const open = version.id === openId;
            return <li key={version.id} data-version-id={version.id} className={open ? styles.chosen : undefined}>
              <button type="button" className={`plain ${styles.pick}`} aria-expanded={open} aria-disabled={open || undefined} aria-controls={open ? textId : undefined}
                onClick={() => setChosenId(version.id)}>
                <span className={styles.meta}><span className="visually-hidden">{`Show version ${index + 1} of ${versions.length}, saved `}</span><time dateTime={version.savedAt}>{label}</time><span aria-hidden="true"> · </span><span className="visually-hidden">, </span>{words}</span>
                {!open && version.excerpt && <span className={styles.excerpt}>{version.excerpt}</span>}
              </button>
              {open && <div id={textId} className={styles.body}>
                {textError ? <div role="alert" className={styles.alert}><p>Unable to load this version.</p><button type="button" className="secondary" onClick={retryText}>Retry</button></div>
                  : shown === null ? <p role="status" className={styles.note}>Loading this version…</p>
                  : <pre className={styles.text}>{shown}</pre>}
                <div className={styles.actions}>
                  <button type="button" className="secondary" aria-label={`Copy ${position}`} disabled={shown === null} onClick={() => { if (shown !== null) void copy(shown); }}>Copy</button>
                  <button type="button" className="secondary" aria-label={`Restore ${position}`} disabled={!canRestore || shown === null} onClick={() => setRestoring(shown)}>Restore</button>
                </div>
              </div>}
            </li>;
          })}</ul>
          {deleteError && <p role="alert" className={styles.error}>Unable to delete history.</p>}
          <button type="button" className={`danger ${styles.delete}`} onClick={() => setDeleting(true)}>Delete history for this day</button>
        </>}
      <p role="status" className={styles.note}>{copyStatus}</p>
    </dialog>, document.body)}
    {restoring !== null && <ConfirmDialog title="Go back to this version?" description="This version replaces the day's text. The current text is kept in version history, and you can undo it right after." confirmLabel="Restore" tone="neutral"
      onClose={() => setRestoring(null)} onConfirm={() => onRestore(restoring)} />}
    {deleting && <ConfirmDialog title="Delete earlier versions?" description="Every earlier version of this day is deleted. The current text stays. This cannot be undone." confirmLabel="Delete history"
      onClose={() => setDeleting(false)} onConfirm={async () => {
        setDeleteError(false);
        try { await deleteVersionHistory(api, date); setVersions([]); }
        catch { setDeleteError(true); }
      }} />}
  </>;
}
