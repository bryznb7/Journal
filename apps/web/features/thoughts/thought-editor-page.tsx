"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNowment } from "../../components/app-shell";
import { DraftConflict } from "../../components/draft-conflict";
import { EditorMode, type EditorView } from "../../components/editor-mode";
import { icons } from "../../components/icons";
import { Markdown } from "../../components/markdown";
import { MediaStrip } from "../../components/media-strip";
import { PageLink } from "../../components/page-link";
import { PlaceControl } from "../../components/place-control";
import type { Place } from "../../lib/place";
import { usePopover } from "../../components/use-popover";
import { useResetOn } from "../../components/use-reset-on";
import { checkAccount } from "../../lib/api";
import { accountChanged, saveFailureMessage } from "../../lib/autosave";
import { removeDraft, restoredDraftState } from "../../lib/drafts";
import { parseTags } from "../../lib/tags";
import { createThoughtSave, forgetThoughtCreate, parseThoughtDraft, thoughtDeletes, thoughtDraftText, type ThoughtDraft } from "../../lib/thoughts";
import type { Thought, ThoughtType } from "../../lib/types";
import { useAutosave } from "../journal/use-autosave";
import { ThoughtsScreen } from "./thought-list-page";
import { ThoughtMissing } from "./thought-missing";
import { addTagToLine, createdLabel, dropTag, joinTagLine, savedAtLabel, splitTagLine, thoughtsHref, type ThoughtFilters } from "./thought-view";
import { TypeDot } from "./type-dot";
import { UnsentThought } from "./unsent-thought";
import styles from "./thought-editor.module.css";

const emptyThought: ThoughtDraft = { typeId: null, title: null, content: "" };
const chevron = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon"><path d="m6 9 6 6 6-6" /></svg>;
const dots = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon"><circle cx="5.5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="18.5" cy="12" r="1.4" /></svg>;

export function ThoughtEditorPage({ id }: { id: number | null }) {
  return <Suspense fallback={<p role="status">Loading thought…</p>}>
    <ThoughtsScreen selectedId={id} editor={(props) => <ThoughtEditor id={id} typesVersion={props.typesVersion} filters={props.filters} onSaved={props.onSaved} />} />
  </Suspense>;
}

