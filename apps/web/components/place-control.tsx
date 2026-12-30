"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useNowment } from "./app-shell";
import { usePopover } from "./use-popover";
import { locate, makePlace, savePlace, mapUrl, PLACE_LABEL_MAX, placeText, coordinatesText, type Place, type Position } from "../lib/place";
import styles from "./place-control.module.css";

const failure = (cause: unknown, fallback: string) => (cause instanceof Error && cause.message) || fallback;

const pin = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 0 0-13 0c0 5.4 6.5 11 6.5 11z" /><circle cx="12" cy="10" r="2.3" /></svg>;

export function PlaceControl({ path, initial, subject, compact = false }: { path: string; initial: Place | null; subject: string; compact?: boolean }) {
  const { api, setStatus } = useNowment();
  const ids = useId();
  const { open: menuOpen, toggle: toggleMenu, close: closeMenu, rootRef: menuRoot, buttonRef: menuButton } = usePopover();
  const addButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const settle = () => { if (compact) requestAnimationFrame(() => (menuButton.current ?? addButton.current)?.focus()); };
  const [place, setPlace] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState("");
  const [position, setPosition] = useState<Position | null>(null);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const start = () => {
    setLabel(place?.label ?? "");
    setPosition(place && place.lat !== null && place.lon !== null ? { lat: place.lat, lon: place.lon, accuracy: place.accuracy ?? 0 } : null);
    setError("");
    setEditing(true);
    if (compact) requestAnimationFrame(() => field.current?.focus());
  };

  const store = async (next: Place | null) => {
    setSaving(true);
    setError("");
    try {
      const saved = await savePlace(api, path, next);
      setPlace(saved);
      setEditing(false);
      setStatus(saved ? "Place saved." : "Place removed.");
      settle();
      return true;
    } catch (cause) {
      setError(failure(cause, "Nowment couldn't save the place. Try again."));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const findMe = async () => {
    setLocating(true);
    setError("");
    try {
      setPosition(await locate());
    } catch (cause) {
      setError(failure(cause, "Your device couldn't find where you are. Try again, or type the place."));
    } finally {
      setLocating(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    let next: Place;
    try {
      next = makePlace(label, position);
    } catch (cause) {
      setError(failure(cause, "Type a place or use your location."));
      return;
    }
    await store(next);
  };

  const link = place ? mapUrl(place) : null;
  const found = position ? coordinatesText({ ...position, label: "" }) : "";

  return <section className={compact ? styles.compact : styles.place} aria-labelledby={`${ids}-heading`}>
    <h2 id={`${ids}-heading`} className={compact ? "visually-hidden" : styles.heading}>Place</h2>
    {!editing && place && compact && <div className="pop" ref={menuRoot}>
      <button ref={menuButton} type="button" className={`chip-button ${styles.pill}`} aria-expanded={menuOpen} aria-controls={`${ids}-menu`} disabled={saving} onClick={toggleMenu}>
        {pin}<span className="visually-hidden">Place: </span><span className={styles.pillName}>{placeText(place)}</span>
      </button>
      <div id={`${ids}-menu`} className="pop-menu" hidden={!menuOpen}>
        {link && <a href={link} target="_blank" rel="noopener noreferrer" className="pop-menu-item" onClick={() => closeMenu(false)}>Open in OpenStreetMap</a>}
        <button type="button" className="pop-menu-item" onClick={() => { closeMenu(false); start(); }}>Change place</button>
        <button type="button" className="pop-menu-item" onClick={() => { closeMenu(); void store(null); }}>Remove place</button>
      </div>
    </div>}
    {!editing && place && !compact && <div className={styles.shown}>
      <p className={styles.name}>{placeText(place)}</p>
      <div className={styles.actions}>
        {link && <a href={link} target="_blank" rel="noopener noreferrer">Open in OpenStreetMap</a>}
        <button type="button" className="plain" onClick={start} disabled={saving}>Change</button>
        <button type="button" className="plain" onClick={() => void store(null)} disabled={saving}>Remove place</button>
      </div>
    </div>}
    {!editing && !place && <button ref={addButton} type="button" className={compact ? "secondary" : undefined} onClick={start}>{compact && pin}Add place</button>}
    {editing && <form className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
      <label htmlFor={`${ids}-label`}>Place name (optional with your location)</label>
      <input ref={field} id={`${ids}-label`} value={label} maxLength={PLACE_LABEL_MAX} autoComplete="off" placeholder={`Where was ${subject}?`} onChange={(event) => setLabel(event.target.value)} />
      <div className={styles.actions}>
        <button type="button" onClick={() => void findMe()} disabled={locating || saving}>{locating ? "Finding your location…" : position ? "Find my location again" : "Use my location"}</button>
        {position && <button type="button" className="plain" onClick={() => setPosition(null)} disabled={saving}>Leave out the location</button>}
      </div>
      {position && <p className={styles.found} role="status">Location {found}, within about {position.accuracy < 1000 ? `${Math.round(position.accuracy)} m` : `${(position.accuracy / 1000).toFixed(1)} km`}.</p>}
      <p className={styles.hint}>Nowment stores the location to about 11 m and encrypts it with your journal. It asks your device once and never tracks you.</p>
      <div className={styles.actions}>
        <button type="submit" className="primary" disabled={saving || locating}>{saving ? "Saving…" : "Save place"}</button>
        <button type="button" onClick={() => { setEditing(false); setError(""); settle(); }} disabled={saving}>Cancel</button>
      </div>
    </form>}
    {error && <p className={styles.error} role="alert">{error}</p>}
  </section>;
}
