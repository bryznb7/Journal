"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { DraftConflict } from "../../components/draft-conflict";
import { EditorMode, type EditorView } from "../../components/editor-mode";
import { icons } from "../../components/icons";
import { Markdown } from "../../components/markdown";
import { useResetOn } from "../../components/use-reset-on";
import { PageHeading } from "../../components/page-heading";
import { TagList } from "../../components/tag-list";
import { checkAccount } from "../../lib/api";
import { accountChanged, saveFailureMessage } from "../../lib/autosave";
import { removeDraft, restoredDraftState } from "../../lib/drafts";
import { parseTags } from "../../lib/tags";
import { createThoughtSave, forgetThoughtCreate, parseThoughtDraft, type ThoughtDraft } from "../../lib/thoughts";
import type { Thought, ThoughtType } from "../../lib/types";
import { useAutosave } from "../journal/use-autosave";

const emptyThought: ThoughtDraft = { typeId: null, title: null, content: "" };

export function ThoughtEditorPage({ id }: { id: number | null }) {
  const { api, userId, setStatus } = useDaybook();
  const router = useRouter();
  const draftKey = `daybook:${userId}:thought:${id ?? "new"}`;
  const createdId = useRef<number | null>(null);
  const [types, setTypes] = useState<ThoughtType[]>([]);
  const [value, setValue] = useState<ThoughtDraft>(emptyThought);
  const [loadedKey, setLoadedKey] = useState("");
  const [error, setError] = useState("");
  const [corruptDraft, setCorruptDraft] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState("");
  const [revision, setRevision] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [view, setView] = useState<EditorView>("write");
  const base = useRef("");
  const [conflict, setConflict] = useState<{ draft: ThoughtDraft } | null>(null);
  // The refs are written only when a save settles, never while rendering.
  const rememberBase = useCallback((thought: Thought) => { base.current = thought.updatedAt; return thought; }, []);
  const rememberCreated = useCallback((thoughtId: number) => { createdId.current = thoughtId; }, []);
  const save = useMemo(() => createThoughtSave(
    // eslint-disable-next-line react-hooks/refs -- createThoughtSave calls this only when a request settles, never while rendering
    (path, init) => api<Thought>(path, init).then(rememberBase),
    // eslint-disable-next-line react-hooks/refs -- called only after a POST created the thought, never while rendering
    id, rememberCreated, draftKey
  ), [api, draftKey, id, rememberBase, rememberCreated]);
  const saver = useAutosave(draftKey, save, (status, error) => {
    setSaveStatus(status);
    // Only a failure pops the toast; saving and saved show inline in the footer.
    setStatus(status === "Save failed" ? saveFailureMessage(error) : status === "Account changed" ? accountChanged : "", status === "Save failed" || status === "Account changed" ? "error" : "default");
    if (status === "Saved securely" && createdId.current !== null) {
      const thoughtId = createdId.current;
      createdId.current = null;
      forgetThoughtCreate(draftKey);
      router.replace(`/thoughts/${thoughtId}`);
    }
  }, { base: () => base.current, verify: () => checkAccount(userId) });

  // A new load clears the previous one's state in the render that starts it.
  useResetOn([api, draftKey, id, revision, saver, setStatus], () => {
    if (!saver) return;
    setLoadedKey("");
    setError("");
    setCorruptDraft(null);
    setConflict(null);
  });
  useEffect(() => {
    if (!saver) return;
    const controller = new AbortController();
    Promise.all([
      api<ThoughtType[]>("/api/thought-types", { signal: controller.signal }),
      id === null ? Promise.resolve(null) : api<Thought>(`/api/thoughts/${id}`, { signal: controller.signal })
    ]).then(([loadedTypes, saved]) => {
      if (controller.signal.aborted) return;
      base.current = saved?.updatedAt ?? "";
      const rawDraft = saver.restore();
      if (id === null && rawDraft === null) forgetThoughtCreate(draftKey);
      let next = saved ?? emptyThought;
      let resume = false;
      if (rawDraft !== null) {
        let draft: ThoughtDraft | null = null;
        try { draft = parseThoughtDraft(rawDraft); }
        catch { setCorruptDraft(rawDraft); }
        // A POST that may have been sent is never retried automatically, and a stale draft never overwrites newer text unasked.
        const unsure = id === null && localStorage.getItem(`${draftKey}:created`) === "sending";
        if (draft === null || unsure) {
          if (draft) next = draft;
          setSaveStatus("Save failed");
          setStatus("Save failed", "error");
        } else if (id === null || restoredDraftState(localStorage.getItem(`${draftKey}:base`), saved?.updatedAt ?? null) === "resume") {
          next = draft;
          resume = true;
        } else {
          setConflict({ draft });
        }
      }
      setTypes(loadedTypes);
      setValue(next);
      setLoadedKey(draftKey);
      if (resume) void saver.flush();
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Unable to load thought.");
    });
    return () => controller.abort();
  }, [api, draftKey, id, revision, saver, setStatus]);

  useEffect(() => {
    if (!saver) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (saver.hasPending()) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saver]);

  const ready = loadedKey === draftKey && !!saver && !error && corruptDraft === null && conflict === null;
  const change = (next: ThoughtDraft) => { setValue(next); saver?.input(JSON.stringify(next)); };

  return <div className="thought-page" data-section="thoughts">
    <PageHeading><span className="tab" aria-hidden="true" />{id === null ? "New thought" : "Edit thought"}</PageHeading>
    <p className="page-intro">Write it down before it slips away.</p>
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => setRevision((value) => value + 1)}>Retry thought</button></div>}
    {corruptDraft !== null && <div role="alert" className="thought-draft-error"><p>Your saved draft could not be read. It remains in this browser. Copy it below before editing this thought.</p><pre>{corruptDraft}</pre></div>}
    {conflict !== null && <DraftConflict text={[conflict.draft.title, conflict.draft.content].filter(Boolean).join("\n\n")}
      onKeep={() => { removeDraft(localStorage, draftKey); setConflict(null); }}
      onUse={() => {
        setValue(conflict.draft);
        // Recording the current base keeps a later kill from showing the same conflict again.
        localStorage.setItem(`${draftKey}:base`, base.current);
        setConflict(null);
        void saver?.flush();
      }} />}
    {!ready && !error && corruptDraft === null && conflict === null && <p role="status">Loading thought…</p>}
    <div className="thought-editor">
      <label htmlFor="thought-type">Thought type</label>
      <select id="thought-type" disabled={!ready} value={ready ? value.typeId ?? "" : ""} onChange={(event) => change({ ...value, typeId: event.target.value ? Number(event.target.value) : null })}>
        <option value="">Uncategorized</option>
        {types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
      </select>
      <label htmlFor="thought-title">Title (optional)</label>
      <input id="thought-title" maxLength={200} disabled={!ready} value={ready ? value.title ?? "" : ""} onChange={(event) => change({ ...value, title: event.target.value || null })} />
      <label htmlFor="thought-content">Thought</label>
      <EditorMode view={view} disabled={!ready} onChange={(next) => { setView(next); if (next === "write") requestAnimationFrame(() => document.getElementById("thought-content")?.focus()); }} />
      <textarea id="thought-content" rows={16} hidden={view === "read"} disabled={!ready} value={ready ? value.content : ""} onChange={(event) => change({ ...value, content: event.target.value })} />
      {view === "read" && (ready && value.content.trim() ? <Markdown className="thought-read" text={value.content} /> : <p className="note">Nothing written yet.</p>)}
      {ready && parseTags(`${value.title ?? ""} ${value.content}`).length > 0 && <p className="tags-in"><span>Tags in this thought</span><TagList text={`${value.title ?? ""} ${value.content}`} /></p>}
      <div className="editor-footer">
        <span className="saved" role="status">{saveStatus === "Saving" ? "Saving…" : saveStatus === "Saved securely" ? <>{icons.check}Saved</> : saveStatus === "Save failed" ? "Not saved" : saveStatus === "Offline" ? "Can't reach Dearo. Kept on this device, will retry" : saveStatus === "Account changed" ? accountChanged : saveStatus === "Outdated" ? "Reload to continue" : ""}</span>
        {saveStatus === "Save failed" && corruptDraft === null && <button type="button" disabled={!ready} onClick={() => { if (id === null) forgetThoughtCreate(draftKey); void saver?.flush(); }}>Retry save</button>}
        {id !== null && <button type="button" className="danger" disabled={!ready} onClick={() => setDeleting(true)}>Delete thought</button>}
      </div>
    </div>
    {deleting && id !== null && <ConfirmDialog title="Please confirm" description="Delete this thought? This cannot be undone." confirmLabel="Delete thought" onClose={() => setDeleting(false)} onConfirm={async () => {
      await api<null>(`/api/thoughts/${id}`, { method: "DELETE" });
      try { removeDraft(localStorage, draftKey); } catch {}
      router.push("/thoughts");
    }} />}
  </div>;
}
