import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { savePublicTheme } from "../lib/theme";

function stubBrowser(t: test.TestContext, setItem: (key: string, value: string) => void) {
  const g = globalThis as Record<string, unknown>;
  const names = ["document", "localStorage"];
  const saved = names.map((n) => Object.getOwnPropertyDescriptor(globalThis, n));
  const metas: { content?: string }[] = [];
  const document = {
    documentElement: { dataset: {} as Record<string, string> },
    metas,
    getElementById: () => null,
    createElement: () => ({ setAttribute() {} }) as { content?: string; setAttribute(): void },
    head: { prepend: (meta: { content?: string }) => { metas.push(meta); } }
  };
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define("document", document);
  define("localStorage", { setItem });
  t.after(() =>
    names.forEach((n, i) => {
      if (saved[i]) Object.defineProperty(globalThis, n, saved[i]!);
      else delete g[n];
    }),
  );
  return document;
}

test("savePublicTheme sets the theme and stores only the appearance mode", (t) => {
  const store: Record<string, string> = {};
  const doc = stubBrowser(t, (k, v) => {
    store[k] = v;
  });
  savePublicTheme("dark");
  assert.equal(doc.documentElement.dataset.theme, "dark");
  assert.deepEqual(doc.metas.map((meta) => meta.content), ["#121417"]);
  assert.deepEqual(store, { "nowment:theme": '{"appearanceMode":"dark"}' });
});

test("savePublicTheme survives blocked storage", (t) => {
  const doc = stubBrowser(t, () => {
    throw new Error("blocked");
  });
  assert.doesNotThrow(() => savePublicTheme("light"));
  assert.equal(doc.documentElement.dataset.theme, "light");
});

test("theme toggle is a labelled radiogroup that only writes local storage", () => {
  const src = readFileSync(new URL("../features/landing/theme-toggle.tsx", import.meta.url), "utf8");
  for (const s of ['"use client"', 'role="radiogroup"', 'aria-label="Appearance"', 'role="radio"', "aria-checked", "savePublicTheme"]) {
    assert.ok(src.includes(s), s);
  }
  assert.ok(!src.includes("fetch(") && !src.includes("/api/"));
});

const mockups = () => readFileSync(new URL("../features/landing/mockups.tsx", import.meta.url), "utf8");

test("mockups are aria-hidden, static and deterministic", () => {
  const src = mockups();
  assert.ok(src.includes('aria-hidden="true"'));
  for (const bad of ["<a ", "<a>", "<button", "<input", "<select", "<textarea", "tabIndex", "Date.now", "new Date("]) {
    assert.ok(!src.includes(bad), `mockups.tsx must not include ${bad}`);
  }
});

test("mockup data lives only in SAMPLE_ constants", () => {
  const names = [...mockups().matchAll(/^(?:export )?const (\w+)/gm)].map((m) => m[1]);
  assert.ok(names.includes("SAMPLE_TODAY"));
  for (const name of names) assert.match(name, /^(?:SAMPLE_|[A-Z][a-z0-9])/, `${name} is neither SAMPLE_ nor PascalCase`);
});

const authFiles = [
  ["features/account/auth-page.tsx", ""],
  ["features/landing/public-shell.tsx", ""],
  ["app/sign-in/[[...sign-in]]/page.tsx", "Sign in – Nowment"],
  ["app/sign-up/[[...sign-up]]/page.tsx", "Create account – Nowment"],
  ["app/forgot-password/page.tsx", "Reset password – Nowment"],
  ["app/reset-password/page.tsx", "Choose a new password – Nowment"],
  ["app/verify-email/page.tsx", "Confirm your email – Nowment"],
  ["app/privacy/page.tsx", "Privacy Policy – ${PRODUCT_NAME}"],
  ["app/terms/page.tsx", "Terms of Service – ${PRODUCT_NAME}"],
];

test("auth pages never read the cookie and each sets its title", () => {
  for (const [file, title] of authFiles) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.ok(!src.includes("cookies") && !src.includes("redirect("), file);
    if (title) assert.ok(src.includes("export const metadata") && src.includes(title), file);
  }
});

