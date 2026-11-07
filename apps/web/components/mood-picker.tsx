"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { checkAccount } from "../lib/api";
import { accountChanged } from "../lib/autosave";
import { MOOD_LABELS } from "../lib/review";
import type { MoodCheckin } from "../lib/types";
import { useDaybook } from "./app-shell";

type Mood = number | null;

// Optimistic, ordered writes: only the last write's failure rolls back, and queued writes re-check the account first.
export function createMoodWriter(options: {
  send(mood: Mood): Promise<void>;
  verify(): Promise<void>;
  onValue(mood: Mood): void;
  onError(message: string): void;
}) {
  let confirmed: Mood = null;
  let touched = false;
  let pending = 0;
  let stopped = false;
  let tail: Promise<void> = Promise.resolve();

  return {
    load(mood: Mood) {
      if (touched) return;
      confirmed = mood;
      options.onValue(mood);
    },
    set(mood: Mood) {
      if (stopped) {
        options.onError(accountChanged);
        return;
      }
      touched = true;
      options.onValue(mood);
      const queued = pending++ > 0;
      tail = tail.then(async () => {
        try {
          if (stopped) return;
          if (queued) {
            try {
              await options.verify();
            } catch (error) {
              if ((error as Error | null)?.message !== accountChanged) throw error;
              stopped = true;
              options.onValue(confirmed);
              options.onError(accountChanged);
              return;
            }
          }
          await options.send(mood);
          confirmed = mood;
        } catch {
          if (pending === 1) {
            options.onValue(confirmed);
            options.onError("Couldn't save mood.");
          }
        } finally {
          pending--;
        }
      });
    }
  };
}

export function MoodPicker({ date }: { date: string }) {
  const { api, userId, setStatus } = useDaybook();
  const [mood, setMood] = useState<Mood>(null);
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const writer = useMemo(() => createMoodWriter({
    send: (m) => api(`/api/mood/${date}`, m === null
      ? { method: "DELETE" }
      : { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ mood: m }) }).then(() => {}),
    verify: () => checkAccount(userId),
    onValue: setMood,
    onError: (message) => setStatus(message, "error")
  }), [api, date, userId, setStatus]);

  useEffect(() => {
    const controller = new AbortController();
    api<MoodCheckin[]>(`/api/mood?from=${date}&to=${date}`, { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted) writer.load(rows[0]?.mood ?? null); })
      .catch(() => {}); // an unloaded mood just stays unpressed
    return () => controller.abort();
  }, [api, date, writer]);

  return (
    <div className="mood" role="group" aria-labelledby={id}>
      <span className="label" id={id}>Mood</span>
      {MOOD_LABELS.map((label, index) => {
        const n = index + 1;
        return (
          <button key={n} type="button" ref={(node) => { buttons.current[index] = node; }} aria-pressed={mood === n} onClick={() => { if (mood !== n) writer.set(n); }}>
            {label}
          </button>
        );
      })}
      {mood !== null && (
        <button type="button" className="mood-clear" onClick={() => {
          const pressed = mood - 1;
          writer.set(null);
          buttons.current[pressed]?.focus(); // Clear unmounts, so keep focus on the mood it cleared
        }}>
          Clear
        </button>
      )}
    </div>
  );
}
