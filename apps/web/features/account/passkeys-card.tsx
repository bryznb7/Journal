"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { useClientValue } from "../../components/use-client-value";
import {
  addPasskey, passkeyDates, passkeyMessage, passkeySupport, withoutPasskey, withPasskey, PASSKEY_MAX, PASSKEY_NAME_MAX,
  type Passkey, type PasskeyProblem, type Passkeys
} from "../../lib/passkeys";
import { passwordSecret } from "../../lib/journal-keys";
import { frameStyles } from "../settings/settings-frame";
import styles from "./account.module.css";
import own from "./passkeys-card.module.css";

const passkeyGlyph = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <circle cx="9" cy="8" r="3.5" /><path d="M3 19.5c0-3.3 2.7-5.5 6-5.5 1.2 0 2.3.3 3.2.8" /><circle cx="17.5" cy="12.5" r="2.5" /><path d="M17.5 15v5.5M17.5 18h1.8M17.5 20.5h1.2" />
</svg>;

const renameId = (id: string) => `passkey-rename-${id}`;

async function send<T>(path: string, method: "PUT" | "DELETE", body: object): Promise<T> {
  const response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result?.error?.message ?? "Please try again."), { code: result?.error?.code, status: response.status });
  return result as T;
}

export function PasskeysCard() {
  const support = useClientValue(() => passkeySupport(window), "off");
  return support === "off" ? null : <PasskeysBlock canAdd={support === "ready"} />;
}

