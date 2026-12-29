import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LegalPage } from "../features/legal/legal-page";
import { PrivacyText } from "../features/legal/privacy-text";
import { TermsText } from "../features/legal/terms-text";
import { PRODUCT_NAME } from "../lib/brand";
import { contactEmail } from "../lib/contact";
import { legalDate, legalText, legalValues } from "../lib/legal";

export const FULL = {
  NOWMENT_LEGAL_OPERATOR: " Jane Owner ",
  NOWMENT_LEGAL_REGION: " Frankfurt, Germany ",
  NOWMENT_LEGAL_HOST: " Example Hosting ",
  NOWMENT_LEGAL_BACKUP_PROVIDER: " Example Backups ",
  NOWMENT_LEGAL_EMAIL_PROVIDER: " Example Mail ",
  NOWMENT_LEGAL_GOVERNING_LAW: " the laws of Ireland ",
  NOWMENT_LEGAL_EFFECTIVE_DATE: " 2026-12-01 ",
} as const;

const NAMES = ["OPERATOR", "REGION", "HOST", "BACKUP_PROVIDER", "EMAIL_PROVIDER", "GOVERNING_LAW", "EFFECTIVE_DATE"].map((n) => `NOWMENT_LEGAL_${n}`);

test("AC-12 legal values are required and an empty env names every one", () => {
  assert.throws(() => legalValues({}), (e: Error) => e.message.startsWith("Missing legal settings: ") && NAMES.every((n) => e.message.includes(n)));
});

test("AC-13 legal values are trimmed", () => {
  assert.deepEqual(legalValues(FULL), { operator: "Jane Owner", region: "Frankfurt, Germany", host: "Example Hosting",
    backupProvider: "Example Backups", emailProvider: "Example Mail", governingLaw: "the laws of Ireland", effectiveDate: "2026-12-01" });
});

test("AC-14 a missing or invalid value names its variable", () => {
  assert.throws(() => legalValues({ ...FULL, NOWMENT_LEGAL_REGION: undefined }), /Missing legal settings: NOWMENT_LEGAL_REGION$/);
  assert.throws(() => legalValues({ ...FULL, NOWMENT_LEGAL_HOST: "<b>" }), /Missing legal settings: NOWMENT_LEGAL_HOST$/);
  assert.throws(() => legalValues({ ...FULL, NOWMENT_LEGAL_EFFECTIVE_DATE: "2026-02-30" }), /Missing legal settings: NOWMENT_LEGAL_EFFECTIVE_DATE$/);
});

test("AC-15 there is no draft status", () => {
  assert.deepEqual(legalValues({ ...FULL, NOWMENT_LEGAL_STATUS: "draft" }), legalValues(FULL));
  assert.ok(!read("lib/legal.ts").includes("STATUS"));
});

test("AC-16 unsafe values are null", () => {
  for (const v of ["a<b", "a>b", "a\nb", "a\u007fb", "x".repeat(121), "   "]) {
    assert.equal(legalText(v), null, JSON.stringify(v));
  }
  assert.equal(legalText("x".repeat(120)), "x".repeat(120));
});

test("AC-17 effective date is a real calendar date", () => {
  for (const v of ["2026-02-30", "2026-2-3", "2026-02-03T00:00", "9999-99-99"]) {
    assert.equal(legalDate(v), null, v);
  }
  assert.equal(legalDate("2026-12-01"), "2026-12-01");
  const files = ["lib/legal.ts", ...readdirSync(new URL("../features/legal/", import.meta.url)).map((f) => `features/legal/${f}`)];
  for (const file of files) assert.ok(!read(file).includes("toLocaleDateString"), file);
});

test("legal values follow the same rule as the API's open sign-up check", () => {
  const fixture: Record<"values" | "dates", { value: string; valid: boolean }[]> =
    JSON.parse(readFileSync(new URL("../../api/internal/config/testdata/legal-values.json", import.meta.url), "utf8"));
  const accepted = (value: string) => {
    try {
      legalValues({ ...FULL, NOWMENT_LEGAL_OPERATOR: value });
      return true;
    } catch {
      return false;
    }
  };
  for (const { value, valid } of fixture.values) {
    assert.equal(legalText(value) !== null, valid, JSON.stringify(value));
    assert.equal(accepted(value), valid, JSON.stringify(value));
  }
  for (const { value, valid } of fixture.dates) assert.equal(legalDate(value) !== null, valid, JSON.stringify(value));
});

