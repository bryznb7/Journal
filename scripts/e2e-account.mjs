// Signs up a throwaway account on a disposable stack the way a person does (register, the Mailpit link, verify with the
// password) and writes the signed-in Playwright storage state the e2e suite reads.
// Usage: node scripts/e2e-account.mjs --origin http://127.0.0.1:4318 --mailpit http://127.0.0.1:8025 --out apps/web/.auth/e2e.json [--env-out <file>]
// --env-out appends DAYBOOK_E2E_EMAIL and DAYBOOK_E2E_PASSWORD (the sign-out test signs in on its own) in KEY=VALUE form,
// which is what $GITHUB_ENV expects. Refuses any origin that is not loopback, so it can never touch a real stack.
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const USAGE = "usage: node scripts/e2e-account.mjs --origin <loopback url> --mailpit <url> --out <file> [--env-out <file>]";
const opts = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i]?.replace(/^--/, "");
  if (!["origin", "mailpit", "out", "env-out"].includes(key) || argv[i + 1] === undefined) { console.error(USAGE); process.exit(2); }
  opts[key] = argv[i + 1];
}
if (!opts.origin || !opts.mailpit || !opts.out) { console.error(USAGE); process.exit(2); }
const origin = new URL(opts.origin).origin;
const { hostname, protocol } = new URL(origin);
if (protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(hostname)) {
  console.error("--origin must be a loopback http origin");
  process.exit(2);
}

const email = `e2e-${Date.now()}-${randomBytes(3).toString("hex")}@example.test`;
// No spaces: scripts/e2e-ci.sh sources the --env-out file.
const password = `e2e-${randomBytes(12).toString("hex")}`;
const headers = { "Content-Type": "application/json", Origin: origin };

const register = await fetch(`${origin}/api/auth/register`, { method: "POST", headers, body: JSON.stringify({ name: "E2E Tester", email, password, ageConfirmed: true }) });
if (register.status !== 202) throw new Error(`register answered ${register.status}`);

let token = null;
for (let attempt = 0; attempt < 40 && !token; attempt++) {
  const search = await (await fetch(`${opts.mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
  const id = search.messages?.[0]?.ID;
  if (id) {
    const { Text } = await (await fetch(`${opts.mailpit}/api/v1/message/${encodeURIComponent(id)}`)).json();
    token = decodeURIComponent(/#token=([^\s&]+)/.exec(Text)?.[1] ?? "");
  }
  if (!token) await new Promise((resolve) => setTimeout(resolve, 250));
}
if (!token) throw new Error("no verification email arrived in Mailpit");

const verify = await fetch(`${origin}/api/auth/verify`, { method: "POST", headers, body: JSON.stringify({ token, password }) });
if (verify.status !== 200) throw new Error(`verify answered ${verify.status}`);
const cookie = verify.headers.getSetCookie().map((line) => /^daybook_session=([^;]+)/.exec(line)?.[1]).find(Boolean);
if (!cookie) throw new Error("verify set no session cookie");

const state = {
  cookies: [{ name: "daybook_session", value: cookie, domain: hostname, path: "/", expires: Math.floor(Date.now() / 1000) + 29 * 24 * 3600, httpOnly: true, secure: false, sameSite: "Lax" }],
  origins: [],
};
mkdirSync(dirname(opts.out), { recursive: true });
writeFileSync(opts.out, JSON.stringify(state));
if (opts["env-out"]) appendFileSync(opts["env-out"], `DAYBOOK_E2E_EMAIL=${email}\nDAYBOOK_E2E_PASSWORD=${password}\n`);
console.log(`signed in a throwaway account; storage state in ${opts.out}`);