function PasskeysBlock({ canAdd }: { canAdd: boolean }) {
  const { api, account } = useDaybook();
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [loadError, setLoadError] = useState("");
  const [adding, setAdding] = useState(false);
  const [password, setPassword] = useState("");
  const [renaming, setRenaming] = useState("");
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<Passkey | null>(null);
  const [removePassword, setRemovePassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const removed = useRef(false);

  useEffect(() => {
    let live = true;
    api<Passkeys>("/api/account/passkeys").then(
      (body) => { if (live) { setPasskeys(body.passkeys); setNow(new Date()); } },
      (reason: Error) => { if (live) setLoadError(reason.message); });
    return () => { live = false; };
  }, [api]);

  function focusAfterAdd() {
    (addButton.current ?? heading.current)?.focus();
  }

  function openAdd() {
    setAdding(true); setPassword(""); setError(""); setMessage("");
  }

  function closeAdd() {
    flushSync(() => { setAdding(false); setPassword(""); setError(""); });
    focusAfterAdd();
  }

  async function add(event: FormEvent) {
    event.preventDefault(); setPending(true); setError(""); setMessage("");
    try {
      const passkey = await addPasskey(await passwordSecret(account.email, password));
      flushSync(() => {
        setPasskeys((list) => withPasskey(list ?? [], passkey)); setNow(new Date());
        setAdding(false); setPassword(""); setPending(false); setMessage("Passkey added. You can rename it here.");
      });
      document.getElementById(renameId(passkey.id))?.focus();
    } catch (problem) {
      const code = (problem as PasskeyProblem).code;
      const text = passkeyMessage(problem, "add");
      if (code === "invalid_credentials" || code === "rate_limited") {
        flushSync(() => { setPending(false); setPassword(""); setError(text); });
        passwordInput.current?.focus();
        return;
      }
      const cancelled = problem instanceof Error && problem.name === "NotAllowedError";
      flushSync(() => {
        setPending(false); setAdding(false); setPassword("");
        if (cancelled) setMessage(text); else setError(text);
      });
      focusAfterAdd();
    }
  }

  function startRename(passkey: Passkey) {
    flushSync(() => { setRenaming(passkey.id); setName(passkey.name); setError(""); setMessage(""); });
    document.getElementById("passkey-name")?.focus();
  }

  function endRename(id: string) {
    flushSync(() => { setRenaming(""); setName(""); });
    document.getElementById(renameId(id))?.focus();
  }

  async function rename(event: FormEvent, passkey: Passkey) {
    event.preventDefault(); setPending(true); setError(""); setMessage("");
    try {
      const body = await send<{ passkey: Passkey }>(`/api/account/passkeys/${encodeURIComponent(passkey.id)}`, "PUT", { name });
      flushSync(() => { setPasskeys((list) => list && withPasskey(list, body.passkey)); setPending(false); setMessage("Name saved."); });
      endRename(passkey.id);
    } catch (problem) {
      const failure = problem as PasskeyProblem;
      const gone = failure.status === 404;
      flushSync(() => {
        setPending(false); setError(failure.message);
        if (gone) { setPasskeys((list) => list && withoutPasskey(list, passkey.id)); setRenaming(""); }
      });
      if (gone) heading.current?.focus(); else document.getElementById("passkey-name")?.focus();
    }
  }

  async function remove(passkey: Passkey) {
    try { await send(`/api/account/passkeys/${encodeURIComponent(passkey.id)}`, "DELETE", { password: await passwordSecret(account.email, removePassword) }); }
    catch (problem) { if ((problem as PasskeyProblem).status !== 404) throw problem; }
    removed.current = true;
    flushSync(() => { setPasskeys((list) => list && withoutPasskey(list, passkey.id)); setMessage(`${passkey.name} is removed.`); });
  }

  function closeRemove() {
    setRemoving(null); setRemovePassword("");
    if (removed.current) { removed.current = false; heading.current?.focus(); }
  }

  const full = (passkeys?.length ?? 0) >= PASSKEY_MAX;
  const shown = error || loadError;

  return <section className={styles.block} aria-labelledby="account-passkeys-heading">
    <div className={styles.blockHead}>
      <span className={styles.blockIcon}>{passkeyGlyph}</span>
      <h3 id="account-passkeys-heading" ref={heading} tabIndex={-1} className={styles.blockTitle}>Passkeys</h3>
      {passkeys && passkeys.length > 0 && <span className={styles.badge}>{passkeys.length} of {PASSKEY_MAX}</span>}
    </div>
    <div className={styles.blockBody}>
      <div className={styles.blockText}>
        {passkeys === null && !loadError && <p className={frameStyles.settingHelp} role="status">Checking…</p>}
        {passkeys && <p className={styles.text}>Sign in with your fingerprint, face or screen lock instead of your password. A passkey also skips the two-factor code.</p>}
        {passkeys && passkeys.length > 0 && <p className={frameStyles.settingHelp}>Remove any you don&apos;t recognise. Changing or resetting your password removes them all, and you can add yours again after.</p>}
        {passkeys && !canAdd && <p className={frameStyles.settingHelp}>This browser can&apos;t add passkeys. You can still rename or remove them here.</p>}
        {canAdd && full && <p className={frameStyles.settingHelp}>You have 10 passkeys, the most Nowment keeps. Remove one to add another.</p>}
      </div>
      {passkeys && canAdd && !full && !adding && <button ref={addButton} type="button" className="secondary" onClick={openAdd}>Add a passkey</button>}
    </div>
    {shown && <p className={frameStyles.error} role="alert">{shown}</p>}
    {message && <p className={frameStyles.message} role="status">{message}</p>}

    {adding && <form className={frameStyles.form} onSubmit={add}>
      <p className={frameStyles.settingHelp}>First, confirm it&apos;s you. Then your browser asks where to save the passkey.</p>
      <div className="field">
        <label htmlFor="passkey-password">Current password</label>
        <input ref={passwordInput} id="passkey-password" type="password" autoComplete="current-password" required autoFocus value={password} onChange={(event) => setPassword(event.target.value)} />
      </div>
      <div className={frameStyles.actions}>
        <button type="submit" className="secondary" disabled={pending}>{pending ? "Waiting for your passkey…" : "Continue"}</button>
        <button type="button" className="plain" disabled={pending} onClick={closeAdd}>Cancel</button>
      </div>
    </form>}

    {passkeys && now && passkeys.length > 0 && <ul className={styles.devices} aria-label="Your passkeys">
      {passkeys.map((passkey) => <li key={passkey.id} className={`${styles.device} ${own.passkey}`}>
        <span className={styles.deviceIcon}>{passkeyGlyph}</span>
        {renaming === passkey.id
          ? <form className={own.rename} onSubmit={(event) => rename(event, passkey)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); endRename(passkey.id); } }}>
              <div className={own.renameField}>
                <label htmlFor="passkey-name">Name for this passkey</label>
                <input id="passkey-name" autoComplete="off" required maxLength={PASSKEY_NAME_MAX} value={name} onChange={(event) => setName(event.target.value)} />
              </div>
              <div className={own.renameActions}>
                <button type="submit" className="secondary" disabled={pending}>Save</button>
                <button type="button" className="plain" disabled={pending} onClick={() => endRename(passkey.id)}>Cancel</button>
              </div>
            </form>
          : <>
              <span className={`${styles.deviceText} ${own.details}`}>
                <span className={styles.deviceName}>{passkey.name}</span>
                <span className={styles.deviceMeta}>{passkey.synced ? "Synced · " : ""}{passkeyDates(passkey, now)}</span>
              </span>
              <span className={own.actions}>
                <button id={renameId(passkey.id)} type="button" className="plain" aria-label={`Rename ${passkey.name}`} disabled={pending || renaming !== ""} onClick={() => startRename(passkey)}>Rename</button>
                <button type="button" className="plain" aria-label={`Remove ${passkey.name}`} disabled={pending || renaming !== ""} onClick={() => { setRemoving(passkey); setRemovePassword(""); setError(""); setMessage(""); }}>Remove</button>
              </span>
            </>}
      </li>)}
    </ul>}

    {removing && <ConfirmDialog
      title={`Remove ${removing.name}?`}
      description="You won't be able to sign in with it. Devices already signed in stay signed in, and the passkey stays in your password manager or on your device until you delete it there."
      confirmLabel="Remove passkey"
      onConfirm={() => remove(removing)}
      onClose={closeRemove}
    >
      <div className="field">
        <label htmlFor="passkey-remove-password">Current password</label>
        <input id="passkey-remove-password" type="password" autoComplete="current-password" required value={removePassword} onChange={(event) => setRemovePassword(event.target.value)} />
      </div>
    </ConfirmDialog>}
  </section>;
}