test("contactEmail rejects empty, malformed and injectable values", () => {
  const bad = [undefined, "", "   ", "not-an-email", "a@b", "a b@c.d", "x@y.z?subject=hi", `${"a".repeat(245)}@example.com`,
    "a@b.co,c@d.co", "a@b.co;c@d.co", "a@b.co&bcc=x@y.z", "a<b>@c.de", 'a"b@c.de'];
  for (const raw of bad) assert.equal(contactEmail(raw), null, String(raw));
});

test("contactEmail returns the trimmed address", () => {
  assert.equal(contactEmail(" owner@example.test "), "owner@example.test");
});

test("contactEmail accepts 254 characters and rejects 255", () => {
  const at = (n: number) => `${"a".repeat(n - "@example.com".length)}@example.com`;
  assert.equal(contactEmail(at(254)), at(254));
  assert.equal(contactEmail(at(255)), null);
});

test("LegalPage renders the mailto link or the fallback", () => {
  const html = (email: string | null) => renderToStaticMarkup(createElement(LegalPage, { title: "T", email }, null));
  assert.ok(html("owner@example.test").includes('href="mailto:owner@example.test"'));
  const none = html(null);
  assert.ok(none.includes("Contact details have not been set up for this installation yet."));
  assert.ok(!none.includes("mailto:"));
});

test("the product name lives in brand.ts", () => {
  assert.equal(PRODUCT_NAME, "Nowment");
});

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const root = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const pages = ["app/privacy/page.tsx", "app/terms/page.tsx"];
const texts = ["features/legal/privacy-text.tsx", "features/legal/terms-text.tsx"];
const render = (component: typeof PrivacyText, env: Record<string, string | undefined>) =>
  renderToStaticMarkup(createElement(component, { env })).replaceAll("<!-- -->", "");

test("legal text takes the product name from brand.ts and the pages read the env per request", () => {
  for (const file of [...pages, ...texts, "features/legal/legal-page.tsx"]) assert.ok(!read(file).includes("Daybook"), `${file} hard-codes the name`);
  for (const file of texts) for (const s of ["PRODUCT_NAME", "contactEmail(env.NOWMENT_CONTACT_EMAIL)"]) assert.ok(read(file).includes(s), `${file}: ${s}`);
  for (const file of pages) {
    const src = read(file);
    for (const s of ["await connection()", "env={process.env}"]) assert.ok(src.includes(s), `${file}: ${s}`);
    assert.ok(!src.includes("use client"), file);
  }
});

test("the legal frame links the contact address and falls back", () => {
  const src = read("features/legal/legal-page.tsx");
  for (const s of ["mailto:", "Contact details have not been set up for this installation yet.", "PublicShell"]) assert.ok(src.includes(s), s);
});

test("the privacy page says what it must plainly", () => {
  const src = read("features/legal/privacy-text.tsx");
  for (const s of ["is end-to-end encrypted", "Some things are not encrypted", "run by an individual"]) assert.ok(src.includes(s), s);
});

test("AC-18 legal pages are final: no draft banner or placeholder, and a missing value fails closed", () => {
  for (const component of [PrivacyText, TermsText]) {
    const html = render(component, FULL);
    for (const bad of ["Draft", "pending legal review", "owner to set", "Not yet in effect", "NOWMENT_"]) assert.ok(!html.includes(bad), `${component.name} ${bad}`);
    assert.throws(() => render(component, {}), /Missing legal settings/, component.name);
    assert.throws(() => render(component, { ...FULL, NOWMENT_LEGAL_HOST: "" }), /NOWMENT_LEGAL_HOST/, component.name);
  }
  const privacy = render(PrivacyText, FULL);
  for (const s of ["Jane Owner", "Example Hosting in Frankfurt, Germany", "Example Backups", "Example Mail", "Effective 2026-12-01"]) assert.ok(privacy.includes(s), s);
  const terms = render(TermsText, FULL);
  for (const s of ["Jane Owner", "the laws of Ireland", "Effective 2026-12-01"]) assert.ok(terms.includes(s), s);
  for (const file of ["features/legal/legal-page.tsx", "features/legal/legal-page.module.css"]) assert.ok(!/draft/i.test(read(file)), file);
});

