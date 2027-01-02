"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { useNowment } from "./app-shell";
import { icons } from "./icons";
import { usePopover } from "./use-popover";
import { useResetOn } from "./use-reset-on";
import {
  deleteMedia, formatDuration, listMedia, MAX_AUDIO_SECONDS, mediaMessages, openMedia, openMeta, prepareAudio, preparePhoto, recorderType, uploadMedia,
  type MediaItem, type MediaMeta, type MediaOwner, type Prepared
} from "../lib/media";
import { mediaUploads } from "../lib/media-uploads";
import styles from "./media-strip.module.css";

type Shown = { item: MediaItem; meta: MediaMeta | null; thumb?: string; audio?: string };

type Recording = { recorder: MediaRecorder; stream: MediaStream; started: number };

const UNDO_MS = 6000;

const keyOf = (owner: MediaOwner) => "date" in owner ? `d:${owner.date}` : `t:${owner.thoughtId}`;

const ownerOf = (key: string): MediaOwner => key.startsWith("d:") ? { date: key.slice(2) } : { thoughtId: Number(key.slice(2)) };

type Pending = { entry: Shown; index: number; timer: ReturnType<typeof setTimeout> };

export function MediaStrip({ owner, subject, editable = true, compact = false }: { owner: MediaOwner; subject: string; editable?: boolean; compact?: boolean }) {
  const { plainApi, userId, vault } = useNowment();
  const ids = useId();
  const { open: menuOpen, toggle: toggleMenu, close: closeMenu, rootRef: menuRoot, buttonRef: menuButton } = usePopover();
  const stopButton = useRef<HTMLButtonElement>(null);
  const wasRecording = useRef(false);
  const [shown, setShown] = useState<Shown[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [draft, setDraft] = useState<{ prepared: Prepared; preview: string; caption: string } | null>(null);
  const [uploads, setUploads] = useState(mediaUploads.list);
  const [savedPhoto, setSavedPhoto] = useState(false);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [undo, setUndo] = useState<Pending | null>(null);
  const pending = useRef<Pending | null>(null);
  const [viewer, setViewer] = useState<{ url: string; alt: string; width: number; height: number } | null>(null);
  const urls = useRef(new Set<string>());
  const dialog = useRef<HTMLDialogElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const ownerKey = keyOf(owner);

  const remember = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob);
    urls.current.add(url);
    return url;
  }, []);

  const forget = useCallback((url?: string) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  }, []);

  useEffect(() => () => {
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current.clear();
  }, []);

  const describe = useCallback(async (item: MediaItem, signal?: AbortSignal): Promise<Shown> => {
    let meta: MediaMeta | null = null;
    try { meta = await openMeta(vault, item); } catch { return { item, meta: null }; }
    if (item.kind !== "photo" || item.thumbBytes === 0) return { item, meta };
    try { return { item, meta, thumb: remember(await openMedia(vault, item, meta, true, undefined, signal)) }; } catch { return { item, meta }; }
  }, [remember, vault]);

  useResetOn([ownerKey], () => {
    setState("loading");
    setShown([]);
    setMessage("");
    setSavedPhoto(false);
  });

  useEffect(() => mediaUploads.watch((saved) => {
    setUploads(mediaUploads.list());
    if (!saved || keyOf(saved.upload.owner) !== ownerKey) return;
    const { item, upload: { prepared } } = saved;
    const entry: Shown = { item, meta: prepared.meta, thumb: remember(prepared.thumb ?? prepared.file) };
    setShown((current) => current.some((candidate) => candidate.item.id === item.id) ? current : [...current, entry]);
    setSavedPhoto(true);
  }), [ownerKey, remember]);

  useEffect(() => {
    const controller = new AbortController();
    listMedia(plainApi, ownerOf(ownerKey), controller.signal)
      .then(async (list) => {
        const described = await Promise.all(list.items.map((item) => describe(item, controller.signal)));
        if (controller.signal.aborted) return;
        for (const entry of described) if (entry.thumb) mediaUploads.found(entry.item.id);
        setUploads(mediaUploads.list());
        setShown((current) => [...described, ...current.filter((entry) => !described.some(({ item }) => item.id === entry.item.id))]);
        setState("ready");
      })
      .catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [describe, ownerKey, plainApi]);

  const fail = (error: unknown) => setMessage(error instanceof Error && error.message ? error.message : "Nowment couldn't save that. Try again.");

  const save = async (prepared: Prepared, label: string) => {
    setBusy(label);
    setMessage("");
    try {
      const item = await mediaUploads.inTurn(() => uploadMedia(plainApi, vault, owner, prepared));
      const entry: Shown = { item, meta: prepared.meta, thumb: prepared.thumb ? remember(prepared.thumb) : undefined };
      setShown((current) => [...current, entry]);
      return true;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      setBusy("");
    }
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setMessage("");
    setBusy("Preparing photo…");
    try {
      const prepared = await preparePhoto(file);
      setDraft({ prepared, preview: remember(prepared.thumb ?? prepared.file), caption: "" });
    } catch (error) {
      fail(error);
    } finally {
      setBusy("");
    }
  };

  const focusAdd = () => requestAnimationFrame(() => menuButton.current?.focus());

  const addDraft = () => {
    if (!draft) return;
    const prepared = { ...draft.prepared, meta: { ...draft.prepared.meta, ...(draft.caption.trim() ? { caption: draft.caption.trim().slice(0, 300) } : {}) } };
    setMessage("");
    setSavedPhoto(false);
    mediaUploads.add({ userId, api: plainApi, vault }, owner, prepared);
    forget(draft.preview);
    setDraft(null);
    focusAdd();
  };

  const pickAudio = async (file: File | undefined) => {
    if (!file) return;
    try { await save(prepareAudio(file, file.name), "Saving audio…"); } catch (error) { fail(error); }
  };

  const stopTracks = (stream: MediaStream) => { for (const track of stream.getTracks()) track.stop(); };

  const startRecording = async () => {
    setMessage("");
    const type = typeof MediaRecorder === "undefined" ? null : recorderType((value) => MediaRecorder.isTypeSupported(value));
    if (!type || !navigator.mediaDevices?.getUserMedia) { setMessage(mediaMessages.noRecorder); return; }
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { setMessage(mediaMessages.noMicrophone); return; }
    const recorder = new MediaRecorder(stream, { mimeType: type });
    const chunks: Blob[] = [];
    const started = Date.now();
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      stopTracks(stream);
      setRecording(null);
      const blob = new Blob(chunks, { type: recorder.mimeType || type });
      if (blob.size === 0) return;
      void save(prepareAudio(blob, "", (Date.now() - started) / 1000), "Saving recording…").catch(fail);
    };
    recorder.start(1000);
    setElapsed(0);
    setRecording({ recorder, stream, started });
  };

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - recording.started) / 1000);
      setElapsed(seconds);
      if (seconds >= MAX_AUDIO_SECONDS && recording.recorder.state === "recording") recording.recorder.stop();
    }, 1000);
    return () => {
      clearInterval(timer);
      if (recording.recorder.state !== "inactive") {
        recording.recorder.onstop = null;
        recording.recorder.stop();
        stopTracks(recording.stream);
      }
    };
  }, [recording]);

  useEffect(() => {
    if (!compact) return;
    if (recording) stopButton.current?.focus();
    else if (wasRecording.current) menuButton.current?.focus();
    wasRecording.current = recording !== null;
  }, [compact, menuButton, recording]);

  const commitDelete = useCallback(() => {
    const due = pending.current;
    if (!due) return;
    pending.current = null;
    clearTimeout(due.timer);
    deleteMedia(plainApi, due.entry.item.id).catch(() => {
      setShown((current) => current.some((candidate) => candidate.item.id === due.entry.item.id) ? current : [...current.slice(0, due.index), due.entry, ...current.slice(due.index)]);
      setMessage("Nowment couldn't delete that. Try again.");
    });
    setUndo(null);
  }, [plainApi]);

  useEffect(() => () => commitDelete(), [commitDelete]);

  const remove = (entry: Shown) => {
    commitDelete();
    const index = shown.findIndex((candidate) => candidate.item.id === entry.item.id);
    setShown((current) => current.filter((candidate) => candidate.item.id !== entry.item.id));
    const next: Pending = { entry, index, timer: setTimeout(() => commitDelete(), UNDO_MS) };
    pending.current = next;
    setUndo(next);
  };

  const restore = () => {
    const due = pending.current;
    if (!due) return;
    pending.current = null;
    clearTimeout(due.timer);
    setShown((current) => [...current.slice(0, due.index), due.entry, ...current.slice(due.index)]);
    setUndo(null);
  };

  const play = async (entry: Shown) => {
    if (!entry.meta || entry.audio) return;
    setMessage("");
    try {
      const url = remember(await openMedia(vault, entry.item, entry.meta));
      setShown((current) => current.map((candidate) => candidate.item.id === entry.item.id ? { ...candidate, audio: url } : candidate));
    } catch (error) {
      fail(error);
    }
  };

  const view = async (entry: Shown, alt: string) => {
    if (!entry.meta) return;
    setMessage("");
    try {
      const url = remember(await openMedia(vault, entry.item, entry.meta));
      setViewer({ url, alt, width: entry.meta.width ?? 2048, height: entry.meta.height ?? 1536 });
      requestAnimationFrame(() => dialog.current?.showModal?.());
    } catch (error) {
      fail(error);
    }
  };

  const closeViewer = () => {
    dialog.current?.close?.();
    forget(viewer?.url);
    setViewer(null);
  };

  const altFor = (entry: Shown) => entry.meta?.caption || `Photo from ${subject}`;
  const empty = state === "ready" && shown.length === 0 && !draft;
  if (!editable && (state !== "ready" || shown.length === 0)) return null;

  const unsaved = uploads.filter((upload) => upload.userId === userId && keyOf(upload.owner) === ownerKey && !shown.some((entry) => entry.item.id === upload.id));
  const sending = unsaved.filter((upload) => upload.failure === null).length;
  const progress = sending === 1 ? "Saving photo. It is not saved yet." : sending > 1 ? `Saving ${sending} photos. They are not saved yet.` : savedPhoto && unsaved.length === 0 ? "All photos are saved." : "";

  const pickers = <>
    <input ref={photoInput} type="file" accept="image/*" hidden onChange={(event) => { void pickPhoto(event.target.files?.[0]); event.target.value = ""; }} />
    <input ref={audioInput} type="file" accept="audio/*,.webm,.m4a,.ogg" hidden onChange={(event) => { void pickAudio(event.target.files?.[0]); event.target.value = ""; }} />
  </>;

  return <section className={compact ? `${styles.strip} ${styles.compact}` : styles.strip} aria-labelledby={`${ids}-heading`}>
    <h2 id={`${ids}-heading`} className={compact ? "visually-hidden" : styles.heading}>Photos and audio</h2>
    {state === "loading" && <p className={styles.note} role="status">Loading photos and audio…</p>}
    {state === "error" && <p className={styles.note} role="alert">{"Nowment couldn't load the photos and audio. Reload to try again."}</p>}
    {shown.length + unsaved.length > 0 && <ul className={styles.items}>
      {shown.map((entry) => <li key={entry.item.id} className={entry.item.kind === "photo" ? styles.photo : styles.audio}>
        {!entry.meta ? <span className={styles.broken}>{"This attachment can't be opened."}</span>
          : entry.item.kind === "photo"
            ? <button type="button" className={styles.thumbButton} onClick={() => void view(entry, altFor(entry))} aria-label={`Open ${altFor(entry)}`}>
                {entry.thumb ? <Image src={entry.thumb} alt="" width={160} height={120} unoptimized className={styles.thumb} /> : <span className={styles.thumbMissing}>Photo</span>}
              </button>
            : entry.audio
              ? <audio controls src={entry.audio} className={styles.player} aria-label={entry.meta.name || `Recording from ${subject}`} autoPlay />
              : <button type="button" className="secondary" onClick={() => void play(entry)}>Play {entry.meta.name || "recording"}{entry.meta.duration ? ` (${formatDuration(entry.meta.duration)})` : ""}</button>}
        {entry.meta?.caption && <span className={styles.caption}>{entry.meta.caption}</span>}
        {editable && <button type="button" className={`plain ${styles.delete}`} onClick={() => remove(entry)} aria-label={`Delete ${entry.item.kind === "photo" ? altFor(entry) : entry.meta?.name || "recording"}`}>Delete</button>}
      </li>)}
      {unsaved.map(({ id, prepared, preview, failure }) => {
        const name = prepared.meta.caption || `Photo from ${subject}`;
        return <li key={id} className={failure === null ? styles.photo : `${styles.photo} ${styles.failed}`}>
          <Image src={preview} alt={name} width={160} height={120} unoptimized className={`${styles.thumb} ${styles.unsaved}`} />
          {prepared.meta.caption && <span className={styles.caption} aria-hidden="true">{prepared.meta.caption}</span>}
          {failure === null ? <span className={styles.caption}>Not saved yet</span> : <>
            <p className={styles.error} role="alert">Not saved. {failure}</p>
            <div className={styles.actions}>
              <button type="button" className="secondary" onClick={() => { mediaUploads.retry(id); focusAdd(); }}>Try again<span className="visually-hidden"> saving {name}</span></button>
              <button type="button" className="secondary" onClick={() => { mediaUploads.discard(id); setSavedPhoto(false); focusAdd(); }}>Discard<span className="visually-hidden"> {name}</span></button>
            </div>
          </>}
        </li>;
      })}
    </ul>}
    {empty && unsaved.length === 0 && editable && !compact && <p className={styles.note}>No photos or audio yet.</p>}
    {undo && <p className={styles.undo} role="status">{undo.entry.item.kind === "photo" ? "Photo deleted." : "Audio deleted."} <button type="button" className="plain" onClick={restore}>Undo</button></p>}
    {draft && <div className={styles.draft}>
      <Image src={draft.preview} alt="" width={160} height={120} unoptimized className={styles.thumb} />
      <div className="field">
        <label htmlFor={`${ids}-caption`}>Caption (optional)</label>
        <input id={`${ids}-caption`} value={draft.caption} maxLength={300} onChange={(event) => setDraft({ ...draft, caption: event.target.value })} />
        <p className={styles.note}>The caption is read aloud to screen readers and encrypted with the photo.</p>
      </div>
      <div className={styles.actions}>
        <button type="button" disabled={!!busy} onClick={addDraft}>Add photo</button>
        <button type="button" className="secondary" disabled={!!busy} onClick={() => { forget(draft.preview); setDraft(null); }}>Cancel</button>
      </div>
    </div>}
    {editable && !draft && compact && (recording
      ? <button ref={stopButton} type="button" className="secondary" onClick={() => recording.recorder.stop()}>Stop recording</button>
      : <div className="pop" ref={menuRoot}>
          <button ref={menuButton} type="button" className="secondary" aria-expanded={menuOpen} aria-controls={`${ids}-add`} disabled={!!busy} onClick={toggleMenu}>{icons.plus}Add<span className="visually-hidden"> photo or audio</span></button>
          <div id={`${ids}-add`} className="pop-menu" hidden={!menuOpen}>
            <button type="button" className="pop-menu-item" onClick={() => { closeMenu(); photoInput.current?.click(); }}>Add photo</button>
            <button type="button" className="pop-menu-item" onClick={() => { closeMenu(); void startRecording(); }}>Record audio</button>
            <button type="button" className="pop-menu-item" onClick={() => { closeMenu(); audioInput.current?.click(); }}>Add audio file</button>
          </div>
        </div>)}
    {editable && compact && pickers}
    {editable && !draft && !compact && <div className={styles.actions}>
      <button type="button" className="secondary" disabled={!!busy || !!recording} onClick={() => photoInput.current?.click()}>Add photo</button>
      {recording
        ? <button type="button" onClick={() => recording.recorder.stop()}>Stop</button>
        : <button type="button" className="secondary" disabled={!!busy} onClick={() => void startRecording()}>Record audio</button>}
      <button type="button" className="secondary" disabled={!!busy || !!recording} onClick={() => audioInput.current?.click()}>Add audio file</button>
      {pickers}
    </div>}
    {recording && <p className={styles.recording} role="status" aria-live="polite">Recording {formatDuration(elapsed)} of {formatDuration(MAX_AUDIO_SECONDS)}</p>}
    <p className={sending > 0 ? styles.note : "visually-hidden"} role="status">{progress}</p>
    {busy && <p className={styles.note} role="status">{busy}</p>}
    {message && <p className={styles.error} role="alert">{message}</p>}
    {viewer && <dialog ref={dialog} className={styles.viewer} aria-label={viewer.alt} onClose={closeViewer} onCancel={closeViewer}>
      <Image src={viewer.url} alt={viewer.alt} width={viewer.width} height={viewer.height} unoptimized className={styles.full} />
      <button type="button" className="secondary" onClick={closeViewer}>Close</button>
    </dialog>}
  </section>;
}
