"use client";

import { useState, type FormEvent } from "react";
import { useDaybook } from "../../components/app-shell";
import { PageHeading } from "../../components/page-heading";

async function change(path: string, method: string, body: object) {
  const response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = response.status === 204 || response.status === 202 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error?.message ?? "Please try again.");
  return result;
}

export function AccountPage() {
  const { account, updateAccount, signOut } = useDaybook();
  const [name, setName] = useState(account.name);
  const [email, setEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent, action: () => Promise<void>) {
    event.preventDefault(); setPending(true); setMessage("");
    try { await action(); }
    catch (error) { setMessage((error as Error).message); }
    finally { setPending(false); }
  }

  return <>
    <PageHeading>Account</PageHeading>
    <p className="page-intro">Manage your Daybook account and sign-in details.</p>
    {message && <p className="account-message" role="status">{message}</p>}
    <div className="account-grid">
      <section className="settings-card account-card">
        <h2>Profile</h2>
        <p>Signed in as {account.email}</p>
        <form onSubmit={(event) => submit(event, async () => {
          const updated = await change("/api/account/name", "PUT", { name });
          updateAccount(updated); setMessage("Name updated.");
        })}>
          <label>Display name<input value={name} maxLength={80} required onChange={(event) => setName(event.target.value)} /></label>
          <button type="submit" disabled={pending}>Save name</button>
        </form>
      </section>
      <section className="settings-card account-card">
        <h2>Email</h2>
        <p>A confirmation link will be sent to your new address.</p>
        <form onSubmit={(event) => submit(event, async () => {
          await change("/api/account/email", "PUT", { email, currentPassword: emailPassword });
          setEmailPassword(""); setMessage("Check your new email to confirm the change.");
        })}>
          <label>New email<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Current password<input type="password" autoComplete="current-password" required value={emailPassword} onChange={(event) => setEmailPassword(event.target.value)} /></label>
          <button type="submit" disabled={pending}>Change email</button>
        </form>
      </section>
      <section className="settings-card account-card">
        <h2>Password</h2>
        <p>Changing your password signs out every device.</p>
        <form onSubmit={(event) => submit(event, async () => {
          await change("/api/account/password", "PUT", { currentPassword, newPassword });
          location.assign("/sign-in");
        })}>
          <label>Current password<input type="password" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
          <label>New password<input type="password" autoComplete="new-password" minLength={12} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
          <button type="submit" disabled={pending}>Change password</button>
        </form>
        <button type="button" disabled={pending} onClick={signOut}>Sign out</button>
      </section>
      <section className="settings-card account-card">
        <h2>Delete account</h2>
        <p>This permanently deletes your journal, thoughts, wishlist, and settings.</p>
        <form onSubmit={(event) => submit(event, async () => {
          if (!confirm("Permanently delete your Daybook account and all its data?")) return;
          await change("/api/account", "DELETE", { password: deletePassword });
          location.assign("/sign-up");
        })}>
          <label>Current password<input type="password" autoComplete="current-password" required value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} /></label>
          <button type="submit" disabled={pending}>Delete my account</button>
        </form>
      </section>
    </div>
  </>;
}
