"use client";

import { useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { icons } from "../../components/icons";
import { useResetOn } from "../../components/use-reset-on";
import type { WishlistItem } from "../../lib/types";
import { parseExactProgress, progressForKey, progressStep, stepProgress, wishlistGroup, wishlistGroupLabel, wishlistMeta, wishlistWhen, type WishlistGroup } from "../../lib/wishlist";
import styles from "./wishlist-row.module.css";

const quickChoices = [25, 50, 75, 100];

const glyph = (paths: ReactNode) => <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">{paths}</svg>;

const groupGlyph: Record<WishlistGroup, ReactNode> = {
  active: glyph(<><circle cx="8" cy="8" r="5.5" /><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" className={styles.glyphFill} /></>),
  complete: glyph(<path d="m3.5 8.5 3 3 6-7" />),
  dropped: glyph(<path d="M6 4v8M10 4v8" />)
};

const minus = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon"><path d="M6 12h12" /></svg>;
const chevron = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon"><path d="m6 9 6 6 6-6" /></svg>;

export type WishlistRowActions = {
  onToggle(): void;
  onProgress(value: number): void;
  onOpenExact(): void;
  onComplete(): void;
  onSetAside(): void;
  onBringBack(): void;
  onEdit(): void;
  onExtend(): void;
};

export function WishlistRow({ item, today, progress, showGlyph, open, busy, actions }: {
  item: WishlistItem;
  today: string;
  progress: number;
  showGlyph: boolean;
  open: boolean;
  busy: boolean;
  actions: WishlistRowActions;
}) {
  const group = wishlistGroup(item);
  const working = group === "active";
  const titleId = `wishlist-heading-${item.id}`;
  const panelId = `wishlist-panel-${item.id}`;
  const named = (label: string) => <>{label}<span className="visually-hidden"> {item.title}</span></>;
  const stepKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = progressForKey(progress, event.key);
    if (next === null) return;
    event.preventDefault();
    if (next !== progress) actions.onProgress(next);
  };
  const step = (delta: number, blocked: boolean) => () => { if (!blocked) actions.onProgress(stepProgress(progress, delta)); };

  return <article id={`wishlist-item-${item.id}`} tabIndex={-1} aria-labelledby={titleId} className={styles.row} data-group={group} data-open={open || undefined} data-glyph={showGlyph || undefined}>
    <div className={styles.head}>
      {showGlyph && <span className={styles.glyph}>{groupGlyph[group]}<span className="visually-hidden">{wishlistGroupLabel[group]}</span></span>}
      <div className={styles.main}>
        <h2 id={titleId} className={styles.title}>{item.title}</h2>
        <p className={styles.meta}>{wishlistMeta(item, today)}</p>
        {item.notes && <p className={styles.note}>{item.notes}</p>}
      </div>
      <div className={styles.progress}>
        <span className={styles.bar} aria-hidden="true" style={{ "--progress": `${progress}%` } as CSSProperties} />
        {working ? <div className={styles.stepper} role="group" aria-label={`Progress for ${item.title}`} onKeyDown={stepKey}>
          <button type="button" className={styles.step} aria-label={`${progressStep} percent less`} aria-disabled={progress === 0} onClick={step(-progressStep, progress === 0)}>{minus}</button>
          <button type="button" className={styles.value} aria-label={`${progress}%, set an exact percent`} onClick={actions.onOpenExact}>{progress}%</button>
          <button type="button" className={styles.step} aria-label={`${progressStep} percent more`} aria-disabled={progress === 100} onClick={step(progressStep, progress === 100)}>{icons.plus}</button>
        </div> : <span className={styles.percent}>{progress}%</span>}
      </div>
      {working && item.state === "overdue"
        ? <p className={`${styles.when} ${styles.late}`}><span className={styles.lateLabel}>{icons.alert}Past its end date</span><span>{wishlistWhen(item, today)}</span></p>
        : <p className={styles.when}>{wishlistWhen(item, today)}</p>}
      <button type="button" className={styles.chevron} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={actions.onToggle}>
        {chevron}<span className="visually-hidden">Actions for {item.title}</span>
      </button>
      {working && progress === 100 && !open && <div className={styles.finish}>
        <button type="button" className="secondary" disabled={busy} onClick={actions.onComplete}>{icons.check}{named("Mark complete")}</button>
      </div>}
    </div>
    {open && <WishlistRowPanel id={panelId} item={item} group={group} progress={progress} busy={busy} named={named} actions={actions} />}
  </article>;
}

function WishlistRowPanel({ id, item, group, progress, busy, named, actions }: {
  id: string;
  item: WishlistItem;
  group: WishlistGroup;
  progress: number;
  busy: boolean;
  named(label: string): ReactNode;
  actions: WishlistRowActions;
}) {
  const [exact, setExact] = useState(String(progress));
  const [invalid, setInvalid] = useState(false);
  useResetOn([progress], () => { setExact(String(progress)); setInvalid(false); });
  const exactId = `wishlist-exact-${item.id}`;
  const setExactProgress = (event: FormEvent) => {
    event.preventDefault();
    const value = parseExactProgress(exact);
    setInvalid(value === null);
    if (value !== null && value !== progress) actions.onProgress(value);
  };

  return <div id={id} className={styles.panel}>
    {item.notes && <p className={styles.fullNote}>{item.notes}</p>}
    {group === "active" ? <>
      <div className={styles.quick} role="group" aria-label={`Quick progress for ${item.title}`}>
        {quickChoices.map((value) => <button key={value} type="button" className={styles.choice} aria-pressed={progress === value} onClick={() => { setExact(String(value)); actions.onProgress(value); }}>{value}%</button>)}
      </div>
      <form className={styles.exact} onSubmit={setExactProgress} noValidate>
        <label htmlFor={exactId} className="field-label">Set an exact percent</label>
        <div className={styles.exactRow}>
          <input id={exactId} type="number" inputMode="numeric" min={0} max={100} step={1} value={exact} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${exactId}-error` : undefined} className={styles.number} onChange={(event) => { setExact(event.target.value); setInvalid(false); }} />
          <span className={styles.unit} aria-hidden="true">%</span>
          <button type="submit" className="secondary">Set</button>
        </div>
        {invalid && <p id={`${exactId}-error`} className="field-error">Enter a whole number from 0 to 100.</p>}
      </form>
      <p className="field-hint">Mark complete moves it to Done, and Undo stays on screen for a few seconds.</p>
      <div className={styles.actions}>
        {item.state === "overdue" && <button type="button" className="secondary" onClick={actions.onExtend}>{icons.calendar}{named("Extend end date")}</button>}
        <button type="button" className="secondary" disabled={busy} onClick={actions.onComplete}>{icons.check}{named("Mark complete")}</button>
        <button type="button" className="plain" disabled={busy} onClick={actions.onSetAside}>{named("Set aside")}</button>
        <button type="button" className="plain" onClick={actions.onEdit}>{named("Edit")}</button>
      </div>
    </> : <div className={styles.actions}>
      <button type="button" className="secondary" disabled={busy} onClick={actions.onBringBack}>{named("Bring back")}</button>
      <button type="button" className="plain" onClick={actions.onEdit}>{named("Edit")}</button>
    </div>}
  </div>;
}
