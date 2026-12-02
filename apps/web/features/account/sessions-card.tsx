"use client";

import { useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { deviceName, lastActiveText, onlyCurrent, signedInText, withoutSession, type DeviceSession } from "../../lib/sessions";
import { Pane, frameStyles, glyphs, useSettingsSummary } from "../settings/settings-frame";
import styles from "./account.module.css";

const handheld = /android|ios|iphone|ipad/i;

export function SessionsCard() {
  const { api, signOut } = useDaybook();
  const { sessions, sessionsError, sessionsAt: now, setSessions } = useSettingsSummary();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [confirming, setConfirming] = useState(false);

  async function revoke(session: DeviceSession) {
    setBusy(session.id); setMessage(""); setError("");
    try {
      await api(`/api/account/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE" });
      setSessions((list) => list && withoutSession(list, session.id));
      setMessage(`${deviceName(session)} is signed out.`);
    } catch (reason) {
      const failure = reason as Error & { status?: number };
      if (failure.status === 404) setSessions((list) => list && withoutSession(list, session.id));
      setError(failure.message);
    } finally { setBusy(""); }
  }

  async function revokeOthers() {
    const body = await api<{ revoked: number }>("/api/account/sessions/revoke-others", { method: "POST" });
    setSessions((list) => list && onlyCurrent(list));
    setMessage(body.revoked === 1 ? "1 other device is signed out." : `${body.revoked} other devices are signed out.`);
  }

  const others = sessions?.filter((session) => !session.current).length ?? 0;
  const shown = error || sessionsError;

  return <Pane id="account-devices-heading" group="Account" title="Signed-in devices" text="Where your account is signed in now. Sign out any device you don't recognise, then change your password.">
    {sessions === null && !sessionsError && <p className={frameStyles.saveNote} role="status">Loading devices…</p>}
    {shown && <p className={frameStyles.error} role="alert">{shown}</p>}
    {message && <p className={frameStyles.message} role="status">{message}</p>}
    {sessions && <ul className={styles.devices}>
      {sessions.map((session) => {
        const name = deviceName(session);
        return <li key={session.id} className={styles.device}>
          <span className={styles.deviceIcon}>{handheld.test(name) ? glyphs.phone : glyphs.laptop}</span>
          <span className={styles.deviceText}>
            <span className={styles.deviceName}>{name}</span>
            <span className={styles.deviceMeta}>
              {session.current ? <span className={styles.badge}>This device</span> : lastActiveText(session, now)}
              {" · "}{signedInText(session, now)}
            </span>
          </span>
          <button type="button" className="plain" aria-label={session.current ? "Sign out of this device" : `Sign out ${name}`} disabled={busy !== ""} onClick={() => session.current ? signOut() : revoke(session)}>
            {busy === session.id ? "Signing out…" : "Sign out"}
          </button>
        </li>;
      })}
    </ul>}
    {others > 0 && <div className={styles.devicesFoot}>
      <p className={frameStyles.settingHelp}>Every device except this one will need to sign in again.</p>
      <button type="button" className="secondary" disabled={busy !== ""} onClick={() => setConfirming(true)}>Sign out of all other devices</button>
    </div>}
    {confirming && <ConfirmDialog
      title="Sign out of all other devices?"
      description="Every device except this one will need to sign in again. Unsaved writing on those devices stays there until it signs in."
      confirmLabel="Sign out others"
      tone="neutral"
      onConfirm={revokeOthers}
      onClose={() => setConfirming(false)}
    />}
  </Pane>;
}
