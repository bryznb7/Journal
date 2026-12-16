"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { formatRecoveryKey, makeRecoveryKey, type WrappedKeys } from "../../lib/crypto";
import { encryptJournal, type Progress } from "../../lib/encrypt-journal";
import { readKeys, recoveryFile, renewRecoveryKey, setUpKeys, unlockWithPassword, unlockWithRecovery, type Encryption } from "../../lib/journal-keys";
import type { ApiClient } from "../../lib/api";
import type { Vault } from "../../lib/vault";
import { FormError, PasswordField } from "./auth-forms";
import forms from "./auth-forms.module.css";
import styles from "./journal-lock.module.css";

type Failure = Error & { code?: string };

const WRONG_PASSWORD = "That password doesn’t match this account.";

export function RecoveryKeySetup({ email, userId, password: knownPassword, renew = false, onDone }: { email: string; userId: number; password?: string; renew?: boolean; onDone(state: Encryption): void }) {
  const recovery = useMemo(() => makeRecoveryKey(), []);
  const formatted = useMemo(() => formatRecoveryKey(recovery), [recovery]);
  const groups = formatted.split("-");
  const [password, setPassword] = useState(knownPassword ?? "");
  const [askPassword, setAskPassword] = useState(!knownPassword);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  async function copy() {
    try { await navigator.clipboard.writeText(formatted); setNotice("Recovery key copied."); }
    catch { setNotice("Copying isn’t available here. Select the key and copy it, or download it."); }
  }
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([recoveryFile(formatted, email)], { type: "text/plain" }));
    link.download = "nowment-recovery-key.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setNotice("Recovery key downloaded.");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (typed.trim().toUpperCase() !== groups.at(-1)) { setError("Those 4 characters don’t match the end of your key. Check the key you saved."); return; }
    setPending(true); setError("");
    try {
      if (renew) { await renewRecoveryKey(email, password, recovery); onDone("on"); }
      else onDone(await setUpKeys({ userId, email, password, recovery }));
    }
    catch (failure) {
      const problem = failure as Failure;
      if (problem.code === "invalid_credentials") { setAskPassword(true); setPassword(""); setError(WRONG_PASSWORD); }
      else setError(problem.message);
      setPending(false);
    }
  }
  return <section className={styles.panel} aria-labelledby="recovery-title">
    {renew ? <>
      <h3 id="recovery-title" ref={heading} tabIndex={-1}>Your new recovery key</h3>
      <p className={styles.warning}>Once you continue, this key replaces your old one, and the old key stops working.</p>
    </> : <>
      <h1 id="recovery-title" ref={heading} tabIndex={-1}>Save your recovery key</h1>
      <p className={styles.warning}>If you forget your password, this key is the only way back to your journal.</p>
    </>}
    <ol className={styles.key} aria-label="Recovery key">
      {groups.map((group, index) => <li key={index}>{group}</li>)}
    </ol>
    <div className={styles.actions}>
      <button type="button" className="primary" onClick={download}>Download</button>
      <button type="button" className="secondary" onClick={copy}>Copy</button>
    </div>
    {!renew && <p className={styles.fine}>Nowment locks your journal in your browser with your password, so nobody else can read it, not even the people who run Nowment. That also means nobody can reset it for you: without your password or this key, your journal is lost.</p>}
    {notice && <p role="status" className={forms.notice}>{notice}</p>}
    <form className={forms.form} onSubmit={submit} aria-labelledby="recovery-title">
      {askPassword && <PasswordField id="recovery-password" autoComplete="current-password" value={password} onChange={setPassword} hint={renew ? "Enter your password to make the new key." : "Enter your password to protect your journal."} invalid={!!error && !password} errorId="recovery-error" />}
      <div className="field">
        <label htmlFor="recovery-confirm">Type the last 4 characters of your key</label>
        <input id="recovery-confirm" className={forms.input} autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={4} value={typed} onChange={(event) => setTyped(event.target.value)} />
      </div>
      {error && <FormError id="recovery-error">{error}</FormError>}
      <button type="submit" className="primary" disabled={pending}>{pending ? (renew ? "Saving the new key…" : "Protecting your journal…") : "I saved it, continue"}</button>
    </form>
  </section>;
}

