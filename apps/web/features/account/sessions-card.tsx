"use client";

import { useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { deviceName, lastActiveText, onlyCurrent, signedInText, withoutSession, type DeviceSession, type DeviceSessions } from "../../lib/sessions";

export function SessionsCard() {
  const { api, signOut } = useDaybook();
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let active = true;
    api<DeviceSessions>("/api/account/sessions", { cache: "no-store" })
      .then((body) => { if (active) { setSessions(body.sessions); setNow(new Date()); } })
      .catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [api]);

  async function revoke(session: DeviceSession) {
    setBusy(session.id); setMessage(""); setError("");
    try {
      await api(`/api/account/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE" });
      setSessions((list) => list && withoutSession(list, session.id));
      setMessage(`${deviceName(session)} is signed out.`);
    } catch (reason) {
      const failure = reason as Error & { status?: number };
      // A 404 means that session already ended, so it leaves the list either way.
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

  return <section className="card account-devices" aria-labelledby="account-devices-heading">
    <div className="account-devices-head">
      <h2 id="account-devices-heading">Signed-in devices</h2>
      <p className="note">Where your account is signed in now. Sign out any device you don’t recognise, then change your password.</p>
    </div>
    {sessions === null && !error && <p className="note account-devices-loading">Loading devices…</p>}
    {error && <p className="account-message" role="alert">{error}</p>}
    {message && <p className="account-message" role="status">{message}</p>}
    {sessions && <ul className="account-device-list">
      {sessions.map((session) => <li key={session.id} className="account-device">
        <div className="account-device-text">
          <span className="account-device-name ellipsis">{deviceName(session)}</span>
          <span className="note">
            {session.current ? <span className="account-device-current">This device</span> : lastActiveText(session, now)}
            {" · "}{signedInText(session, now)}
          </span>
        </div>
        <button type="button" className="ghost" disabled={busy !== ""} onClick={() => session.current ? signOut() : revoke(session)}>
          {busy === session.id ? "Signing out…" : "Sign out"}
        </button>
      </li>)}
    </ul>}
    {others > 0 && <div className="account-devices-foot">
      <button type="button" className="ghost" disabled={busy !== ""} onClick={() => setConfirming(true)}>Sign out of all other devices</button>
    </div>}
    {confirming && <ConfirmDialog
      title="Sign out of all other devices?"
      description="Every device except this one will need to sign in again. Unsaved writing on those devices stays there until it signs in."
      confirmLabel="Sign out others"
      onConfirm={revokeOthers}
      onClose={() => setConfirming(false)}
    />}
  </section>;
}
