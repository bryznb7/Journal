"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { icons } from "../../components/icons";
import { PageHeading } from "../../components/page-heading";
import { TagList } from "../../components/tag-list";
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
  const save = useMemo(() => createThoughtSave(api, id, (thoughtId) => { createdId.current = thoughtId; }, draftKey), [api, draftKey, id]);
  const saver = useAutosave(draftKey, save, (status) => {
    setSaveStatus(status);
    // Only a failure pops the toast; saving and saved show inline in the footer.
    setStatus(status === "Save failed" ? status : "", status === "Save failed" ? "error" : "default");
    if (status === "Saved securely" && createdId.current !== null) {
      const thoughtId = createdId.current;
      createdId.current = null;
      forgetThoughtCreate(draftKey);
      router.replace(`/thoughts/${thoughtId}`);
    }
  });

  useEffect(() => {
    if (!saver) return;
    const controller = new AbortController();
    setLoadedKey("");
    setError("");
    setCorruptDraft(null);
    Promise.all([
      api<ThoughtType[]>("/api/thought-types", { signal: controller.signal }),
      id === null ? Promise.resolve(null) : api<Thought>(`/api/thoughts/${id}`, { signal: controller.signal })
    ]).then(([loadedTypes, saved]) => {
      if (controller.signal.aborted) return;
      const rawDraft = saver.restore();
      if (id === null && rawDraft === null) forgetThoughtCreate(draftKey);
      let next = saved ?? emptyThought;
      if (rawDraft !== null) {
        try { next = parseThoughtDraft(rawDraft); }
        catch { setCorruptDraft(rawDraft); }
        setSaveStatus("Save failed");
        setStatus("Save failed", "error");
      }
      setTypes(loadedTypes);
      setValue(next);
      setLoadedKey(draftKey);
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

  const ready = loadedKey === draftKey && !!saver && !error && corruptDraft === null;
  const change = (next: ThoughtDraft) => { setValue(next); saver?.input(JSON.stringify(next)); };

  return <>
    <PageHeading>{id === null ? "New thought" : "Edit thought"}</PageHeading>
    <p className="page-intro">Write it down before it slips away.</p>
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => setRevision((value) => value + 1)}>Retry thought</button></div>}
    {corruptDraft !== null && <div role="alert" className="thought-draft-error"><p>Your saved draft could not be read. It remains in this browser. Copy it below before editing this thought.</p><pre>{corruptDraft}</pre></div>}
    {!ready && !error && corruptDraft === null && <p role="status">Loading thought…</p>}
    <div className="thought-editor">
      <label htmlFor="thought-type">Thought type</label>
      <select id="thought-type" disabled={!ready} value={ready ? value.typeId ?? "" : ""} onChange={(event) => change({ ...value, typeId: event.target.value ? Number(event.target.value) : null })}>
        <option value="">Uncategorized</option>
        {types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
      </select>
      <label htmlFor="thought-title">Title (optional)</label>
      <input id="thought-title" maxLength={200} disabled={!ready} value={ready ? value.title ?? "" : ""} onChange={(event) => change({ ...value, title: event.target.value || null })} />
      <label htmlFor="thought-content">Thought</label>
      <textarea id="thought-content" rows={16} disabled={!ready} value={ready ? value.content : ""} onChange={(event) => change({ ...value, content: event.target.value })} />
      {ready && parseTags(`${value.title ?? ""} ${value.content}`).length > 0 && <p className="tags-in"><span>Tags in this thought</span><TagList text={`${value.title ?? ""} ${value.content}`} /></p>}
      <div className="editor-footer">
        <span className="saved" role="status">{saveStatus === "Saving" ? "Saving…" : saveStatus === "Saved securely" ? <>{icons.check}Saved</> : saveStatus === "Save failed" ? "Not saved" : ""}</span>
        {saveStatus === "Save failed" && corruptDraft === null && <button type="button" disabled={!ready} onClick={() => { void saver?.flush(); }}>Retry save</button>}
        {id !== null && <button type="button" className="danger" disabled={!ready} onClick={() => setDeleting(true)}>Delete thought</button>}
      </div>
    </div>
    {deleting && id !== null && <ConfirmDialog title="Please confirm" description="Delete this thought? This cannot be undone." confirmLabel="Delete thought" onClose={() => setDeleting(false)} onConfirm={async () => {
      await api<null>(`/api/thoughts/${id}`, { method: "DELETE" });
      router.push("/thoughts");
    }} />}
  </>;
}
