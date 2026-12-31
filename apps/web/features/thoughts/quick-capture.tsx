"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useNowment } from "../../components/app-shell";
import { useClientValue } from "../../components/use-client-value";
import { saveFailureMessage } from "../../lib/autosave";
import { longDay } from "../../lib/dates";
import { removeDraft } from "../../lib/drafts";
import { createThoughtSave, parseThoughtDraft, type ThoughtDraft } from "../../lib/thoughts";
import type { Thought, ThoughtType } from "../../lib/types";
import { joinCapture, splitCapture, starters } from "./thought-view";
import { TypeDot } from "./type-dot";
import styles from "./quick-capture.module.css";

export const captureInputId = "thought-capture";

type Stored = { draft: ThoughtDraft | null; blocked: boolean };

const readStored = (raw: string | null, marker: string | null): Stored => {
  if (raw === null) return { draft: null, blocked: marker === "sending" };
  try { return { draft: parseThoughtDraft(raw), blocked: marker === "sending" }; }
  catch { return { draft: null, blocked: true }; }
};

export function QuickCapture({ types, defaultTypeId, firstRun, onSaved }: {
  types: ThoughtType[];
  defaultTypeId: number | null;
  firstRun: boolean;
  onSaved(thought: Thought): void;
}) {
  const { api, userId, today } = useNowment();
  const draftKey = `nowment:${userId}:thought:new`;
  const input = useRef<HTMLTextAreaElement>(null);
  const rawDraft = useClientValue(() => { try { return localStorage.getItem(draftKey); } catch { return null; } }, null);
  const rawMarker = useClientValue(() => { try { return localStorage.getItem(`${draftKey}:created`); } catch { return null; } }, null);
  const stored = readStored(rawDraft, rawMarker);
  const [edited, setEdited] = useState<string | null>(null);
  const [typeChoice, setTypeChoice] = useState<number | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const text = edited ?? (stored.draft ? joinCapture(stored.draft) : "");
  const wanted = typeChoice !== undefined ? typeChoice : stored.draft ? stored.draft.typeId : defaultTypeId;
  const typeId = wanted !== null && types.some((type) => type.id === wanted) ? wanted : null;
  const chosen = types.find((type) => type.id === typeId);
  const blocked = (edited === null && stored.blocked) || uncertain;
  const hasText = text.trim() !== "";
  const hintId = `${captureInputId}-hint`;

  const keep = (next: string, nextType: number | null) => {
    try {
      if (next.trim()) localStorage.setItem(draftKey, JSON.stringify({ typeId: nextType, ...splitCapture(next) }));
      else if (localStorage.getItem(`${draftKey}:created`) === null) removeDraft(localStorage, draftKey);
    } catch {}
  };
  const change = (next: string) => { setEdited(next); setError(""); keep(next, typeId); };
  const pick = (next: number | null) => { setTypeChoice(next); keep(text, next); };

  const submit = async () => {
    if (saving || blocked || !hasText) return;
    const draft: ThoughtDraft = { typeId, ...splitCapture(text) };
    const value = JSON.stringify(draft);
    try { localStorage.setItem(draftKey, value); } catch {}
    setSaving(true);
    setError("");
    const save = createThoughtSave((path, init) => api<Thought>(path, init), null, draftKey);
    try {
      const { thought } = await save(value);
      try { removeDraft(localStorage, draftKey); } catch {}
      setEdited("");
      setTypeChoice(typeId);
      onSaved(thought);
      requestAnimationFrame(() => {
        const box = document.getElementById(captureInputId);
        const focused = document.activeElement;
        if (focused === document.body || box?.closest("form")?.contains(focused)) box?.focus();
      });
    } catch (cause) {
      let sending = false;
      try { sending = localStorage.getItem(`${draftKey}:created`) === "sending"; } catch {}
      if (sending) setUncertain(true);
      else setError(cause instanceof TypeError ? "Can't reach Nowment. Your thought is kept on this device; press Save again when you are back online." : saveFailureMessage(cause) === "Save failed" ? "Not saved. Your thought is kept on this device; try Save again." : saveFailureMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  const begin = (starter: { typeId: number; text: string }) => {
    setEdited(starter.text);
    setTypeChoice(starter.typeId);
    keep(starter.text, starter.typeId);
    requestAnimationFrame(() => {
      const element = input.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    });
  };

  const starterList = firstRun && !hasText ? starters(types) : [];

  return <form className={`${styles.capture} ${firstRun ? styles.firstRun : ""}`} aria-labelledby="thought-capture-title" onSubmit={(event: FormEvent) => { event.preventDefault(); void submit(); }}>
    <h2 id="thought-capture-title" className={styles.label}>
      <span className={styles.mark} aria-hidden="true" />New thought
      <time className={styles.date} dateTime={today}>{longDay(today, today)}</time>
    </h2>
    {firstRun && <p className={styles.welcome}>Keep the small things here. One line is plenty.</p>}
    <label htmlFor={captureInputId} className="visually-hidden">Your thought</label>
    <textarea ref={input} id={captureInputId} className={styles.input} rows={1} placeholder="Jot a thought…" value={text}
      readOnly={saving} disabled={blocked} aria-keyshortcuts="N" aria-describedby={hintId}
      onChange={(event) => change(event.target.value)} onKeyDown={onKeyDown} />
    {starterList.length > 0 && <div className={styles.starters}>
      <p className={styles.startersLabel} id="thought-starters">Or begin with</p>
      <ul className={styles.starterList} aria-labelledby="thought-starters">
        {starterList.map((starter) => <li key={starter.typeId}>
          <button type="button" className={styles.starter} onClick={() => begin(starter)}>
            <TypeDot types={types} typeId={starter.typeId} />
            <span className={styles.starterText}>{starter.text.trim()}…</span>
            <span className="visually-hidden">, as {starter.name}</span>
          </button>
        </li>)}
      </ul>
    </div>}
    <div className={styles.foot}>
      {hasText && types.length > 0
        ? <div className={styles.chips} role="group" aria-label="Type of the new thought">
            {types.map((type) => <button key={type.id} type="button" className={styles.chip} aria-pressed={type.id === typeId} onClick={() => pick(type.id === typeId ? null : type.id)}>
              <TypeDot types={types} typeId={type.id} />{type.name}
            </button>)}
          </div>
        : chosen && <p className={styles.chosen}><TypeDot types={types} typeId={chosen.id} /><span className="visually-hidden">Type: </span>{chosen.name}</p>}
      <button type="submit" className={hasText && !blocked ? `primary ${styles.save}` : `${styles.save} ${styles.saveMuted}`} aria-disabled={!hasText || blocked || saving}>{saving ? "Saving…" : "Save"}</button>
    </div>
    <div className={styles.hintRow}>
      <p id={hintId} className={styles.hint}>
        The first line becomes the title, and a #word becomes a tag.
        <span className={styles.keys}> <kbd>Enter</kbd> saves, <kbd>Shift</kbd> <kbd>Enter</kbd> adds a line.</span>
      </p>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {blocked && <p className={styles.error} role="alert">A new thought on this device may not have been saved. <Link href="/thoughts/new">Open it to check</Link> before you write another.</p>}
  </form>;
}
