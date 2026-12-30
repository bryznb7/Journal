import { randomBytes, webcrypto } from "node:crypto";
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
const password = `e2e-${randomBytes(12).toString("hex")}`;
const headers = { "Content-Type": "application/json", Origin: origin };
const { subtle } = webcrypto;
const text = new TextEncoder();
const b64 = (bytes) => Buffer.from(bytes).toString("base64url");
const hkdf = { name: "HKDF", hash: "SHA-256", salt: new Uint8Array() };
const aes = { name: "AES-GCM", length: 256 };
async function sealBytes(key, aad, plain) {
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(aad) }, key, plain));
  return `e1.${b64(Buffer.concat([iv, sealed]))}`;
}
const salt = new Uint8Array(await subtle.digest("SHA-256", text.encode(`dearo-kdf-v1:${email.trim().toLowerCase()}`)));
const base = await subtle.importKey("raw", text.encode(password), "PBKDF2", false, ["deriveBits"]);
const master = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 }, base, 256);
const derived = await subtle.importKey("raw", master, "HKDF", false, ["deriveKey", "deriveBits"]);
const authSecret = b64(new Uint8Array(await subtle.deriveBits({ ...hkdf, info: text.encode("dearo-auth-v1") }, derived, 256)));
const wrapKey = await subtle.deriveKey({ ...hkdf, info: text.encode("dearo-wrap-v1") }, derived, aes, false, ["encrypt"]);
const recovery = randomBytes(20);
const recoveryBase = await subtle.importKey("raw", recovery, "HKDF", false, ["deriveKey"]);
const recoveryKey = await subtle.deriveKey({ ...hkdf, info: text.encode("dearo-recovery-v1") }, recoveryBase, aes, false, ["encrypt"]);
const journalRaw = randomBytes(32);
const journalKey = await subtle.importKey("raw", journalRaw, aes, false, ["encrypt"]);

const register = await fetch(`${origin}/api/auth/register`, { method: "POST", headers, body: JSON.stringify({ name: "E2E Tester", email, password: authSecret, ageConfirmed: true }) });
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

const verify = await fetch(`${origin}/api/auth/verify`, { method: "POST", headers, body: JSON.stringify({ token, password: authSecret }) });
if (verify.status !== 200) throw new Error(`verify answered ${verify.status}`);
const cookie = verify.headers.getSetCookie().map((line) => /^nowment_session=([^;]+)/.exec(line)?.[1]).find(Boolean);
if (!cookie) throw new Error("verify set no session cookie");
const { id } = await verify.json();

const types = await Promise.all(["Gratitude", "Idea", "Question"].map((name) => sealBytes(journalKey, `dearo/e1/${id}/type`, text.encode(name))));
const setup = await fetch(`${origin}/api/encryption/setup`, {
  method: "POST",
  headers: { ...headers, Cookie: `nowment_session=${cookie}`, "X-Nowment-Contract": "1" },
  body: JSON.stringify({ currentPassword: authSecret, password: await sealBytes(wrapKey, "dearo/e1/journal-key", journalRaw), recovery: await sealBytes(recoveryKey, "dearo/e1/journal-key", journalRaw), types }),
});
if (setup.status !== 204) throw new Error(`encryption setup answered ${setup.status}`);

const state = {
  cookies: [{ name: "nowment_session", value: cookie, domain: hostname, path: "/", expires: Math.floor(Date.now() / 1000) + 29 * 24 * 3600, httpOnly: true, secure: false, sameSite: "Lax" }],
  origins: [],
};
mkdirSync(dirname(opts.out), { recursive: true });
writeFileSync(opts.out, JSON.stringify(state));
if (opts["env-out"]) appendFileSync(opts["env-out"], `NOWMENT_E2E_EMAIL=${email}\nNOWMENT_E2E_PASSWORD=${password}\nNOWMENT_E2E_USER_ID=${id}\nNOWMENT_E2E_JOURNAL_KEY=${b64(journalRaw)}\n`);
console.log(`signed in a throwaway account; storage state in ${opts.out}`);
