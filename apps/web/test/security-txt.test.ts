import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { securityTxt } from "../lib/security-txt";

const NOW = new Date("2026-12-23T15:04:05Z");
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("security.txt names the contact and expires 30 days after today", () => {
  assert.equal(securityTxt({ DAYBOOK_CONTACT_EMAIL: " owner@example.com ", DAYBOOK_ORIGIN: "https://n.example" }, NOW),
    "Contact: mailto:owner@example.com\nExpires: 2027-01-22T00:00:00.000Z\nPreferred-Languages: en\nCanonical: https://n.example/.well-known/security.txt\n");
});

test("no contact, or a contact that would add a field, gives no file", () => {
  for (const c of [undefined, "", "not an address", "a@example.com\r\nPolicy: https://evil.test"]) assert.equal(securityTxt({ DAYBOOK_CONTACT_EMAIL: c }, NOW), null, String(c));
});

test("Canonical appears only for an https origin", () => {
  for (const o of [undefined, "", "not a url", "http://127.0.0.1:4318", "https://n.example/app"]) assert.doesNotMatch(securityTxt({ DAYBOOK_CONTACT_EMAIL: "a@example.com", DAYBOOK_ORIGIN: o }, NOW)!, /Canonical/, String(o));
});

test("Expires is less than a year ahead", () => {
  const at = Date.parse(securityTxt({ DAYBOOK_CONTACT_EMAIL: "a@example.com" }, NOW)!.match(/^Expires: (.+)$/m)![1]);
  assert.ok(at > NOW.getTime() && at - NOW.getTime() < 365 * 864e5);
});

test("the route reads the settings per request", () => {
  const src = read("app/.well-known/security.txt/route.ts");
  assert.ok(src.includes("await connection()"));
  assert.ok(src.includes("securityTxt(process.env, new Date())"));
});

test("both settings reach the web service", () => {
  const compose = read("../../deploy/compose.yaml");
  const web = compose.slice(compose.indexOf("\n  web:"), compose.indexOf("\n  proxy:"));
  for (const name of ["DAYBOOK_CONTACT_EMAIL", "DAYBOOK_ORIGIN"]) assert.ok(web.includes(`${name}: \${${name}:-}`), `${name} reaches the web service`);
});