test("AC-19 deploy passes the legal settings", () => {
  const compose = root("deploy/compose.yaml");
  const example = root("deploy/.env.example");
  const names = NAMES;
  for (const file of [compose, example]) assert.ok(!file.includes("NOWMENT_LEGAL_STATUS"));
  const block = (name: string) => compose.slice(compose.search(new RegExp(`^  ${name}:`, "m"))).split(/\r?\n\r?\n/)[0];
  for (const n of names) {
    assert.ok(block("web").includes(`${n}: \${${n}:-`), `web ${n}`);
    assert.match(example, new RegExp(`^${n}=\\r?$`, "m"), `.env.example ${n}`);
  }
  for (const n of names) assert.ok(block("api").includes(`${n}: \${${n}:-`), `api ${n}`);
  assert.match(example, /^SMTP_FROM_NAME=Nowment\r?$/m);
});

test("AC-20 privacy says what it must", () => {
  const html = render(PrivacyText, FULL);
  for (const s of ["challenges.cloudflare.com", "Cloudflare Turnstile", "No analytics, ads or tracking", "always served over HTTPS",
    "end-to-end encrypted", "The operator cannot read it", "recovery key", "a server that turns against you", "run by an individual", "legitimate interest",
    "consent", "international", "right to object", "portability", "data protection authority", "restic", "push service", "time zone",
    "session cookie", "version history", "until you delete"]) assert.ok(html.includes(s), s);
  for (const s of ["no third-party fonts or embeds", "when the operator sets it up"]) assert.ok(!html.includes(s), s);
});

test("privacy says what a passkey stores, for as long as the code keeps it", () => {
  const stated = JSON.parse(root("apps/api/internal/auth/testdata/stated-limits.json"));
  const html = render(PrivacyText, FULL);
  for (const s of ["public key and credential ID", "the name you give it", "when it was added and last used", "model ID its authenticator reports", "whether it is synced",
    "The private key stays on your device or in your password manager and is never sent to us.", `one-time challenge that works for up to ${stated.passkeyMinutes} minutes. It is deleted when you use it, or by an hourly clean-up if you do not.`,
    "Removing a passkey or deleting your account removes its data.", "Add, rename or remove passkeys."]) assert.ok(html.includes(s), s);
});

test("AC-21 no age in years", () => {
  for (const file of [...texts, "features/help/help-text.tsx", "features/landing/landing-page.tsx"]) assert.doesNotMatch(read(file), /\d+\s*years? old/, file);
});

test("AC-22 privacy numbers come from the code", () => {
  const days = JSON.parse(root("apps/api/internal/auth/testdata/stated-limits.json")).unverifiedDays;
  const backup = root("scripts/backup-postgres.sh");
  const [, daily, weekly] = backup.match(/--keep-daily (\d+) --keep-weekly (\d+)/) ?? [];
  const keep = backup.match(/BACKUP_KEEP_DAYS:-(\d+)/)?.[1];
  assert.ok(days && daily && weekly && keep);
  const html = render(PrivacyText, FULL);
  for (const s of [`${days} days`, `${daily} daily`, `${weekly} weekly`, `about ${weekly} weeks`, `about ${Number(keep) + 1} days, or longer while the off-server copy fails`]) assert.ok(html.includes(s), s);
  assert.ok(html.includes("Example Backups may then keep the deleted backup files, still encrypted, for about 30 days more"));
  assert.ok(backup.includes('-mtime +"$KEEP" -delete'));
});

test("privacy lists everything the server can read about the writing", () => {
  const html = render(PrivacyText, FULL);
  const start = html.indexOf("Some things are not encrypted");
  const paragraph = html.slice(start, html.indexOf("</p>", start));
  for (const s of ["the dates you wrote on", "how many words", "was created, saved or last changed", "which of your thought types a thought has", "whether a day or thought has a place",
    "goal dates and progress", "completed or dropped a goal", "how many photos and recordings", "which of the two each one is", "their sizes", "when you added them", "your settings"]) assert.ok(paragraph.includes(s), s);
});

