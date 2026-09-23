"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import { PageHeading } from "../../components/page-heading";

export function AccountPage({ profileUrl }: { profileUrl: string }) {
  const { user } = useUser();
  const { signOut } = useClerk();
  const email = user?.primaryEmailAddress?.emailAddress ?? "No email address available";
  const name = user?.fullName || user?.firstName || email;
  const providers = user?.externalAccounts
    .map(({ provider }) => provider.replace(/^oauth_/, ""))
    .filter(Boolean) ?? [];
  const initials = name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();

  return (
    <>
      <PageHeading>Account</PageHeading>
      <p className="page-intro">Your Daybook identity and account security.</p>
      <div className="account-grid">
        <section className="settings-card account-card">
          <h2>Profile</h2>
          <div className="account-profile">
            {user?.imageUrl
              ? <img className="account-avatar" src={user.imageUrl} alt="" />
              : <span className="account-avatar account-avatar-fallback" aria-hidden="true">{initials}</span>}
            <div className="account-profile-details">
              <strong>{name}</strong>
              <dl className="account-details">
                <div><dt>Email</dt><dd>{email}</dd></div>
                <div><dt>Connected account</dt><dd>{providers.length ? providers.join(", ") : "None"}</dd></div>
              </dl>
            </div>
          </div>
        </section>
        <section className="settings-card account-card">
          <h2>Security</h2>
          <p>Authentication and account security are securely managed by Clerk.</p>
          <div className="account-page-actions">
            <a className="button-link" href={profileUrl}>Manage profile and security</a>
            <button type="button" onClick={() => signOut()}>Sign out</button>
          </div>
        </section>
      </div>
    </>
  );
}
