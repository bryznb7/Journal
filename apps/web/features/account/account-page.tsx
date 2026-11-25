"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useDaybook } from "../../components/app-shell";
import { PageHeading } from "../../components/page-heading";
import { forgetOfflineUser, userDraftKeys } from "../../lib/drafts";
import { SessionsCard } from "./sessions-card";
import { TwoFactorCard } from "./two-factor-card";

async function change(path: string, method: string, body: object) {
  const response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = response.status === 204 || response.status === 202 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error?.message ?? "Please try again.");
  return result;
}

type Row = "name" | "email" | "password" | "delete";

export function AccountPage() {
  const { userId, account, updateAccount, signOut } = useDaybook();
  const [open, setOpen] = useState<Row | null>(null);
  const [name, setName] = useState(account.name);
  const [email, setEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  // One form at a time; closing a row forgets anything typed into it, passwords included.
  const toggle = (row: Row) => {
    setOpen(open === row ? null : row);
    setName(account.name); setEmail(""); setEmailPassword(""); setCurrentPassword(""); setNewPassword(""); setDeletePassword("");
  };

  async function submit(event: FormEvent, action: () => Promise<void>) {
    event.preventDefault(); setPending(true); setMessage("");
    try { await action(); }
    catch (error) { setMessage((error as Error).message); }
    finally { setPending(false); }
  }

  const row = (key: Row, label: string, value: ReactNode, action: string, form: ReactNode) => (
    <div className="account-row">
      <div className="account-row-main">
        <span className="account-row-label">{label}</span>
        <span className="account-row-value ellipsis">{value}</span>
        <button type="button" className="ghost" aria-expanded={open === key} aria-controls={`account-${key}`} disabled={pending} onClick={() => toggle(key)}>{open === key ? "Cancel" : action}</button>
      </div>
      {open === key && <div className="account-row-form" id={`account-${key}`}>{form}</div>}
    </div>
  );

  return <div className="account-page">
    <header className="account-profile">
      <span className="account-avatar" aria-hidden="true">{account.name.slice(0, 1).toUpperCase()}</span>
      <div className="account-profile-text">
        <PageHeading>Account</PageHeading>
        <p className="note ellipsis">{account.email}</p>
      </div>
      <button type="button" className="ghost" disabled={pending} onClick={signOut}>Sign out</button>
    </header>
    {message && <p className="account-message" role="status">{message}</p>}

    <section className="card account-list" aria-label="Sign-in details">
      {row("name", "Display name", account.name, "Edit", <form className="account-form" onSubmit={(event) => submit(event, async () => {
        const updated = await change("/api/account/name", "PUT", { name });
        updateAccount(updated); setOpen(null); setMessage("Name updated.");
      })}>
        <label>Display name<input value={name} maxLength={80} required autoFocus onChange={(event) => setName(event.target.value)} /></label>
        <div className="account-actions"><button className="primary" type="submit" disabled={pending}>Save name</button></div>
      </form>)}
      {row("email", "Email", account.email, "Change", <form className="account-form" onSubmit={(event) => submit(event, async () => {
        await change("/api/account/email", "PUT", { email, currentPassword: emailPassword });
        setEmailPassword(""); setOpen(null); setMessage("Check your new email to confirm the change.");
      })}>
        <label>New email<input type="email" autoComplete="email" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <label>Current password<input type="password" autoComplete="current-password" required value={emailPassword} onChange={(event) => setEmailPassword(event.target.value)} /></label>
        <p className="note">We send a confirmation link to the new address before it changes.</p>
        <div className="account-actions"><button className="primary" type="submit" disabled={pending}>Send confirmation link</button></div>
      </form>)}
      {row("password", "Password", <span aria-label="Hidden">••••••••••••</span>, "Change", <form className="account-form" onSubmit={(event) => submit(event, async () => {
        await change("/api/account/password", "PUT", { currentPassword, newPassword });
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load on purpose: the password change ended this session
        location.assign("/sign-in");
      })}>
        <label>Current password<input type="password" autoComplete="current-password" required autoFocus value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
        <label>New password<input type="password" autoComplete="new-password" minLength={12} required aria-describedby="account-password-hint" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
        <p className="note" id="account-password-hint">At least 12 characters. Changing it signs you out on every device.</p>
        <div className="account-actions"><button className="primary" type="submit" disabled={pending}>Change password</button></div>
      </form>)}
    </section>

    <TwoFactorCard />

    <SessionsCard />

    <section className="card account-danger" aria-labelledby="account-delete-heading">
      <div className="account-row-main">
        <div>
          <h2 id="account-delete-heading">Delete account</h2>
          <p className="note">Permanently deletes your journal, thoughts, wishlist and settings.</p>
        </div>
        <button type="button" className="danger" aria-expanded={open === "delete"} aria-controls="account-delete" disabled={pending} onClick={() => toggle("delete")}>{open === "delete" ? "Cancel" : "Delete account"}</button>
      </div>
      {open === "delete" && <div className="account-row-form" id="account-delete"><form className="account-form" onSubmit={(event) => submit(event, async () => {
        if (!confirm("Permanently delete your Dearo account and all its data?")) return;
        await change("/api/account", "DELETE", { password: deletePassword });
        try { for (const key of userDraftKeys(localStorage, userId)) localStorage.removeItem(key); forgetOfflineUser(localStorage); } catch {}
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load on purpose: the account is gone
        location.assign("/sign-up");
      })}>
        <label>Current password<input type="password" autoComplete="current-password" required autoFocus value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} /></label>
        <div className="account-actions"><button className="danger" type="submit" disabled={pending}>Delete my account</button></div>
      </form></div>}
    </section>
  </div>;
}