test("privacy says how long a sent reminder is noted, from the purge", () => {
  const days = JSON.parse(root("apps/api/internal/auth/testdata/stated-limits.json")).reminderClaimDays;
  assert.ok(render(PrivacyText, FULL).includes(`each note is deleted within ${days + 2} days, or with your account`));
});

test("privacy says what stays readable or cached in the browser", () => {
  const html = render(PrivacyText, FULL);
  assert.ok(!html.includes("an encrypted copy of your journal"));
  assert.ok(html.includes("Your writing in that copy is encrypted, but its dates and times, word counts, goal dates and progress, and your settings, including your birth date, are not."));
  const seconds = Number(root("apps/api/internal/httpapi/media_routes.go").match(/private, max-age=(\d+), immutable/)?.[1]);
  assert.equal(seconds, 365 * 24 * 60 * 60);
  assert.ok(html.includes("Photos and audio you open can stay in the browser’s cache, still encrypted, for up to a year or until you clear it, also after you sign out."));
});

test("privacy gives no time limit for old writing in the database’s free space", () => {
  const html = render(PrivacyText, FULL);
  assert.ok(!html.includes("reused or expire, at most"));
  assert.ok(html.includes("can stay readable in backups until they expire (see section 7), and in the database’s free space and change log until that space is reused, which has no fixed time limit."));
});

test("privacy states how long the server keeps typed addresses and email-change counts, from the code", () => {
  const stated = JSON.parse(root("apps/api/internal/auth/testdata/stated-limits.json"));
  const html = render(PrivacyText, FULL);
  const memory = [...html.matchAll(/in memory for (?:up to )?(\d+) (minutes?|hours?)/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(memory, [`${stated.addressMemoryMinutes} minutes`, `${stated.emailChangeHours} hours`]);
  assert.ok(html.includes("the email you type in memory for up to"));
  assert.ok(html.includes("per account and per new address. For the new address it keeps only a one-way code made from it, never the address itself"));
});

test("AC-24 terms", () => {
  const html = render(TermsText, FULL);
  for (const s of ["the laws of Ireland", "EULA", "where practical, by email"]) assert.ok(html.includes(s), s);
  assert.ok(!html.includes("announced by email before they take effect"));
});

test("the footer links both legal pages and the sign-up form states the agreement", () => {
  const shell = read("features/landing/public-shell.tsx");
  const footer = shell.slice(shell.indexOf("<footer"));
  for (const s of ['href="/privacy"', 'href="/terms"']) assert.ok(footer.includes(s), s);
  const all = read("features/account/auth-forms.tsx");
  const start = all.indexOf("export function SignUpForm");
  const form = all.slice(start, all.indexOf("export function", start + 1));
  for (const s of ["By creating an account you agree to the", 'href="/terms"', 'href="/privacy"']) assert.ok(form.includes(s), s);
});

test("deploy files pass the contact address to the web service", () => {
  assert.ok(root("deploy/compose.yaml").includes("NOWMENT_CONTACT_EMAIL: ${NOWMENT_CONTACT_EMAIL:-${DAYBOOK_CONTACT_EMAIL:-}}"));
  assert.ok(root("deploy/.env.example").includes("NOWMENT_CONTACT_EMAIL="));
});

test("privacy states the log rule", () => {
  const s = "Server logs are built to keep out your journal text and email address, and are deleted after 14 days.";
  assert.ok(render(PrivacyText, FULL).includes(s));
  for (const f of ["docs/reference/security-headers-and-logs.md", "docs/how-to/operate-the-server.md"]) assert.ok(root(f).includes(s), f);
});

test("privacy says an import is read in the browser and sends only dated text, encrypted", () => {
  const s = "Import past writing from Day One, Journey, Markdown or text files, or a Nowment backup. The files are read in your browser, and only the dated text is sent to Nowment, encrypted; photos, other media and the files themselves stay on your device.";
  assert.ok(render(PrivacyText, FULL).includes(s));
});
