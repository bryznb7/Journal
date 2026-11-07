import { connection } from "next/server";
import { LegalPage } from "../../features/legal/legal-page";
import { PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";

export const metadata = { title: `Privacy Policy – ${PRODUCT_NAME}` };

// connection() makes the page dynamic, so the contact address is read from the environment on every request.
export default async function PrivacyPage() {
  await connection();
  return <LegalPage title="Privacy Policy" email={contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)}>
    <p>This service is run by an individual, not a company. This page explains what {PRODUCT_NAME} stores about you and who else can see it.</p>
    <h2>What we collect</h2>
    <ul>
      <li>Your email address and display name.</li>
      <li>Your password, stored only as an Argon2 hash.</li>
      <li>Your journal entries, thoughts, the thought types you create and your wishlist items.</li>
      <li>Your daily mood ratings, if you set them.</li>
      <li>Up to 20 earlier versions of each journal day. They have no expiry: they stay until newer versions replace them, you delete that day’s history, the day is restored from a backup, or the account is deleted.</li>
      <li>Your settings, including your appearance choice and, if you set them, your birth date, reminder time and time zone.</li>
      <li>For reminders, a push address for each device you turn them on for.</li>
      <li>Sign-in sessions, stored only as a hash and lasting 30 days.</li>
      <li>A new email address you asked for, kept until you confirm it or the link expires.</li>
    </ul>
    <h2>Why we collect it</h2>
    <p>We use it to run your account and show your own writing back to you. Nothing is sold or used for advertising.</p>
    <h2>Where it is stored</h2>
    <p>Your data is kept in a PostgreSQL database run by the operator of this service, the individual who runs it.</p>
    <p>It is not end-to-end encrypted, so the operator, with access to the server, could technically read your entries and mood ratings.</p>
    <p>Operator backups may keep deleted data until they are replaced.</p>
    <h2>Cookies and local storage</h2>
    <p>{PRODUCT_NAME} sets one cookie, a session cookie that keeps you signed in. It is HttpOnly, so page scripts cannot read it, and it is Secure when the site is served over HTTPS.</p>
    <p>Your browser also keeps your appearance choice, sidebar and prompt preferences, and unsent drafts on this device, in local storage.</p>
    <p>There are no analytics, advertising or tracking scripts, and no third-party fonts or embeds.</p>
    <h2>Who else sees it</h2>
    <ul>
      <li>The operator’s email provider delivers verification, reset and email-change messages, so it handles your address and those messages.</li>
      <li>Your browser’s push service, run by Google, Mozilla, Apple or Microsoft depending on your browser, learns that a reminder was sent to a device identifier on a given day. It never receives what you wrote.</li>
      <li>To slow password guessing, the server keeps your IP address and the email typed into sign-in and recovery forms in memory for up to 15 minutes. They are not saved.</li>
    </ul>
    <h2>Your choices</h2>
    <ul>
      <li>Export a JSON backup, which includes your mood ratings, or Markdown. Exports do not include version history.</li>
      <li>Delete the version history of a journal day.</li>
      <li>Clear a day’s mood with the Clear button next to it.</li>
      <li>Restore a backup.</li>
      <li>Change your name, email or password.</li>
      <li>Turn off reminders.</li>
      <li>Delete your account with your current password, which deletes your data.</li>
    </ul>
    <h2>Security</h2>
    <p>Passwords and sign-in tokens are stored only as hashes. Email links work once and expire. Traffic is encrypted with HTTPS when the operator sets it up.</p>
    <h2>Children</h2>
    <p>This service is not intended for children. If a child has made an account, use the contact below and it will be removed.</p>
    <h2>Changes to this policy</h2>
    <p>When this policy changes, the date above changes. Significant changes are shown here.</p>
  </LegalPage>;
}
