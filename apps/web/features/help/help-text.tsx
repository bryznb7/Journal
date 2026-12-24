import { CONTACT_FALLBACK, LegalPage } from "../legal/legal-page";
import { PRODUCT_NAME } from "../../lib/brand";

export function HelpText({ email }: { email: string | null }) {
  return <LegalPage title="Help" lede="Answers about invitations, emails that do not arrive, passwords, two-factor sign-in, exporting your journal and deleting your account.">
    <section aria-labelledby="invitation">
      <h2 id="invitation">Ask for an invitation</h2>
      <p>Each {PRODUCT_NAME} is run by one person, who decides who can join. When it is invite-only, they add your exact email address to its list, and you create your account with that same address.</p>
      <p>If sign-up says your address isn’t on the list, check it is typed exactly as you gave it, then ask to be added.</p>
      {email ? <p>To ask for an invitation, write to <a href={`mailto:${email}?subject=${encodeURIComponent(`Invitation to ${PRODUCT_NAME}`)}`}>{email}</a> from the address you want to use.</p> : <p>To ask for an invitation, ask the person who runs this {PRODUCT_NAME} to add your email address.</p>}
    </section>
    <section aria-labelledby="email">
      <h2 id="email">Didn’t get the email?</h2>
      <p>Check your spam folder first. Verification and email-change links last 24 hours; reset links last 1 hour.</p>
      <p>If you try to sign in before verifying, a Resend verification email button appears. Select it and a new link is sent.</p>
      <p>If the link has expired, use Send a new link on the page it opens. Typed the wrong address? Sign up again with the right one.</p>
      <p>If you asked several times in a short time, wait 15 minutes and try again.</p>
      <p>Resend does not reissue email-change links. Change the email again instead.</p>
      <p>The reply is the same whether or not an account exists.</p>
      <p>The verify page asks for the sign-up password.</p>
      <p>Never-verified accounts are deleted once they are 7 days old and no verification link we sent them is still valid.</p>
    </section>
    <section aria-labelledby="password">
      <h2 id="password">Forgot your password?</h2>
      <p>Use <a href="/forgot-password">Forgot password</a> and follow the link we email you. Never verified? Use Resend verification email, not Forgot password.</p>
      <p>Only verified accounts get a link, and it lasts 1 hour.</p>
      <p>If sign-up says this email already has an account, use Forgot password.</p>
      <p>Your journal is encrypted with your password, so a reset asks for the recovery key you saved when Nowment first protected your journal. With it, your journal stays as it was. Without it, Nowment has no way to unlock what you wrote, so the reset starts an empty journal and erases the old one.</p>
      <p>Lost your recovery key but still know your password? Make a new one in Settings &gt; Security &gt; Recovery key.</p>
      <p>Choose a new password of at least 12 characters. Resetting signs you out on every device and turns off reminders, so turn them back on after signing in.</p>
      <p>Resetting your password does not turn off two-factor sign-in: you still need your authenticator app or a recovery code.</p>
      <p>Resetting your password also removes your passkeys, so a passkey someone else added stops working too. Add yours again in Settings &gt; Security &gt; Passkeys.</p>
    </section>
    <section aria-labelledby="two-factor">
      <h2 id="two-factor">Lost the phone with your authenticator app?</h2>
      <p>When you turned on two-factor sign-in you got 10 recovery codes. Enter one in the Authentication code box when you sign in; each code works once.</p>
      <p>Then open Settings &gt; Security &gt; Two-factor sign-in, select Turn off, and turn it on again with your new phone. New recovery codes replace all the old ones.</p>
      <p>A wrong code can be tried 10 times in 15 minutes. After that, wait and try again.</p>
      <p>No recovery codes left? Write to the contact address below from the email on your account. Without the codes, getting back in can take a while, because we have to be sure it is you.</p>
    </section>
    <section aria-labelledby="export">
      <h2 id="export">How do I export my journal?</h2>
      <p>Settings &gt; Backup and restore &gt; Download a backup gives a JSON file with your entries, thought types, thoughts, goals and settings. It does not include version history, reminders, your account or your password. The file is unlocked on your device and holds your writing as plain text, so keep it somewhere safe.</p>
      <p>Backups made before the app was renamed still restore. Their file names start with <code>dearo</code> instead of <code>nowment</code>.</p>
      <p>Restoring replaces everything currently in your journal and clears version history.</p>
      <p>Photos and audio are not in that file. Settings &gt; Backup and restore &gt; Download photos and audio gives a zip of them, unlocked on your device and named by day; it cannot be restored. Restoring a backup keeps the photos and audio on your days and deletes those on thoughts. Photos and audio have their own space of 1 GiB, and each file can be up to 25 MiB.</p>
      <p>The place you add to a day or a thought is in the backup file, and a day&apos;s place is also in the Markdown export and on printed pages.</p>
      <p>Settings &gt; Download as text gives a Markdown file that is for reading only and cannot be restored.</p>
      <p>Settings &gt; Print or save as PDF lays out the days you choose for paper. Your browser&apos;s Print can also save them as a PDF.</p>
      <p>Each account holds up to 56 MiB of writing, and version history counts toward it. If Nowment says your storage is full, delete or shorten something, or open a day&apos;s version history and choose Delete history for this day.</p>
    </section>
    <section aria-labelledby="delete">
      <h2 id="delete">How do I delete my account?</h2>
      <p><a href="#export">Download a backup first</a>, because deleting cannot be undone.</p>
      <p>Your account is deleted straight away and for good, and unsent drafts on this device are cleared. The encrypted files of your photos and audio leave the server within about 2 hours.</p>
      <p>Settings &gt; your name &gt; Delete account, enter your current password, select Delete my account, then confirm.</p>
      <p>Unsent drafts on your other devices stay in those browsers until you clear the site’s data there, and your journal key and a copy of your journal stay until you next open Nowment there. Backups can keep data for about 8 weeks.</p>
      <p>See <a href="/delete-account">Delete your Nowment account</a> for everything that is kept and for how long, or if you can’t sign in to delete it.</p>
    </section>
    <section aria-labelledby="feedback">
      <h2 id="feedback">Send feedback</h2>
      {email ? <p>Questions, problems or ideas: <a href={`mailto:${email}`}>{email}</a>.</p> : <p>{CONTACT_FALLBACK}</p>}
    </section>
  </LegalPage>;
}