test("old auth layout rules are gone", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  for (const s of [".auth-page", ".auth-intro", ".auth-brand"]) assert.ok(!css.includes(s), s);
});

const PAGE_COPY = [
  "Nowment", "Sign in", "Create account", "A private daily journal.", "©", "Help",
  "Light", "Dark", "System",
  "End-to-end encrypted", "A private daily journal, one page a day.",
  "Write a few lines each day, add photos, audio and places, and read what you wrote on this date in earlier years.",
  "Ask for an invitation", "Invited already? Create your account",
  "Free to use", "No ads or tracking", "On your phone and computer",
  "Example", "Today", "Today’s question", "Today’s page, dated today where you are. The writing is made up.", "words · Saved just now",
  "Today’s page, and the days around it.", "Home opens on today’s page, beside your last seven days, what you wrote a year ago and the days before.",
  "Search", "Ctrl K", "Home", "Journal", "Thoughts", "Memories", "Goals", "Reviews", "This week", "This year", "Settings",
  "Another question", "Last 7 days", "A year ago today", "Earlier days", "The Home screen. Alex and every line of writing are made up.",
  "Everything a journal needs, nothing it doesn’t.",
  "One page a day", "Answer the day’s question or write freely. Every page saves as you type, and today’s page works offline.",
  "On this day", "Read what you wrote on the same date in earlier years.",
  "Thoughts and goals", "Keep ideas and goals beside your days, with your own types and tags.",
  "Photos, audio and places", "Add a picture, an audio clip or where you were to any day or thought.",
  "Your week and year", "See which days you wrote and how much, as totals. No streaks to keep.",
  "Bring your old journal", "Import past writing from Day One, Journey, Markdown or text files.",
  "Private by design.", "Free to use. For ages 13 and up. Run by an individual, not a company.", "Read the Privacy Policy",
  "End-to-end encrypted", "Your writing, places, photos and audio are encrypted in your browser before they are sent, so the operator cannot read them. Dates and word counts are not encrypted.",
  "No tracking", "No analytics, ads or tracking. Nothing is sold or used for advertising.",
  "Yours to take or delete", "Export a backup or Markdown whenever you like. Deleting your account deletes your data, and backup copies are gone within about 3 months.",
  "Start your first page.", "Nowment is by invitation. Ask the person who runs it to add your email address, then create your account with it.",
  "Page not found.", "Page not found – Nowment", "This page doesn’t exist or has moved.", "Back to home", "Go to dashboard",
];

