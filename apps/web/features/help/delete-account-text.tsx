import Link from "next/link";
import { CONTACT_FALLBACK, LegalPage } from "../legal/legal-page";
import { PRODUCT_NAME } from "../../lib/brand";

export function DeleteAccountText({ email }: { email: string | null }) {
  return <LegalPage title={`Delete your ${PRODUCT_NAME} account`} lede={`How to delete your ${PRODUCT_NAME} account and everything in it, in the app or by email.`}>
    <section aria-labelledby="steps">
      <h2 id="steps">Delete it yourself</h2>
      <ol>
        <li><Link href="/sign-in">Sign in</Link> to {PRODUCT_NAME}, in the app or in a browser. With two-factor sign-in on, use your authenticator code or a recovery code.</li>
        <li>Open <Link href="/settings#profile">Settings</Link> and select your name at the top.</li>
        <li>Under Delete account, enter your current password, select Delete my account, then confirm.</li>
      </ol>
      <p>Your account is deleted straight away, and this cannot be undone. <Link href="/help#export">Export a backup first</Link> if you want to keep your writing.</p>
    </section>
    <section aria-labelledby="deleted">
      <h2 id="deleted">What is deleted</h2>
      <p>Straight away: your account, with its email address, name and password; your journal entries and their version history; your thoughts, thought types and goals; the places on your days and thoughts; the captions and file names of your photos and audio; your settings and reminders, with the push addresses of your devices; your signed-in sessions; your passkeys; and your two-factor sign-in key and recovery codes.</p>
      <p>Within about 2 hours: the encrypted files of your photos and audio. Backups keep copies for longer, as described below.</p>
    </section>
    <section aria-labelledby="kept">
      <h2 id="kept">What is kept, and for how long</h2>
      <p>Encrypted backups keep a copy for up to about 8 weeks. The backup provider may then keep the deleted backup files, still encrypted, for about 30 days more.</p>
      <p>The server also keeps its own daily copies of the database for about 8 days, or longer while the encrypted backup fails. Your writing in them is encrypted, unless it was saved before encryption was turned on for your account. The operator can read the rest, such as your email address, name, birth date and two-factor sign-in key. A copy of your encrypted photos and audio stays beside them until a later backup replaces it.</p>
      <p>Server logs, which are built to leave out your journal text and email address, are deleted after 14 days.</p>
      <p>Your other devices keep some data in their browsers. Unsent drafts, your journal key and a copy of your journal, in which dates and your birth date are readable, can stay until you clear the site’s data there. If you are still signed in there, opening {PRODUCT_NAME} removes the key and the copy, but not the drafts.</p>
      <p>Photos and audio you opened can stay in each browser’s cache, still encrypted, for up to a year or until you clear it, on this device too.</p>
    </section>
    <section aria-labelledby="no-access">
      <h2 id="no-access">Can’t sign in?</h2>
      <p>Use <Link href="/forgot-password">Forgot password</Link> first. If you still can’t get in, for example after losing your authenticator and your recovery codes, ask for deletion by email from the address on your account.</p>
      {email ? <p>Write to <a href={`mailto:${email}?subject=${encodeURIComponent(`Delete my ${PRODUCT_NAME} account`)}`}>{email}</a>. We delete the account once we have confirmed the request comes from you.</p> : <p>{CONTACT_FALLBACK}</p>}
    </section>
  </LegalPage>;
}