function ThoughtEditor({ id, typesVersion, filters, onSaved }: { id: number | null; typesVersion: number; filters: ThoughtFilters; onSaved(thought: Thought): void }) {
  const { api, userId, setStatus, today } = useNowment();
  const router = useRouter();
  const draftKey = `nowment:${userId}:thought:${id ?? "new"}`;
  const createdId = useRef<number | null>(null);
  const [types, setTypes] = useState<ThoughtType[]>([]);
  const [value, setValue] = useState<ThoughtDraft>(emptyThought);
  const [parts, setParts] = useState({ body: "", tagLine: "" });
  const [createdAt, setCreatedAt] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [error, setError] = useState("");
  const [missing, setMissing] = useState<{ unsent: string | null } | null>(null);
  const [corruptDraft, setCorruptDraft] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState("");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [savedFresh, setSavedFresh] = useState(true);
  const [revision, setRevision] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [view, setView] = useState<EditorView>("write");
  const { open: typeOpen, toggle: toggleType, close: closeType, rootRef: typeRoot, buttonRef: typeButton } = usePopover();
  const { open: moreOpen, toggle: toggleMore, close: closeMore, rootRef: moreRoot, buttonRef: moreButton } = usePopover();
  const [newTag, setNewTag] = useState("");
  const [tagError, setTagError] = useState("");
  const base = useRef("");
  const [conflict, setConflict] = useState<{ draft: ThoughtDraft } | null>(null);
  const save = useMemo(() => createThoughtSave((path, init) => api<Thought>(path, init), id, draftKey), [api, draftKey, id]);
  const saver = useAutosave(draftKey, async (value) => {
    const { thought, created } = await save(value);
    base.current = thought.updatedAt;
    onSaved(thought);
    if (created) createdId.current = thought.id;
  }, (status, error) => {
    setSaveStatus(status);
    if (status === "Saved securely") { setSavedAt(new Date()); setSavedFresh(true); }
    setStatus(status === "Save failed" ? saveFailureMessage(error) : status === "Account changed" ? accountChanged : "", status === "Save failed" || status === "Account changed" ? "error" : "default");
    if (status === "Saved securely" && createdId.current !== null) {
      const thoughtId = createdId.current;
      createdId.current = null;
      setLeaving(true);
      forgetThoughtCreate(draftKey);
      router.replace(`/thoughts/${thoughtId}`);
    }
  }, { base: () => base.current, verify: () => checkAccount(userId) });

  useResetOn([api, draftKey, id, revision, saver, setStatus], () => {
    if (!saver) return;
    setLoadedKey("");
    setError("");
    setMissing(null);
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
      setParts(splitTagLine(next.content));
      setCreatedAt(saved?.createdAt ?? null);
      setPlace(saved?.place ?? null);
      setLoadedKey(draftKey);
      if (resume) void saver.flush();
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && cause.name !== "AbortError") {
        if (id !== null && (cause as Error & { status?: number }).status === 404) {
          if (saver.restore() === null) setMissing({ unsent: null });
          else checkAccount(userId).then(
            () => { if (!controller.signal.aborted) setMissing({ unsent: saver.restore() }); },
            (failure: Error) => { if (!controller.signal.aborted) setError(failure.message || "Unable to load thought."); }
          );
        }
        else setError(cause.message || "Unable to load thought.");
      }
    });
    return () => controller.abort();
  }, [api, draftKey, id, revision, saver, setStatus, userId]);

  useEffect(() => {
    if (typesVersion === 0) return;
    const controller = new AbortController();
    api<ThoughtType[]>("/api/thought-types", { signal: controller.signal }).then((loaded) => { if (!controller.signal.aborted) setTypes(loaded); }, () => {});
    return () => controller.abort();
  }, [api, typesVersion]);

  useEffect(() => {
    if (!saver) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (saver.hasPending()) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saver]);

  useEffect(() => {
    if (!savedAt) return;
    const timer = window.setTimeout(() => setSavedFresh(false), 60_000);
    return () => window.clearTimeout(timer);
  }, [savedAt]);

  const ready = loadedKey === draftKey && !!saver && !error && corruptDraft === null && conflict === null && !leaving;
  const change = (next: ThoughtDraft) => { setValue(next); saver?.input(JSON.stringify(next)); };
  const changeBody = (body: string) => { setParts({ ...parts, body }); change({ ...value, content: joinTagLine(body, parts.tagLine) }); };
  const discardCorruptDraft = () => {
    removeDraft(localStorage, draftKey);
    setCorruptDraft(null);
    setSaveStatus("");
    setStatus("");
  };
  const chosenType = types.find((type) => type.id === value.typeId);
  const tags = ready ? parseTags(`${value.title ?? ""} ${value.content}`) : [];
  const removeTag = (tag: string) => {
    const next = dropTag({ title: value.title ?? "", body: parts.body, tagLine: parts.tagLine }, tag);
    setParts({ body: next.body, tagLine: next.tagLine });
    change({ ...value, title: next.title || null, content: joinTagLine(next.body, next.tagLine) });
  };
  const addTag = () => {
    if (!newTag.trim()) { setTagError(""); return; }
    const tagLine = addTagToLine(parts.tagLine, newTag);
    if (tagLine === null) { setTagError("A tag starts with a letter and uses letters, digits, - or _."); return; }
    setTagError("");
    setNewTag("");
    if (tagLine === parts.tagLine) return;
    setParts({ ...parts, tagLine });
    change({ ...value, content: joinTagLine(parts.body, tagLine) });
  };
  const onTagKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); addTag(); }
  };
  const deleteThought = () => {
    if (id === null) return;
    const thoughtId = id;
    const key = draftKey;
    closeMore(false);
    const forgetDraft = () => { try { removeDraft(localStorage, key); } catch {} };
    thoughtDeletes.schedule(thoughtId, async (leaving) => {
      if (leaving) forgetDraft();
      try {
        await api<null>(`/api/thoughts/${thoughtId}`, { method: "DELETE", keepalive: true });
        forgetDraft();
      } catch (cause) {
        setStatus(cause instanceof Error && cause.message ? cause.message : "Unable to delete thought.", "error");
        throw cause;
      }
    });
    router.push(thoughtsHref("/thoughts", filters));
  };
  if (missing && missing.unsent !== null) return <UnsentThought key={missing.unsent} draftKey={draftKey} stored={missing.unsent} filters={filters} onSaved={onSaved}
    onChanged={(left) => {
      setMissing({ unsent: left });
      window.requestAnimationFrame(() => document.getElementById("thought-leaf-title")?.focus());
    }} />;
  if (missing) return <ThoughtMissing filters={filters} />;

  const saveText = saveStatus === "Saving" ? "Saving…" : saveStatus === "Saved securely" ? (savedFresh || !savedAt ? "Saved just now" : savedAtLabel(savedAt)) : saveStatus === "Save failed" ? "Not saved" : saveStatus === "Offline" ? "Can't reach Nowment. Kept on this device, will retry" : saveStatus === "Account changed" ? accountChanged : saveStatus === "Outdated" ? "Reload to continue" : "";

  return <section className={`leaf leaf-perforated ${styles.leaf}`} aria-labelledby="thought-leaf-title">
    <h2 id="thought-leaf-title" className="visually-hidden">{id === null ? "New thought" : "Edit thought"}</h2>
    <div className={styles.top}>
      <PageLink href={thoughtsHref("/thoughts", filters)} className={styles.back}>{icons.left}Thoughts</PageLink>
      <div className={styles.typePicker} ref={typeRoot}>
        <button ref={typeButton} type="button" className={styles.typeButton} aria-expanded={typeOpen} aria-controls="thought-type-menu" disabled={!ready} onClick={toggleType}>
          <TypeDot types={types} typeId={chosenType?.id ?? null} /><span className="visually-hidden">Type: </span>{chosenType?.name ?? "No type"}{chevron}
        </button>
        <div id="thought-type-menu" className={`${styles.menu} ${styles.typeMenu}`} role="group" aria-label="Thought type" hidden={!typeOpen}>
          {[...types.map((type) => ({ id: type.id as number | null, name: type.name })), { id: null, name: "No type" }].map((option) => <button key={option.id ?? "none"} type="button" className={styles.option} aria-pressed={value.typeId === option.id}
            onClick={() => { change({ ...value, typeId: option.id }); closeType(); }}>
            <TypeDot types={types} typeId={option.id} /><span className={styles.optionName}>{option.name}</span>{value.typeId === option.id && icons.check}
          </button>)}
        </div>
      </div>
      <div className={styles.status}>
        <p className={styles.saveState} role="status">{saveStatus === "Saved securely" && icons.check}{saveText}</p>
        {saveStatus === "Save failed" && corruptDraft === null && <button type="button" className="secondary" disabled={!ready} onClick={() => { if (id === null) forgetThoughtCreate(draftKey); void saver?.flush(); }}>Retry save</button>}
        {id !== null && <div className={styles.more} ref={moreRoot}>
          <button ref={moreButton} type="button" className={styles.moreToggle} aria-expanded={moreOpen} aria-controls="thought-more" disabled={!ready} onClick={toggleMore}>{dots}More</button>
          <div id="thought-more" className={styles.menu} hidden={!moreOpen}>
            {createdAt && <p className={styles.menuNote}>{createdLabel(createdAt, today)}</p>}
            <button type="button" className={styles.menuItem} aria-describedby="thought-undo-note" onClick={deleteThought}>Delete thought</button>
            <p id="thought-undo-note" className={styles.menuNote}>You can undo this for a few seconds.</p>
          </div>
        </div>}
      </div>
    </div>
    {error && <div role="alert" className={styles.notice}><p>{error}</p><button type="button" className="secondary" onClick={() => setRevision((value) => value + 1)}>Retry thought</button></div>}
    {corruptDraft !== null && <div role="alert" className={styles.notice}><p>Your saved draft could not be read. It remains in this browser. Copy what you need from it below, then discard it to keep editing this thought.</p><pre>{corruptDraft}</pre><button type="button" onClick={discardCorruptDraft}>Discard draft</button></div>}
    {conflict !== null && <DraftConflict text={thoughtDraftText(conflict.draft)}
      onKeep={() => { removeDraft(localStorage, draftKey); setConflict(null); }}
      onUse={() => {
        setValue(conflict.draft);
        setParts(splitTagLine(conflict.draft.content));
        localStorage.setItem(`${draftKey}:base`, base.current);
        setConflict(null);
        void saver?.flush();
      }} />}
    {!ready && !error && corruptDraft === null && conflict === null && <p role="status" className={styles.loading}>Loading thought…</p>}
    <label htmlFor="thought-title" className="visually-hidden">Title (optional)</label>
    <input id="thought-title" className={styles.title} maxLength={200} placeholder="Title" disabled={!ready} value={ready ? value.title ?? "" : ""} onChange={(event) => change({ ...value, title: event.target.value || null })} />
    <label htmlFor="thought-content" className="visually-hidden">Thought</label>
    <textarea id="thought-content" className={styles.body} aria-describedby="thought-content-hint" placeholder="Write more here (optional)" hidden={view === "read"} disabled={!ready} value={ready ? parts.body : ""} onChange={(event) => changeBody(event.target.value)} />
    <p id="thought-content-hint" className="visually-hidden">A #word you type becomes a tag.</p>
    {view === "read" && (ready && parts.body.trim() ? <Markdown className={styles.read} text={parts.body} /> : <p className={styles.nothing}>Nothing written yet.</p>)}
    <div className={styles.foot}>
      <div className={styles.tags} role="group" aria-label="Tags">
        {tags.length > 0 && <ul className={styles.chips}>
          {tags.map((tag) => <li key={tag} className={styles.chip}>
            <Link href={thoughtsHref("/thoughts", { q: "", typeId: "", tag })} className={styles.chipLink}><span className="visually-hidden">Show thoughts tagged </span>#{tag}</Link>
            <button type="button" className={styles.chipRemove} aria-label={`Remove tag ${tag}`} disabled={!ready} onClick={() => removeTag(tag)}>{icons.close}</button>
          </li>)}
        </ul>}
        <span className={styles.addTag}>
          <label htmlFor="thought-add-tag" className="visually-hidden">Add a tag</label>
          <span className={styles.hash} aria-hidden="true">#</span>
          <input id="thought-add-tag" placeholder="Add a tag" maxLength={51} disabled={!ready} value={newTag} aria-invalid={tagError ? true : undefined} aria-describedby={tagError ? "thought-tag-error" : undefined}
            onChange={(event) => { setNewTag(event.target.value); setTagError(""); }} onKeyDown={onTagKey} onBlur={addTag} />
        </span>
        {tagError && <p id="thought-tag-error" className={`field-error ${styles.tagError}`}>{tagError}</p>}
      </div>
      <div className={styles.footRow}>
        <EditorMode view={view} disabled={!ready} onChange={(next) => { setView(next); if (next === "write") requestAnimationFrame(() => document.getElementById("thought-content")?.focus()); }} />
      </div>
    </div>
    {ready && id !== null && <div className={styles.attach}>
      <PlaceControl key={id} path={`/api/thoughts/${id}/place`} initial={place} subject="this thought" compact />
      <MediaStrip owner={{ thoughtId: id }} subject="this thought" compact />
    </div>}
  </section>;
}
