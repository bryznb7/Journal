"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useNowment } from "../../components/app-shell";
import { forgetOfflineUser, userDraftKeys } from "../../lib/drafts";
import { forgetDeviceKey, forgetDeviceUploads } from "../../lib/device-key";
import { mediaUploads } from "../../lib/media-uploads";
import { fullPageLoad } from "../../lib/full-page-load";
import { emailChange, passwordChange, passwordSecret } from "../../lib/journal-keys";
import { RecoveryKeySetup } from "./journal-lock";
import { Pane, Row, SaveNote, frameStyles, glyphs, type SaveState } from "../settings/settings-frame";
import type { CategoryKey } from "../settings/settings-model";
import { PasskeysCard } from "./passkeys-card";
import { SessionsCard } from "./sessions-card";
import { TwoFactorCard } from "./two-factor-card";
import styles from "./account.module.css";

async function change(path: string, method: string, body: object) {
  const response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = response.status === 204 || response.status === 202 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error?.message ?? "Please try again.");
  return result;
}

async function submit(event: FormEvent, setPending: (value: boolean) => void, setMessage: (value: string) => void, action: () => Promise<void>) {
  event.preventDefault(); setPending(true); setMessage("");
  try { await action(); }
  catch (error) { setMessage((error as Error).message); }
  finally { setPending(false); }
}

type OpenForm = "email" | "delete";

function ProfilePane() {
  const { userId, account, updateAccount } = useNowment();
  const [open, setOpen] = useState<OpenForm | null>(null);
  const [name, setName] = useState(account.name);
  const [nameState, setNameState] = useState<SaveState>(null);
  const [nameError, setNameError] = useState("");
  const [email, setEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  const toggle = (row: OpenForm) => {
    setOpen(open === row ? null : row);
    setEmail(""); setEmailPassword(""); setDeletePassword(""); setMessage("");
  };

  const saveName = async () => {
    if (!name.trim()) { setNameError("Enter a display name."); return; }
    if (name === account.name) return;
    setNameError(""); setNameState("saving");
    try {
      const updated = await change("/api/account/name", "PUT", { name });
      updateAccount(updated); setName(updated.name); setNameState("saved");
    } catch (error) {
      setNameState(null); setNameError((error as Error).message);
    }
  };

  return <Pane id="account-profile-heading" title="Profile" text="How Nowment greets you, and where it sends sign-in mail.">
    <Row label="Display name" htmlFor="account-name" help="Shown in the sidebar and on your account menu. Saved when you leave the field.">
      <div className={styles.inlineField}>
        <input id="account-name" className={styles.nameInput} value={name} maxLength={80} required autoComplete="nickname" aria-invalid={nameError ? true : undefined} aria-describedby="account-name-saved" onChange={(event) => { setName(event.target.value); setNameError(""); setNameState(null); }} onBlur={() => { void saveName(); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void saveName(); } }} />
        {nameError ? <p className="field-error" role="alert">{nameError}</p> : <SaveNote id="account-name-saved" state={nameState} />}
      </div>
    </Row>

    <Row label="Email" help="We send a link to the new address before it changes.">
      <span className={styles.value}>{account.email}</span>
      <button type="button" className="secondary" aria-expanded={open === "email"} aria-controls="account-email" disabled={pending} onClick={() => toggle("email")}>{open === "email" ? "Cancel" : <>Change<span className="visually-hidden"> email</span></>}</button>
    </Row>
    {open === "email" && <form id="account-email" className={`${frameStyles.form} ${styles.rowForm}`} onSubmit={(event) => submit(event, setPending, setMessage, async () => {
      await change("/api/account/email", "PUT", await emailChange(account.email, email, emailPassword));
      setEmailPassword(""); setOpen(null); setMessage("Check your new email to confirm the change.");
    })}>
      <div className="field"><label htmlFor="account-new-email">New email</label><input id="account-new-email" type="email" autoComplete="email" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} /></div>
      <div className="field"><label htmlFor="account-email-password">Current password</label><input id="account-email-password" type="password" autoComplete="current-password" required value={emailPassword} onChange={(event) => setEmailPassword(event.target.value)} /></div>
      <p className="field-hint">A new email needs your password and a confirmation link, so it has its own button.</p>
      <div className={frameStyles.actions}><button className="primary" type="submit" disabled={pending}>Send confirmation link</button></div>
    </form>}
    {message && <p className={frameStyles.message} role="status">{message}</p>}

    <section className={styles.danger} aria-labelledby="account-delete-heading">
      <div className={styles.dangerHead}>
        <div>
          <h3 id="account-delete-heading" className={styles.blockTitle}>Delete account</h3>
          <p className={frameStyles.settingHelp}>Permanently deletes your journal, thoughts, goals and settings. It cannot be undone.</p>
        </div>
        <button type="button" className="danger" aria-expanded={open === "delete"} aria-controls="account-delete" disabled={pending} onClick={() => toggle("delete")}>{open === "delete" ? "Cancel" : "Delete account"}</button>
      </div>
      {open === "delete" && <form id="account-delete" className={frameStyles.form} onSubmit={(event) => submit(event, setPending, setMessage, async () => {
        if (!confirm("Permanently delete your Nowment account and all its data?")) return;
        await change("/api/account", "DELETE", { password: await passwordSecret(account.email, deletePassword) });
        mediaUploads.clear();
        await forgetDeviceUploads(Number(userId));
        try { for (const key of userDraftKeys(localStorage, userId)) localStorage.removeItem(key); forgetOfflineUser(localStorage); } catch {}
        await forgetDeviceKey(Number(userId)).catch(() => {});
        fullPageLoad("/sign-up");
      })}>
        <p className={frameStyles.settingHelp}>Everything you have written is deleted for good. If you might want it later, <Link href="/settings#backup">download a backup</Link> first.</p>
        <div className="field"><label htmlFor="account-delete-password">Current password</label><input id="account-delete-password" type="password" autoComplete="current-password" required autoFocus value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} /></div>
        <div className={frameStyles.actions}><button className="danger" type="submit" disabled={pending}>Delete my account</button></div>
      </form>}
    </section>
  </Pane>;
}

