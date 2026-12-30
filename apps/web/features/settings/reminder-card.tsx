"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNowment } from "../../components/app-shell";
import { browserTimeZone } from "../../lib/api";
import { isIosDevice, isStandaloneApp } from "../../lib/install";
import { localSubscription, reminderCardState, reminderMode, saveReminder, turnOffReminder } from "../../lib/push";
import type { Reminder } from "../../lib/types";
import { Row, SaveNote, frameStyles, useSettingsSummary, type SaveState } from "./settings-frame";
import { parseTime, showTime } from "./settings-model";
import styles from "./reminder-card.module.css";

const never = () => () => {};
const isIos = () => isIosDevice(navigator.userAgent, navigator.maxTouchPoints);

function readEnv() {
  const hasPush = process.env.NODE_ENV === "production" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  return {
    hasPush,
    permission: ("Notification" in window ? Notification.permission : "default") as NotificationPermission,
    deviceZone: browserTimeZone() || "UTC"
  };
}

type Loaded = { reminder: Reminder; sub: PushSubscription | null };

export function ReminderCard({ restoring }: { restoring: boolean }) {
  const { api, setStatus } = useNowment();
  const { reportReminder } = useSettingsSummary();
  const ios = useSyncExternalStore(never, isIos, () => false);
  const standalone = useSyncExternalStore(never, isStandaloneApp, () => false);
  const latestLoad = useRef<AbortController | null>(null);
  const saveRun = useRef(0);
  const [env, setEnv] = useState<ReturnType<typeof readEnv> | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [startTicked, setStartTicked] = useState(false);
  const [ticked, setTicked] = useState(false);
  const [time, setTime] = useState("20:00");
  const [timeError, setTimeError] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<SaveState>(null);
  const [testNote, setTestNote] = useState("");

  const apply = useCallback((reminder: Reminder, sub: PushSubscription | null, deviceZone: string) => {
    const start = reminderCardState({ reminder, localSubscribed: sub !== null, deviceZone }).ticked;
    setData({ reminder, sub });
    setStartTicked(start);
    setTicked(start);
    setTime(reminder.time ?? "20:00");
    setTimeError("");
    reportReminder(reminder);
  }, [reportReminder]);

  const startLoad = useCallback(() => {
    latestLoad.current?.abort();
    const controller = new AbortController();
    latestLoad.current = controller;
    return controller;
  }, []);
  const readReminder = useCallback(async () => {
    const next = readEnv();
    try {
      const sub = next.hasPush ? await localSubscription(navigator.serviceWorker) : null;
      const reminder = sub
        ? await api<Reminder>("/api/reminder/device", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) })
        : await api<Reminder>("/api/reminder");
      return { env: next, loaded: { reminder, sub } };
    } catch {
      return { env: next, loaded: null };
    }
  }, [api]);
  const showLoaded = useCallback(({ env: next, loaded }: Awaited<ReturnType<typeof readReminder>>, quiet: boolean) => {
    setEnv(next);
    if (loaded) apply(loaded.reminder, loaded.sub, next.deviceZone);
    else if (!quiet) setFailed(true);
  }, [apply]);
  const load = async (quiet = false) => {
    const controller = startLoad();
    const result = await readReminder();
    if (!controller.signal.aborted) showLoaded(result, quiet);
  };

  useEffect(() => {
    const controller = startLoad();
    void readReminder().then((result) => { if (!controller.signal.aborted) showLoaded(result, false); });
    return () => controller.abort();
  }, [readReminder, showLoaded, startLoad]);

  const turnOff = async (subscription: PushSubscription | null) => {
    setPending(true);
    try {
      await turnOffReminder({ api, setStatus, subscription });
      await load(true);
    } finally { setPending(false); }
  };

  const save = async (nextTime: string) => {
    if (!data || !env) return;
    const mine = ++saveRun.current;
    setPending(true);
    setSaved("saving");
    let ok = false;
    try {
      const result = await saveReminder({ notification: Notification, serviceWorker: navigator.serviceWorker, api, setStatus }, { time: nextTime, timeZone: env.deviceZone, publicKey: data.reminder.publicKey ?? "" });
      setEnv(readEnv());
      if (result) { apply(result, await localSubscription(navigator.serviceWorker), env.deviceZone); ok = true; }
      else setTicked(startTicked);
    } finally {
      setPending(false);
      if (mine === saveRun.current) setSaved(ok ? "saved" : null);
    }
  };

  const toggle = (checked: boolean) => {
    setTestNote("");
    if (checked) {
      const parsed = parseTime(time);
      if (!parsed) { setTimeError("Enter a time like 9:30 pm or 21:30."); return; }
      setTicked(true);
      void save(parsed);
    } else {
      setTicked(false);
      setSaved(null);
      if (startTicked && data) void turnOff(data.sub);
    }
  };

  const commitTime = () => {
    const parsed = parseTime(time);
    if (!parsed) { setTimeError("Enter a time like 9:30 pm or 21:30."); return; }
    setTimeError("");
    setTime(showTime(parsed, time));
    if (startTicked && parsed !== data?.reminder.time) void save(parsed);
  };

  const sendTest = async () => {
    setTestNote("");
    try {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification("Nowment", { body: "A moment to write today's entry.", icon: "/icon-192.png", tag: "daily-reminder" });
      setTestNote("Test sent. It should appear in a moment.");
    } catch {
      setTestNote("This browser could not show the test.");
    }
  };

  const mode = data && env ? reminderMode({ configured: data.reminder.publicKey !== null, hasPush: env.hasPush, isIos: ios, standalone, permission: env.permission }) : null;
  const state = data && env ? reminderCardState({ reminder: data.reminder, localSubscribed: data.sub !== null, deviceZone: env.deviceZone }) : null;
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
    denied: "Notifications are blocked for Nowment. Allow them in this browser's site settings, then reload this page."
  };
  const busy = pending || restoring;
  const permissionText = env?.permission === "granted" ? "Allowed in this browser" : "Not asked yet. Nowment asks when you turn reminders on.";

  return <section className={`leaf ${frameStyles.pane}`} aria-labelledby="reminder-heading">
    <div className={frameStyles.paneHead}>
      <h2 id="reminder-heading" ref={heading} tabIndex={-1} className={frameStyles.paneTitle}>Daily reminder</h2>
      <p className={frameStyles.paneText}>One nudge a day, sent only when today&apos;s page is still empty.</p>
    </div>
    {failed && <div role="alert" className={styles.notice}><p>Could not load the reminder.</p><button className="secondary" type="button" onClick={() => { setData(null); setFailed(false); void load(); }}>Retry reminder</button></div>}
    {!data && !failed && <p className={frameStyles.saveNote} role="status">Loading reminder…</p>}
    {mode && mode !== "ready" && <div className={styles.notice}>
      {mode === "ios-install"
        ? <p>Add Nowment to your Home Screen (iOS 16.4 or later), open it from there and sign in, then turn reminders on.</p>
        : <p>{blocked[mode]}</p>}
      {state?.summary && <>
        <p>{state.summary}</p>
        <div className={frameStyles.actions}><button className="secondary" type="button" disabled={busy} onClick={() => { void turnOff(null); }}>Turn off reminders</button></div>
      </>}
    </div>}
    {mode === "ready" && state && env && <>
      <Row label="Remind me to write" htmlFor="reminder-on" help="Turn it off any time; nothing you wrote is touched.">
        <span className={styles.switch}>
          <input id="reminder-on" type="checkbox" role="switch" className={styles.switchInput} checked={ticked} disabled={busy} aria-describedby="reminder-saved" onChange={(event) => toggle(event.currentTarget.checked)} />
          <span className={styles.switchTrack} aria-hidden="true" />
          <span className={styles.switchState} aria-hidden="true">{ticked ? "On" : "Off"}</span>
        </span>
      </Row>
      <Row label="Reminder time" htmlFor="reminder-time" help={<>Like 9:30 pm or 21:30. Sent at this time in {env.deviceZone}. It never includes what you wrote.</>}>
        <div className={styles.timeField}>
          <input id="reminder-time" className={styles.time} inputMode="numeric" autoComplete="off" maxLength={10} value={time} aria-invalid={timeError ? true : undefined} aria-describedby={timeError ? "reminder-time-error" : undefined} disabled={busy} onChange={(event) => { setTime(event.currentTarget.value); setTimeError(""); }} onBlur={commitTime} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commitTime(); } }} />
          {timeError && <p id="reminder-time-error" className="field-error" role="alert">{timeError}</p>}
        </div>
      </Row>
      {state.zoneNote && <Row label="Time zone" help={state.zoneNote}>
        <button className="secondary" type="button" disabled={busy || !ticked} onClick={() => { const parsed = parseTime(time); if (parsed) void save(parsed); }}>Switch to {env.deviceZone}</button>
      </Row>}
      <Row label="Notifications on this device" help="Your browser's push service can tell which days a reminder was sent.">
        <p className={styles.permission}>{permissionText}</p>
        {startTicked && env.permission === "granted" && <button className="secondary" type="button" disabled={busy} onClick={() => { void sendTest(); }}>Send a test</button>}
      </Row>
      {testNote && <p className={frameStyles.saveNote} role="status">{testNote}</p>}
      {state.note && <p className={styles.note}>{state.note}</p>}
      <SaveNote id="reminder-saved" state={saved} />
    </>}
  </section>;
}
