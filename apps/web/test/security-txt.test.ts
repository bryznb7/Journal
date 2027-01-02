import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { securityTxt } from "../lib/security-txt";

const NOW = new Date("2026-12-23T15:04:05Z");
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("security.txt names the contact and expires 30 days after today", () => {
  assert.equal(securityTxt({ NOWMENT_CONTACT_EMAIL: " owner@example.com ", NOWMENT_ORIGIN: "https://n.example" }, NOW),
    "Contact: mailto:owner@example.com\nExpires: 2027-01-22T00:00:00.000Z\nPreferred-Languages: en\nCanonical: https://n.example/.well-known/security.txt\n");
});

test("no contact, or a contact that would add a field, gives no file", () => {
  for (const c of [undefined, "", "not an address", "a@example.com\r\nPolicy: https://evil.test"]) assert.equal(securityTxt({ NOWMENT_CONTACT_EMAIL: c }, NOW), null, String(c));
});

test("Canonical appears only for an https origin", () => {
  for (const o of [undefined, "", "not a url", "http://127.0.0.1:4318", "https://n.example/app"]) assert.doesNotMatch(securityTxt({ NOWMENT_CONTACT_EMAIL: "a@example.com", NOWMENT_ORIGIN: o }, NOW)!, /Canonical/, String(o));
});

test("the route reads the settings per request", () => {
  const src = read("app/.well-known/security.txt/route.ts");
  assert.ok(src.includes("await connection()"));
  assert.ok(src.includes("securityTxt(process.env, new Date())"));
});