export function UnlockJournal({ email, userId, onUnlocked, onSignOut }: { email: string; userId: number; onUnlocked(): void; onSignOut(): void }) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [failures, setFailures] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const keys = useRef<WrappedKeys | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (Date.now() < waitUntil) { setError("Wait 30 seconds, then try again."); return; }
    setPending(true); setError("");
    try {
      keys.current ??= await readKeys();
      if (useRecovery) await unlockWithRecovery(userId, secret, keys.current);
      else await unlockWithPassword(userId, email, secret, keys.current);
      onUnlocked();
    } catch (failure) {
      const problem = failure as Failure;
      const wrong = problem.name === "DecryptError";
      const count = wrong ? failures + 1 : failures;
      setFailures(count);
      if (count > 0 && count % 5 === 0) setWaitUntil(Date.now() + 30_000);
      setError(wrong ? (useRecovery ? "That recovery key doesn’t open this journal." : WRONG_PASSWORD) : problem.message);
      setSecret("");
      setPending(false);
    }
  }
  return <section className={styles.panel} aria-labelledby="unlock-title">
    <h1 id="unlock-title" ref={heading} tabIndex={-1}>Unlock your journal</h1>
    <p className={styles.warning}>Your journal is encrypted. {useRecovery ? "Enter your recovery key" : "Enter your password"} to open it on this device.</p>
    <form className={forms.form} onSubmit={submit} aria-labelledby="unlock-title">
      {useRecovery
        ? <div className="field">
          <label htmlFor="unlock-recovery">Recovery key</label>
          <input id="unlock-recovery" className={`${forms.input} ${forms.recoveryInput}`} autoComplete="off" autoCapitalize="characters" spellCheck={false} required value={secret}
            aria-invalid={!!error || undefined} aria-describedby={error ? "unlock-error" : undefined} onChange={(event) => setSecret(event.target.value)} />
        </div>
        : <PasswordField id="unlock-password" autoComplete="current-password" value={secret} onChange={setSecret} invalid={!!error} errorId="unlock-error" />}
      {error && <FormError id="unlock-error">{error}</FormError>}
      <button type="submit" className="primary" disabled={pending}>{pending ? "Unlocking…" : "Unlock"}</button>
      <button type="button" className={`plain ${forms.quiet}`} onClick={() => { setUseRecovery(!useRecovery); setSecret(""); setError(""); }}>
        {useRecovery ? "Use your password" : "Use your recovery key"}
      </button>
      <button type="button" className={`plain ${forms.quiet}`} onClick={onSignOut}>Sign out</button>
    </form>
  </section>;
}

export function EncryptingJournal({ api, vault, onDone }: { api: ApiClient; vault: Vault; onDone(): void }) {
  const [progress, setProgress] = useState<Progress>({ done: 0, total: 0 });
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    encryptJournal(api, vault, setProgress, controller.signal)
      .then(() => { if (!controller.signal.aborted) onDone(); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [api, vault, onDone, attempt]);
  const percent = progress.total ? Math.round(progress.done / progress.total * 100) : 0;
  const count = new Intl.NumberFormat();
  return <section className={styles.panel} aria-labelledby="encrypting-title">
    <h1 id="encrypting-title">Encrypting your journal</h1>
    <p className={styles.warning}>Keep this page open. If you close it, Nowment carries on the next time you sign in.</p>
    <div className={styles.bar} role="progressbar" aria-labelledby="encrypting-title" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span className={styles.fill} style={{ width: `${percent}%` }} />
    </div>
    <p role="status">{progress.total ? `Encrypted ${count.format(progress.done)} of ${count.format(progress.total)} items.` : "Getting ready…"}</p>
    {error && <><FormError id="encrypting-error">{error}</FormError><button type="button" className="secondary" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Try again</button></>}
  </section>;
}
