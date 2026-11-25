"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useDaybook } from "../../components/app-shell";
import { isIosDevice, isStandaloneApp } from "../../lib/install";
import { localSubscription, reminderCardState, reminderMode, saveAction, saveReminder, turnOffReminder } from "../../lib/push";
import type { Reminder } from "../../lib/types";

const never = () => () => {};
const isIos = () => isIosDevice(navigator.userAgent, navigator.maxTouchPoints);

function readEnv() {
  const hasPush = process.env.NODE_ENV === "production" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  return {
    hasPush,
    permission: ("Notification" in window ? Notification.permission : "default") as NotificationPermission,
    deviceZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  };
}

type Loaded = { reminder: Reminder; sub: PushSubscription | null };

export function ReminderCard({ restoring }: { restoring: boolean }) {
  const { api, setStatus } = useDaybook();
  const ios = useSyncExternalStore(never, isIos, () => false);
  const standalone = useSyncExternalStore(never, isStandaloneApp, () => false);
  const loadVersion = useRef(0);
  const [env, setEnv] = useState<ReturnType<typeof readEnv> | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [startTicked, setStartTicked] = useState(false);
  const [ticked, setTicked] = useState(false);
  const [time, setTime] = useState("20:00");
  const [pending, setPending] = useState(false);

  const apply = useCallback((reminder: Reminder, sub: PushSubscription | null, deviceZone: string) => {
    const start = reminderCardState({ reminder, localSubscribed: sub !== null, deviceZone }).ticked;
    setData({ reminder, sub });
    setStartTicked(start);
    setTicked(start);
    setTime(reminder.time ?? "20:00");
  }, []);

  // quiet keeps the form mounted, so focus stays on Save while the server state is re-read. State is set only once the
  // requests settle; a visible reload (Retry) clears the card itself before calling this.
  const load = useCallback(async (quiet = false) => {
    const revision = ++loadVersion.current;
    const next = readEnv();
    try {
      const sub = next.hasPush ? await localSubscription(navigator.serviceWorker) : null;
      const reminder = sub
        ? await api<Reminder>("/api/reminder/device", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) })
        : await api<Reminder>("/api/reminder");
      if (revision !== loadVersion.current) return;
      setEnv(next);
      apply(reminder, sub, next.deviceZone);
    } catch {
      if (revision !== loadVersion.current) return;
      setEnv(next);
      if (!quiet) setFailed(true);
    }
  }, [api, apply]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() sets state only after its requests settle; the rule cannot see past the await
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not a DOM node: cleanup wants its latest value
    return () => { loadVersion.current++; };
  }, [load]);

  const turnOff = async (subscription: PushSubscription | null) => {
    setPending(true);
    try {
      await turnOffReminder({ api, setStatus, subscription });
      await load(true);
    } finally { setPending(false); }
  };

  const submit = async () => {
    if (!data || !env) return;
    const action = saveAction(startTicked, ticked);
    if (action === "none") return;
    setPending(true);
    try {
      if (action === "turn-off") await turnOff(data.sub);
      else {
        const saved = await saveReminder({ notification: Notification, serviceWorker: navigator.serviceWorker, api, setStatus }, { time, timeZone: env.deviceZone, publicKey: data.reminder.publicKey ?? "" });
        setEnv(readEnv());
        if (saved) apply(saved, await localSubscription(navigator.serviceWorker), env.deviceZone);
      }
    } finally { setPending(false); }
  };

  const mode = data && env ? reminderMode({ configured: data.reminder.publicKey !== null, hasPush: env.hasPush, isIos: ios, standalone, permission: env.permission }) : null;
  const state = data && env ? reminderCardState({ reminder: data.reminder, localSubscribed: data.sub !== null, deviceZone: env.deviceZone }) : null;
  // "Turn off reminders" unmounts with the summary in the blocked and iOS-install views; hand focus to the heading rather than dropping it on <body>.
  const heading = useRef<HTMLHeadingElement>(null);
  const hadSummary = useRef(false);
  const hasSummary = Boolean(state?.summary);
  useEffect(() => {
    if (hadSummary.current && !hasSummary && mode !== "ready" && document.activeElement === document.body) heading.current?.focus();
    hadSummary.current = hasSummary;
  });
  const blocked: Record<string, string> = {
    "not-configured": "Reminders aren't set up on this server yet.",
    unsupported: "This browser can't show reminders.",
    denied: "Notifications are blocked for Dearo. Allow them in this browser's site settings, then reload this page."
  };

  return <section className="settings-card" aria-labelledby="reminder-heading">
    <h2 id="reminder-heading" ref={heading} tabIndex={-1}>Daily reminder</h2>
    <p>One nudge a day to write, sent only when today&apos;s entry is still empty. Your browser&apos;s push service can tell which days a reminder was sent.</p>
    {failed && <div role="alert"><p>Could not load the reminder.</p><button type="button" onClick={() => { setData(null); setFailed(false); void load(); }}>Retry reminder</button></div>}
    {!data && !failed && <p role="status">Loading reminder…</p>}
    {mode && mode !== "ready" && <>
      {mode === "ios-install"
        ? <p className="install-hint">Add Dearo to your Home Screen (iOS 16.4 or later), open it from there and sign in, then turn reminders on.</p>
        : <p>{blocked[mode]}</p>}
      {state?.summary && <>
        <p>{state.summary}</p>
        <button type="button" disabled={pending || restoring} onClick={() => { void turnOff(null); }}>Turn off reminders</button>
      </>}
    </>}
    {mode === "ready" && state && env && <form className="type-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <label><input type="checkbox" checked={ticked} onChange={(event) => setTicked(event.currentTarget.checked)} disabled={pending || restoring} /> Remind me to write</label>
      <label>Reminder time <input type="time" value={time} onChange={(event) => setTime(event.currentTarget.value)} required disabled={pending || restoring} /></label>
      <button className="primary" type="submit" disabled={saveAction(startTicked, ticked) === "none" || pending || restoring}>Save reminder</button>
      <p>Sent at this time in {env.deviceZone}. Never includes what you wrote.</p>
      {state.note && <p>{state.note}</p>}
      {state.zoneNote && <p>{state.zoneNote}</p>}
    </form>}
  </section>;
}