function PasswordBlock() {
  const { account } = useNowment();
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  const toggle = () => { setOpen(!open); setCurrentPassword(""); setNewPassword(""); setMessage(""); };

  return <section className={styles.block} aria-labelledby="account-password-heading">
    <div className={styles.blockHead}>
      <span className={styles.blockIcon}>{glyphs.password}</span>
      <h3 id="account-password-heading" className={styles.blockTitle}>Password</h3>
    </div>
    <div className={styles.blockBody}>
      <div className={styles.blockText}><p className={styles.text}>At least 12 characters. Changing it signs you out on every device, this one included, and removes any passkeys.</p></div>
      <button type="button" className="secondary" aria-expanded={open} aria-controls="account-password" disabled={pending} onClick={toggle}>{open ? "Cancel" : "Change password"}</button>
    </div>
    {open && <form id="account-password" className={frameStyles.form} onSubmit={(event) => submit(event, setPending, setMessage, async () => {
      await change("/api/account/password", "PUT", await passwordChange(account.email, currentPassword, newPassword));
      fullPageLoad("/sign-in");
    })}>
      <div className="field"><label htmlFor="account-current-password">Current password</label><input id="account-current-password" type="password" autoComplete="current-password" required autoFocus value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></div>
      <div className="field"><label htmlFor="account-new-password">New password</label><input id="account-new-password" type="password" autoComplete="new-password" minLength={12} required aria-describedby="account-password-hint" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /><p className="field-hint" id="account-password-hint">At least 12 characters. Changing it signs you out on every device and removes any passkeys.</p></div>
      <div className={frameStyles.actions}><button className="primary" type="submit" disabled={pending}>Change password</button></div>
    </form>}
    {message && <p className={frameStyles.error} role="alert">{message}</p>}
  </section>;
}

function RecoveryBlock() {
  const { account, userId } = useNowment();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  return <section className={styles.block} aria-labelledby="account-recovery-heading">
    <div className={styles.blockHead}>
      <span className={styles.blockIcon}>{glyphs.password}</span>
      <h3 id="account-recovery-heading" className={styles.blockTitle}>Recovery key</h3>
    </div>
    <div className={styles.blockBody}>
      <div className={styles.blockText}><p className={styles.text}>The only way back to your journal if you forget your password. Make a new one if you lost it or think someone else has seen it.</p></div>
      <button type="button" className="secondary" aria-expanded={open} aria-controls="account-recovery" onClick={() => { setOpen(!open); setMessage(""); }}>{open ? "Cancel" : "Make a new key"}</button>
    </div>
    {open && <div id="account-recovery"><RecoveryKeySetup email={account.email} userId={Number(userId)} renew onDone={() => { setOpen(false); setMessage("Your new recovery key is saved. The old one no longer works."); }} /></div>}
    {message && <p className={frameStyles.message} role="status">{message}</p>}
  </section>;
}

export function AccountPanes({ open }: { open: CategoryKey }) {
  return <>
    {open === "profile" && <ProfilePane />}
    {open === "security" && <Pane id="account-security-heading" title="Security" text="How you sign in to your journal.">
      <TwoFactorCard />
      <PasskeysCard />
      <PasswordBlock />
      <RecoveryBlock />
    </Pane>}
    {open === "devices" && <SessionsCard />}
  </>;
}