const LEGAL_COPY = [
  "Privacy", "Terms", "Privacy Policy", "Terms of Service", "Effective", "Contact details have not been set up for this installation yet.",
  "Contact",
  "Questions or requests about your data or these terms go to",
  "This Privacy Policy explains what personal data",
  "collects, why, where it is kept, who else can see it and the choices you have. It applies to the",
  "website and the installable app.",
  "1. Who we are",
  "is run by an individual, not a company:",
  ". The operator decides how your data is processed and is the controller of your personal data. In this policy “we” and “us” mean the operator.",
  "2. What we collect",
  "Your email address and display name.",
  "Your password never reaches the server. Your browser turns it into two keys: a sign-in key, which the server stores only as an Argon2 hash, and a key that locks your journal.",
  "Your journal entries, thoughts, the thought types you create and your goals, encrypted in your browser before they are sent.",
  "Photos and audio you add to a day or a thought, with their captions and file names, encrypted in your browser before they are sent. Photos are made smaller and saved again in your browser first, which removes the location and camera details a phone stores in a picture. They are kept as files on the server’s disk, up to 1 GiB per account.",
  "The place you add to a day or a thought: a name you type, the position your browser gives once when you choose Use my location, or both, encrypted in your browser before it is sent. The position is kept to about 11 m. Nowment never follows your location and loads no map; Open in OpenStreetMap opens openstreetmap.org in a new tab only when you choose it, and that site then sees the position.",
  "Up to 20 earlier versions of each journal day. They have no expiry: they stay until newer versions replace them, you delete that day’s history, the day is restored from a backup, or the account is deleted.",
  "Your settings, including your appearance choice and, if you set them, your birth date, reminder time and time zone.",
  "Sign-in sessions, stored only as a hash and lasting 30 days. Each keeps when it started, when it was last used (to the hour) and a short label of the browser and system it was made from, such as “Firefox on Windows”, so you can see and sign out your devices on the Account page. The full browser identification string is not stored.",
  "A new email address you asked for, kept until you confirm it or the link expires.",
  "Your journal key, locked once with your password and once with your recovery key. The server cannot unlock either copy.",
  "If you turn on two-factor sign-in, its secret key and your recovery codes, the codes stored only as a hash. Turning it off or deleting your account removes them.",
  "If you add passkeys, for each one its public key and credential ID, the name you give it, when it was added and last used, the model ID its authenticator reports, and whether it is synced. The private key stays on your device or in your password manager and is never sent to us. While you add a passkey or sign in with one, the server keeps a one-time challenge that works for up to 5 minutes. It is deleted when you use it, or by an hourly clean-up if you do not. Removing a passkey or deleting your account removes its data.",
  "3. Why we collect it",
  "We use it to run your account and show your own writing back to you. Nothing is sold or used for advertising.",
  "The legal basis is contract for your account, consent for push reminders, and legitimate interest for abuse prevention and the bot check.",
  "4. End-to-end encryption",
  "Your writing is end-to-end encrypted: your browser encrypts your journal, its versions, your thoughts, thought types, goals, places, photos and audio with a key only your password or recovery key can unlock, and the server stores only the encrypted text and files. The operator cannot read it in the database, on the server’s disk or in backups.",
  "Some things are not encrypted, so the server can do its part: the dates you wrote on and how many words each day, version and thought has, which drive reviews, Life in weeks, the streak and reminders; when each day, version, thought and goal was created, saved or last changed; which of your thought types a thought has, and whether a day or thought has a place; goal dates and progress, and when you completed or dropped a goal; how many photos and recordings you added, which of the two each one is, their sizes, when you added them and the day or thought they belong to; and your settings.",
  "A web app has one limit: the server sends the page’s code, so a server changed to send different code could copy your password as you type it. Encryption protects what is stored, not against a server that turns against you.",
  "Writing saved before encryption was turned on for your account can stay readable in backups until they expire (see section 7), and in the database’s free space and change log until that space is reused, which has no fixed time limit.",
  "5. Where it is stored",
  "Your data is kept in a PostgreSQL database on a server run by",
  "in",
  "If you live outside that region, using",
  "is an international transfer of your data.",
  "Every page is always served over HTTPS.",
  "6. Who else sees it",
  ", which runs the server.",
  ", which stores the encrypted backups.",
  ", the email provider, which delivers verification, reset and email-change messages, so it handles your address and those messages.",
  "The sign-up, resend and password reset forms, and the sign-in form after many failed attempts for one email, load Cloudflare Turnstile, a bot check, as a script and frame from challenges.cloudflare.com. Cloudflare sees your IP address and browser signals.",
  "If you turn on reminders, we store the reminder time, your time zone and a push address for each device. Your browser’s push service (Apple, Google, Mozilla or Microsoft, depending on the browser) delivers a reminder with no content. Turning reminders off or deleting your account removes this data. The server also notes the days it sent you a reminder and the time it was for, so it does not send one twice; each note is deleted within 4 days, or with your account.",
  "To limit repeated attempts, the server keeps your IP address and the email you type in memory for up to 16 minutes. They are not saved.",
  "To limit email-change links, the server counts them in memory for 24 hours, per account and per new address. For the new address it keeps only a one-way code made from it, never the address itself, and the count is not saved.",
  "Server logs are built to keep out your journal text and email address, and are deleted after 14 days.",
  "We do not share your data with anyone else, unless the law requires it.",
  "7. How long we keep it",
  "Your account is kept until you delete it.",
  "Accounts that are never verified are deleted once they are 7 days old and no verification link we sent them is still valid.",
  "Version history is kept in the database, deleted with your account, and not included in the JSON export.",
  "Backups are copied encrypted (restic) off the server to",
  ". A local copy stays on the server for about 8 days, or longer while the off-server copy fails. Off-server backups are kept as 14 daily and 8 weekly snapshots, so deleted data can remain in backups for about 8 weeks.",
  "may then keep the deleted backup files, still encrypted, for about 30 days more.",
  "8. Cookies and local storage",
  "An HttpOnly session cookie keeps you signed in. Page scripts cannot read it.",
  "Your browser also keeps your appearance choice, sidebar and prompt preferences, and unsent drafts on this device, in local storage. So you can write today’s entry without a connection, it also keeps the number that identifies your account until you sign out. Until you sign out it also keeps your journal key, which page scripts can use but cannot read out, and a copy of your journal for search. Your writing in that copy is encrypted, but its dates and times, word counts, goal dates and progress, and your settings, including your birth date, are not. Photos you add are kept there too, encrypted, until they are saved, you discard them or you sign out. Photos and audio you open can stay in the browser’s cache, still encrypted, for up to a year or until you clear it, also after you sign out.",
  "No analytics, ads or tracking.",
  "9. Security",
  "Passwords and sign-in tokens are stored only as hashes. Email links work once and expire.",
  "If you forget your password, only your recovery key can unlock your journal. Nobody else can, including the operator, so a password reset without it erases your journal.",
  "10. Your rights",
  "You can ask for access to your data, its correction or deletion, and its portability, and you have the right to object. You can also complain to a data protection authority. Send requests to the contact address below.",
  "11. Your choices",
  "Export a JSON backup or Markdown. Exports are unlocked in your browser and saved as plain text, so keep them safe, and they do not include version history.",
  "Delete the version history of a journal day.",
  "Restore a backup.",
  "Import past writing from Day One, Journey, Markdown or text files, or a",
  "backup. The files are read in your browser, and only the dated text is sent to",
  ", encrypted; photos, other media and the files themselves stay on your device.",
  "Change your name, email or password.",
  "Add, rename or remove passkeys.",
  "Turn off reminders.",
  "Delete your account with your current password, which deletes your data.",
  "12. Age",
  "Sign-up asks you to confirm: “",
  "”",
  "” This means:",
  "If an account was made by someone this rule does not allow, use the contact below and it will be removed.",
  "13. Changes to this policy",
  "When this policy changes, the date on this page changes. Significant changes are shown here.",
  "1. Agreement",
  "is a free personal journal run by",
  ", an individual. By using it you agree to these terms. If you do not agree, do not use the service. In these terms “the operator”, “we” and “us” mean",
  "How your data is handled is explained in the",
  "Privacy Policy",
  ", which forms part of these terms.",
  "2. Age",
  "To create an account you confirm: “",
  "3. Your account",
  "Give an accurate email address and keep your password safe. You are responsible for what happens on your account.",
  "Tell us at the contact address below if you believe someone else has used your account.",
  "4. Encryption and your recovery key",
  "Your journal is encrypted in your browser with a key that only your password or your recovery key can unlock. The operator cannot unlock it for you. Keep your recovery key somewhere safe: if you lose both your password and your recovery key, your journal cannot be recovered.",
  "5. Your content",
  "You own what you write. The operator only stores and processes it to run the service.",
  "You give the operator only the permission needed to store, back up and send your content back to you while you use the service. That permission ends when your content is deleted.",
  "6. Acceptable use",
  "Do not use the service for illegal content.",
  "Do not attack or overload the service.",
  "Do not try to access anyone else’s account.",
  "Do not create accounts by automated means or try to get around the bot check or other limits.",
  "7. Availability and changes",
  "The service may change or stop. Export your data regularly so you always have your own copy.",
  "The service is free of charge.",
  "8. Ending your account",
  "You can delete your account at any time. The operator may close accounts that break these terms.",
  "Deleting your account deletes your data as described in the Privacy Policy.",
  "9. No warranty",
  "The service is provided as is. As far as the law allows, the operator’s liability for any loss from using it is limited.",
  "As far as the law allows, the operator is not liable for indirect or consequential loss, or for lost content. Nothing in these terms limits liability that the law does not allow to be limited.",
  "10. App stores",
  "If you installed",
  "from an app store, Apple’s standard EULA also applies.",
  "11. Governing law",
  "These terms are governed by",
  ". If you use the service as a consumer, you also keep the protection that the mandatory law of your country of residence gives you.",
  "12. Changes to these terms",
  "When these terms change, the date on this page changes. Material changes are announced on this page and, where practical, by email.",
  "13. General",
  "If any part of these terms cannot be enforced, the rest still applies. These terms and the Privacy Policy are the whole agreement between you and the operator about the service.",
];

