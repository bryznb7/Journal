import Link from "next/link";
import { CONTACT_FALLBACK, LegalPage } from "../legal/legal-page";
import { PRODUCT_NAME } from "../../lib/brand";

// The account deletion page Google Play links to from the store listing: it must name the app, give the steps and say
// what is deleted and what is kept for how long. The numbers are pinned to the code by test/delete-account.test.ts.
export function DeleteAccountText({ email }: { email: string | null }) {
  return <LegalPage title={`Delete your ${PRODUCT_NAME} account`} lede={`How to delete your ${PRODUCT_NAME} account and everything in it, in the app or by email.`}>
    <section aria-labelledby="steps">
      <h2 id="steps">Delete it yourself</h2>
      <ol>
        <li><Link href="/sign-in">Sign in</Link> to {PRODUCT_NAME}, in the app or in a browser. With two-factor sign-in on, use your authenticator code or a recovery code.</li>
        <li>Open <Link href="/account">Account settings</Link>.</li>
        <li>Under Delete account, enter your current password, select Delete my account, then confirm.</li>
      </ol>
      <p>The deletion is immediate and cannot be undone. <Link href="/help#export">Export a backup first</Link> if you want to keep your writing.</p>
    </section>
    <section aria-labelledby="deleted">
      <h2 id="deleted">What is deleted</h2>
      <p>Straight away: your account, with its email address, name and password; your journal entries and their version history; your thoughts, thought types and wishlist; your settings and reminders, with the push addresses of your devices; your signed-in sessions; and your two-factor sign-in key and recovery codes.</p>
    </section>
    <section aria-labelledby="kept">
      <h2 id="kept">What is kept, and for how long</h2>
      <p>Encrypted backups keep a copy for up to about 8 weeks, then it is gone.</p>
      <p>Server logs, which are built to leave out your journal text and email address, are deleted after 14 days.</p>
      <p>Unsent drafts stay in the browsers of your other devices until you clear the site’s data there.</p>
    </section>
    <section aria-labelledby="no-access">
      <h2 id="no-access">Can’t sign in?</h2>
      <p>Use <Link href="/forgot-password">Forgot password</Link> first. If you still can’t get in, for example after losing your authenticator and your recovery codes, ask for deletion by email from the address on your account.</p>
      {email ? <p>Write to <a href={`mailto:${email}?subject=${encodeURIComponent(`Delete my ${PRODUCT_NAME} account`)}`}>{email}</a>. We delete the account once we have confirmed the request comes from you.</p> : <p>{CONTACT_FALLBACK}</p>}
    </section>
  </LegalPage>;
}
