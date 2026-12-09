"use client";

import { useId, useState, type FormEvent } from "react";
import { useDaybook } from "./app-shell";
import { locate, makePlace, savePlace, mapUrl, PLACE_LABEL_MAX, placeText, coordinatesText, type Place, type Position } from "../lib/place";
import styles from "./place-control.module.css";

const failure = (cause: unknown, fallback: string) => (cause instanceof Error && cause.message) || fallback;

export function PlaceControl({ path, initial, subject }: { path: string; initial: Place | null; subject: string }) {
  const { api, setStatus } = useDaybook();
  const ids = useId();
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
  };

  const store = async (next: Place | null) => {
    setSaving(true);
    setError("");
    try {
      const saved = await savePlace(api, path, next);
      setPlace(saved);
      setEditing(false);
      setStatus(saved ? "Place saved." : "Place removed.");
      return true;
    } catch (cause) {
      setError(failure(cause, "Dearo couldn't save the place. Try again."));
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

  return <section className={styles.place} aria-labelledby={`${ids}-heading`}>
    <h2 id={`${ids}-heading`} className={styles.heading}>Place</h2>
    {!editing && place && <div className={styles.shown}>
      <p className={styles.name}>{placeText(place)}</p>
      <div className={styles.actions}>
        {link && <a href={link} target="_blank" rel="noopener noreferrer">Open in OpenStreetMap</a>}
        <button type="button" className="plain" onClick={start} disabled={saving}>Change</button>
        <button type="button" className="plain" onClick={() => void store(null)} disabled={saving}>Remove place</button>
      </div>
    </div>}
    {!editing && !place && <button type="button" onClick={start}>Add place</button>}
    {editing && <form className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
      <label htmlFor={`${ids}-label`}>Place name (optional with your location)</label>
      <input id={`${ids}-label`} value={label} maxLength={PLACE_LABEL_MAX} autoComplete="off" placeholder={`Where was ${subject}?`} onChange={(event) => setLabel(event.target.value)} />
      <div className={styles.actions}>
        <button type="button" onClick={() => void findMe()} disabled={locating || saving}>{locating ? "Finding your location…" : position ? "Find my location again" : "Use my location"}</button>
        {position && <button type="button" className="plain" onClick={() => setPosition(null)} disabled={saving}>Leave out the location</button>}
      </div>
      {position && <p className={styles.found} role="status">Location {found}, within about {position.accuracy < 1000 ? `${Math.round(position.accuracy)} m` : `${(position.accuracy / 1000).toFixed(1)} km`}.</p>}
      <p className={styles.hint}>Dearo stores the location to about 11 m and encrypts it with your journal. It asks your device once and never tracks you.</p>
      <div className={styles.actions}>
        <button type="submit" className="primary" disabled={saving || locating}>{saving ? "Saving…" : "Save place"}</button>
        <button type="button" onClick={() => { setEditing(false); setError(""); }} disabled={saving}>Cancel</button>
      </div>
    </form>}
    {error && <p className={styles.error} role="alert">{error}</p>}
  </section>;
}