function jsxText(src: string) {
  const pieces: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) pieces.push(...node.text.split("\n").map((p) => p.trim()).filter((p) => p !== ""));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("copy.tsx", src, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX));
  return pieces;
}

test("public copy comes only from the Copy claims table", () => {
  const files = ["landing-page", "public-shell", "mockups", "local-date", "theme-toggle"].map((f) => readFileSync(new URL(`../features/landing/${f}.tsx`, import.meta.url), "utf8"));
  files.push(readFileSync(new URL("../features/account/auth-page.tsx", import.meta.url), "utf8"));
  for (const f of ["app/not-found.tsx", "features/not-found/not-found-view.tsx"]) files.push(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
  for (const f of ["features/legal/legal-page.tsx", "features/legal/privacy-text.tsx", "features/legal/terms-text.tsx"]) files.push(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
  const COPY = [...PAGE_COPY, ...LEGAL_COPY];
  const all = files.join("\n");
  for (const src of files) {
    assert.ok(!src.includes("&apos;") && !src.includes("&rsquo;"));
    for (const piece of jsxText(src)) {
      assert.ok(COPY.some((c) => c.includes(piece)), `unlisted text: ${piece}`);
      assert.ok(!piece.includes("'"), `straight apostrophe: ${piece}`);
    }
  }
  for (const c of COPY) assert.ok(all.includes(c), `missing: ${c}`);
});

test("auth forms have exactly one primary submit each", () => {
  const all = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  const forms = all.split(/^export (?:async )?function /m).slice(1).filter((f) => /^(?:SignIn|SignUp|ForgotPassword|VerifyEmail|ResetPassword)Form\b/.test(f));
  assert.equal(forms.length, 5);
  for (const form of forms) {
    const expected = form.startsWith("VerifyEmailForm") ? 2 : 1;
    const primaries = [...form.matchAll(/<button[^>]*className="primary"[^>]*>/g)].map((m) => m[0]);
    assert.equal(primaries.length, expected, form.slice(0, 30));
    for (const primary of primaries) assert.ok(primary.includes('type="submit"'), form.slice(0, 30));
    assert.equal((form.match(/className="primary"/g) ?? []).length, expected, form.slice(0, 30));
  }
});

test("landing previews carry no old global classes", () => {
  const src = mockups();
  assert.ok(!/\bs-[a-z]+/.test(src) && !src.includes("PROTOTYPE") && !src.includes("dx-pill") && !src.includes("StatusPill"));
  assert.ok(!src.includes('className="landing-') && !src.includes("landing-mock"));
  assert.ok(!/streak|behind/i.test(src));
});

test("each landing figure shows one Example marker and the hero and Home use different writing", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const m = await import("../features/landing/mockups");
  for (const Figure of [m.HeroLeaf, m.HomeMockup]) {
    const html = renderToStaticMarkup(createElement(Figure));
    assert.equal(html.split(">Example<").length - 1, 1, Figure.name);
    assert.equal(html.split("<figcaption").length - 1, 1, Figure.name);
  }
  const hero = renderToStaticMarkup(createElement(m.HeroLeaf));
  const home = renderToStaticMarkup(createElement(m.HomeMockup));
  const lines = (html: string) => [...html.matchAll(/class="writingLine[^"]*">([^<]+)</g)].map((x) => x[1]);
  assert.ok(lines(hero).length > 0 && lines(home).length > 0);
  for (const line of lines(hero)) assert.ok(!home.includes(line), line);
  const homeWords = lines(home).join(" ").split(/\s+/).length;
  assert.ok(home.includes(`${homeWords} words · Saved just now`));
  assert.ok(home.includes(`You wrote on 6 of the last 7 days, ${36 + 32 + 62 + 44 + 64 + homeWords} words in all.`));
});

test("the hero date is read on the client, and the server renders no date", async () => {
  const src = readFileSync(new URL("../features/landing/local-date.tsx", import.meta.url), "utf8");
  assert.ok(src.startsWith('"use client"') && src.includes("useClientValue") && src.includes("localDateString()"));
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { HeroDate, describeDay } = await import("../features/landing/local-date");
  const hero = renderToStaticMarkup(createElement(HeroDate));
  assert.ok(!/\d/.test(hero.replace(/<[^>]*>/g, "")), hero);
  assert.deepEqual(describeDay("2026-12-02"), { day: 2, weekday: "Wednesday", month: "December", year: 2026, week: 49 });
  assert.equal(describeDay("2027-01-01").week, 53);
  assert.equal(describeDay("2026-01-01").week, 1);
  assert.equal(describeDay("2024-12-30").week, 1);
});

test("not-found uses the public shell and the cookie hint", () => {
  const src = readFileSync(new URL("../app/not-found.tsx", import.meta.url), "utf8");
  const view = readFileSync(new URL("../features/not-found/not-found-view.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("use client") && !src.includes("redirect("));
  for (const s of ["hasSessionCookie(await cookies())", "<title>Page not found – Nowment</title>", "<LazyNotFound signedIn={signedIn} />"]) assert.ok(src.includes(s), s);
  for (const s of ["import { PublicShell }", 'href="/dashboard"', 'href="/"']) assert.ok(view.includes(s), s);
});

test("the root not-found boundary loads its stylesheets only when it renders", () => {
  const src = readFileSync(new URL("../app/not-found.tsx", import.meta.url), "utf8");
  const lazy = readFileSync(new URL("../features/not-found/lazy-not-found.tsx", import.meta.url), "utf8");
  const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(imports, ["next/headers", "../features/not-found/lazy-not-found", "../lib/session-cookie"]);
  assert.ok(lazy.includes('"use client"') && lazy.includes('dynamic(() => import("./not-found-view")'));
});

test("sign-up success replaces the form", () => {
  const src = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  for (const s of ['setPassword("")', "setSentTo(", 'role="status" className={styles.lede}>We sent a verification link to', "It lasts 24 hours.", "Open it and enter your password to finish."]) assert.ok(src.includes(s), s);
  assert.ok(!src.includes("Open it, then sign in."));
});

test("verify-email asks for the sign-up password before verifying", () => {
  const all = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  const start = all.indexOf("export function VerifyEmailForm");
  const src = all.slice(start, all.indexOf("export function", start + 1));
  for (const s of ["Enter the password you chose when you signed up.", 'autoComplete="current-password"', "Verify and sign in", 'purpose: "verify" }', 'fullPageLoad("/dashboard")', 'Enter the email and password you signed up with.']) assert.ok(src.includes(s), s);
});

test("verify-email offers resend only for invalid links", () => {
  const all = readFileSync(new URL("../features/account/auth-forms.tsx", import.meta.url), "utf8");
  const start = all.indexOf("export function VerifyEmailForm");
  const src = all.slice(start, all.indexOf("export function", start + 1));
  for (const s of ["/api/auth/resend-verification", '"invalid_token"', 'setMessage("This verification link is invalid."); setCanResend(true);', "If that address is waiting for verification, a new link is on its way. It lasts 24 hours."]) assert.ok(src.includes(s), s);
});

test("landing asks for an invitation, signs in and creates an account in the hero and the closing section", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LandingPage } = await import("../features/landing/landing-page");
  const html = renderToStaticMarkup(createElement(LandingPage));
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  const links = [...main.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(([, href, text]) => [href, text.replace(/<[^>]*>/g, "")]);
  const count = (href: string, text: string) => links.filter(([h, t]) => h === href && t === text).length;
  assert.equal(count("/help#invitation", "Ask for an invitation"), 2);
  assert.equal(count("/sign-in", "Sign in"), 2);
  assert.equal(count("/sign-up", "Invited already? Create your account"), 2);
  assert.equal(count("/privacy", "Read the Privacy Policy"), 1);
  assert.equal(main.split('class="button-link primary"').length - 1, 2);
  assert.ok(main.includes('class="plain inviteLink"'));
  const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  for (const href of ['href="/sign-in"', 'href="/sign-up"']) assert.ok(header.includes(href), href);
  const ids = [...main.matchAll(/<section [^>]*aria-labelledby="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ["landing-title", "landing-home", "landing-features", "landing-privacy", "landing-close"]);
  const src = readFileSync(new URL("../features/landing/landing-page.tsx", import.meta.url), "utf8");
  assert.ok(src.includes('<InstallButton className="secondary" />'));
});

test("the landing reads no owner settings and keeps its feature copy short", () => {
  const src = readFileSync(new URL("../features/landing/landing-page.tsx", import.meta.url), "utf8");
  for (const bad of ["legal", "process.env", "NOWMENT_"]) assert.ok(!src.includes(bad), bad);
  for (const [, body] of src.matchAll(/body: "([^"]+)"/g)) assert.ok(body.length <= 170, body);
});

test("landing styles stay in CSS modules with 44px links and both themes from tokens", () => {
  for (const f of ["landing-page.module.css", "mockups.module.css"]) {
    const css = readFileSync(new URL(`../features/landing/${f}`, import.meta.url), "utf8");
    assert.ok(!/#[0-9a-f]{3,8}\b|rgb\(/i.test(css), `${f} reads colours only from tokens`);
  }
  const globals = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(globals, /^\.plain \{[^}]*min-height: 44px/m);
  assert.match(globals, /^\.button-link \{[^}]*min-height: 44px/m);
  const css = readFileSync(new URL("../features/landing/landing-page.module.css", import.meta.url), "utf8");
  assert.match(css, /\.lede \{[^}]*text-wrap: pretty/);
});

test("root route branches on the session cookie hint", () => {
  const src = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes('"use client"') && !src.includes("redirect("));
  assert.match(src, /import \{[^}]*\bcookies\b[^}]*\} from "next\/headers"/);
  for (const s of ["hasSessionCookie(await cookies())", 'fallback="/dashboard"', "fallback={null}", "opening-status"]) {
    assert.ok(src.includes(s), s);
  }
  const auth = readFileSync(new URL("../../api/internal/auth/auth.go", import.meta.url), "utf8");
  assert.equal(auth.match(/const sessionCookie = "([^"]+)"/)?.[1], "nowment_session");
});

test("legacy hash redirect uses only its fallback", () => {
  const src = readFileSync(new URL("../features/landing/legacy-hash-redirect.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("mapLegacyHash(location.hash) ?? fallback"));
  assert.ok(!src.includes('"/dashboard"'));
  assert.match(src, /if \(to\) router\.replace\(to\)/);
  assert.equal(src.split("router.replace").length - 1, 1);
});

test("the reference pages describe the public pages", () => {
  const doc = readdirSync(new URL("../../../docs/reference/", import.meta.url)).map((name) => readFileSync(new URL(`../../../docs/reference/${name}`, import.meta.url), "utf8")).join("\n");
  assert.ok(!doc.includes("there is no separate public landing page"));
  for (const s of ["features/landing", "nowment:theme", "SMTP_", "password reset"]) assert.ok(doc.includes(s), s);
});

test("AC-29 landing states the basics", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LandingPage } = await import("../features/landing/landing-page");
  const html = renderToStaticMarkup(createElement(LandingPage));
  for (const s of ["A private daily journal.", "Free to use.", "For ages 13 and up.", "Run by an individual, not a company.", "end-to-end", 'href="/privacy"']) assert.ok(html.toLowerCase().includes(s.toLowerCase()), s);
});

