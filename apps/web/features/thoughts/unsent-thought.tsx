"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useNowment } from "../../components/app-shell";
import { checkAccount } from "../../lib/api";
import { accountChanged } from "../../lib/autosave";
import { removeDraft } from "../../lib/drafts";
import { createThoughtSave, forgetThoughtCreate, parseThoughtDraft, thoughtDraftText, type ThoughtDraft } from "../../lib/thoughts";
import type { Thought, ThoughtType } from "../../lib/types";
import { thoughtsHref, type ThoughtFilters } from "./thought-view";
import styles from "./thought-editor.module.css";

function readDraft(stored: string): ThoughtDraft | null {
  try { return parseThoughtDraft(stored); } catch { return null; }
}

function saveProblem(cause: unknown, unsure: boolean): string {
  const failure = cause as { code?: unknown; message?: unknown } | null;
  if (failure?.message === accountChanged) return accountChanged;
  if (unsure) return "It may already be saved as a new thought. Look in your thoughts before you try again. Your text is still on this device.";
  if (failure?.code === "storage_full" && typeof failure.message === "string") return failure.message;
  return "Could not save it as a new thought. Your text is still on this device.";
}

export function UnsentThought({ draftKey, stored, filters, onSaved, onDiscarded }: {
  draftKey: string;
  stored: string;
  filters: ThoughtFilters;
  onSaved(thought: Thought): void;
  onDiscarded(left: string | null): void;
}) {
  const { api, userId } = useNowment();
  const router = useRouter();
  const shown = useRef(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const draft = readDraft(stored);
  const text = draft ? thoughtDraftText(draft) : stored;
  const written = text.trim() !== "";

  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; };
  }, []);

  const saveAsNew = async (draft: ThoughtDraft) => {
    setSaving(true);
    setProblem("");
    setCopyStatus("");
    try {
      await checkAccount(userId);
      const types = await api<ThoughtType[]>("/api/thought-types");
      const typeId = types.some((type) => type.id === draft.typeId) ? draft.typeId : null;
      const save = createThoughtSave((path, init) => api<Thought>(path, init), null, draftKey);
      const { thought } = await save(JSON.stringify({ ...draft, typeId }));
      if (localStorage.getItem(draftKey) === stored) removeDraft(localStorage, draftKey);
      else forgetThoughtCreate(draftKey);
      onSaved(thought);
      if (shown.current) router.replace(`/thoughts/${thought.id}`);
    } catch (cause) {
      const unsure = localStorage.getItem(`${draftKey}:created`) === "sending";
      if (unsure || (cause as { status?: unknown } | null)?.status === 404) forgetThoughtCreate(draftKey);
      setProblem(saveProblem(cause, unsure));
      setSaving(false);
    }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopyStatus("Copied."); }
    catch { setCopyStatus("Copy failed. Select the text and copy it yourself."); }
  };
  const discard = () => {
    if (localStorage.getItem(draftKey) === stored) removeDraft(localStorage, draftKey);
    onDiscarded(localStorage.getItem(draftKey));
  };

  return <section className={`leaf ${styles.leaf} ${styles.missing}`} aria-labelledby="thought-leaf-title">
    <h2 id="thought-leaf-title" tabIndex={-1} className={styles.missingTitle}>This thought no longer exists.</h2>
    <p role="alert" className={styles.missingText}>{written
      ? "It was deleted, but this device still has changes to it that were never saved. They stay here until you save or discard them."
      : "It was deleted. This device still has a change to it that was never saved, but the change has no text."}</p>
    {!draft && <p className={styles.missingText}>The changes could not be read, so they are shown as they were stored.</p>}
    {written && <pre className={styles.unsentText} tabIndex={0} role="region" aria-label="Unsaved text">{text}</pre>}
    <div className={styles.missingActions}>
      {draft && written && <button type="button" className="primary" disabled={saving} onClick={() => { void saveAsNew(draft); }}>Save as new thought</button>}
      {written && <button type="button" className="secondary" onClick={() => { void copy(); }}>Copy text</button>}
      <button type="button" className="secondary" disabled={saving} onClick={discard}>Discard draft</button>
      <Link className="button-link secondary" href={thoughtsHref("/thoughts", filters)}>Back to thoughts</Link>
    </div>
    <p role="status" className={styles.missingText}>{saving ? "Saving…" : copyStatus}</p>
    {problem && <p role="alert" className="field-error">{problem}</p>}
  </section>;
}
