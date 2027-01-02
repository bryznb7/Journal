import { AGE_RULE, AGE_RULE_IN_FULL, PRODUCT_NAME } from "../../lib/brand";
import { contactEmail } from "../../lib/contact";
import { legalValues } from "../../lib/legal";
import { LegalPage } from "./legal-page";

export function PrivacyText({ env }: { env: { [name: string]: string | undefined } }) {
  const legal = legalValues(env);
  return <LegalPage title="Privacy Policy" email={contactEmail(env.NOWMENT_CONTACT_EMAIL)} effective={legal.effectiveDate}>
    <p>This Privacy Policy explains what personal data {PRODUCT_NAME} collects, why, where it is kept, who else can see it and the choices you have. It applies to the {PRODUCT_NAME} website and the installable app.</p>
    <h2>1. Who we are</h2>
    <p>{PRODUCT_NAME} is run by an individual, not a company: {legal.operator}. The operator decides how your data is processed and is the controller of your personal data. In this policy “we” and “us” mean the operator.</p>
    <h2>2. What we collect</h2>
    <ul>
      <li>Your email address and display name.</li>
      <li>Your password never reaches the server. Your browser turns it into two keys: a sign-in key, which the server stores only as an Argon2 hash, and a key that locks your journal.</li>
      <li>Your journal entries, thoughts, the thought types you create and your goals, encrypted in your browser before they are sent.</li>
      <li>Photos and audio you add to a day or a thought, with their captions and file names, encrypted in your browser before they are sent. Photos are made smaller and saved again in your browser first, which removes the location and camera details a phone stores in a picture. They are kept as files on the server’s disk, up to 1 GiB per account.</li>
      <li>The place you add to a day or a thought: a name you type, the position your browser gives once when you choose Use my location, or both, encrypted in your browser before it is sent. The position is kept to about 11 m. Nowment never follows your location and loads no map; Open in OpenStreetMap opens openstreetmap.org in a new tab only when you choose it, and that site then sees the position.</li>
      <li>Up to 20 earlier versions of each journal day. They have no expiry: they stay until newer versions replace them, you delete that day’s history, the day is restored from a backup, or the account is deleted.</li>
      <li>Your settings, including your appearance choice and, if you set them, your birth date, reminder time and time zone.</li>
      <li>Sign-in sessions, stored only as a hash and lasting 30 days. Each keeps when it started, when it was last used (to the hour) and a short label of the browser and system it was made from, such as “Firefox on Windows”, so you can see and sign out your devices on the Account page. The full browser identification string is not stored.</li>
      <li>A new email address you asked for, kept until you confirm it or the link expires.</li>
      <li>Your journal key, locked once with your password and once with your recovery key. The server cannot unlock either copy.</li>
      <li>If you turn on two-factor sign-in, its secret key and your recovery codes, the codes stored only as a hash. Turning it off or deleting your account removes them.</li>
      <li>If you add passkeys, for each one its public key and credential ID, the name you give it, when it was added and last used, the model ID its authenticator reports, and whether it is synced. The private key stays on your device or in your password manager and is never sent to us. While you add a passkey or sign in with one, the server keeps a one-time challenge that works for up to 5 minutes. It is deleted when you use it, or by an hourly clean-up if you do not. Removing a passkey or deleting your account removes its data.</li>
    </ul>
    <h2>3. Why we collect it</h2>
    <p>We use it to run your account and show your own writing back to you. Nothing is sold or used for advertising.</p>
    <p>The legal basis is contract for your account, consent for push reminders, and legitimate interest for abuse prevention and the bot check.</p>
    <h2>4. End-to-end encryption</h2>
    <p>Your writing is end-to-end encrypted: your browser encrypts your journal, its versions, your thoughts, thought types, goals, places, photos and audio with a key only your password or recovery key can unlock, and the server stores only the encrypted text and files. The operator cannot read it in the database, on the server’s disk or in backups.</p>
    <p>Some things are not encrypted, so the server can do its part: the dates you wrote on and how many words each day, version and thought has, which drive reviews, Life in weeks, the streak and reminders; when each day, version, thought and goal was created, saved or last changed; which of your thought types a thought has, and whether a day or thought has a place; goal dates and progress, and when you completed or dropped a goal; how many photos and recordings you added, which of the two each one is, their sizes, when you added them and the day or thought they belong to; and your settings.</p>
    <p>A web app has one limit: the server sends the page’s code, so a server changed to send different code could copy your password as you type it. Encryption protects what is stored, not against a server that turns against you.</p>
    <p>Writing saved before encryption was turned on for your account can stay readable in backups until they expire (see section 7), and in the database’s free space and change log until that space is reused, which has no fixed time limit.</p>
    <h2>5. Where it is stored</h2>
    <p>Your data is kept in a PostgreSQL database on a server run by {legal.host} in {legal.region}.</p>
    <p>If you live outside that region, using {PRODUCT_NAME} is an international transfer of your data.</p>
    <p>Every page is always served over HTTPS.</p>
    <h2>6. Who else sees it</h2>
    <ul>
      <li>{legal.host}, which runs the server.</li>
      <li>{legal.backupProvider}, which stores the encrypted backups.</li>
      <li>{legal.emailProvider}, the email provider, which delivers verification, reset and email-change messages, so it handles your address and those messages.</li>
      <li>The sign-up, resend and password reset forms, and the sign-in form after many failed attempts for one email, load Cloudflare Turnstile, a bot check, as a script and frame from challenges.cloudflare.com. Cloudflare sees your IP address and browser signals.</li>
      <li>If you turn on reminders, we store the reminder time, your time zone and a push address for each device. Your browser’s push service (Apple, Google, Mozilla or Microsoft, depending on the browser) delivers a reminder with no content. Turning reminders off or deleting your account removes this data. The server also notes the days it sent you a reminder and the time it was for, so it does not send one twice; each note is deleted within 4 days, or with your account.</li>
      <li>To limit repeated attempts, the server keeps your IP address and the email you type in memory for up to 16 minutes. They are not saved.</li>
      <li>To limit email-change links, the server counts them in memory for 24 hours, per account and per new address. For the new address it keeps only a one-way code made from it, never the address itself, and the count is not saved.</li>
      <li>Server logs are built to keep out your journal text and email address, and are deleted after 14 days.</li>
    </ul>
    <p>We do not share your data with anyone else, unless the law requires it.</p>
    <h2>7. How long we keep it</h2>
    <p>Your account is kept until you delete it.</p>
    <p>Accounts that are never verified are deleted once they are 7 days old and no verification link we sent them is still valid.</p>
    <p>Version history is kept in the database, deleted with your account, and not included in the JSON export.</p>
    <p>Backups are copied encrypted (restic) off the server to {legal.backupProvider}. A local copy stays on the server for about 8 days, or longer while the off-server copy fails. Off-server backups are kept as 14 daily and 8 weekly snapshots, so deleted data can remain in backups for about 8 weeks. {legal.backupProvider} may then keep the deleted backup files, still encrypted, for about 30 days more.</p>
    <h2>8. Cookies and local storage</h2>
    <p>An HttpOnly session cookie keeps you signed in. Page scripts cannot read it.</p>
    <p>Your browser also keeps your appearance choice, sidebar and prompt preferences, and unsent drafts on this device, in local storage. So you can write today’s entry without a connection, it also keeps the number that identifies your account until you sign out. Until you sign out it also keeps your journal key, which page scripts can use but cannot read out, and a copy of your journal for search. Your writing in that copy is encrypted, but its dates and times, word counts, goal dates and progress, and your settings, including your birth date, are not. Photos you add are kept there too, encrypted, until they are saved, you discard them or you sign out. Photos and audio you open can stay in the browser’s cache, still encrypted, for up to a year or until you clear it, also after you sign out.</p>
    <p>No analytics, ads or tracking.</p>
    <h2>9. Security</h2>
    <p>Passwords and sign-in tokens are stored only as hashes. Email links work once and expire.</p>
    <p>If you forget your password, only your recovery key can unlock your journal. Nobody else can, including the operator, so a password reset without it erases your journal.</p>
    <h2>10. Your rights</h2>
    <p>You can ask for access to your data, its correction or deletion, and its portability, and you have the right to object. You can also complain to a data protection authority. Send requests to the contact address below.</p>
    <h2>11. Your choices</h2>
    <ul>
      <li>Export a JSON backup or Markdown. Exports are unlocked in your browser and saved as plain text, so keep them safe, and they do not include version history.</li>
      <li>Delete the version history of a journal day.</li>
      <li>Restore a backup.</li>
      <li>Import past writing from Day One, Journey, Markdown or text files, or a {PRODUCT_NAME} backup. The files are read in your browser, and only the dated text is sent to {PRODUCT_NAME}, encrypted; photos, other media and the files themselves stay on your device.</li>
      <li>Change your name, email or password.</li>
      <li>Add, rename or remove passkeys.</li>
      <li>Turn off reminders.</li>
      <li>Delete your account with your current password, which deletes your data.</li>
    </ul>
    <h2>12. Age</h2>
    <p>Sign-up asks you to confirm: “{AGE_RULE}” This means: {AGE_RULE_IN_FULL}</p>
    <p>If an account was made by someone this rule does not allow, use the contact below and it will be removed.</p>
    <h2>13. Changes to this policy</h2>
    <p>When this policy changes, the date on this page changes. Significant changes are shown here.</p>
  </LegalPage>;
}
