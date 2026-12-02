import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deviceName, lastActiveText, onlyCurrent, signedInText, withoutSession, type DeviceSession } from "../lib/sessions";

const now = new Date("2026-11-25T12:00:00Z");
const at = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const session = (overrides: Partial<DeviceSession>): DeviceSession => ({ id: "1", label: "Chrome on Windows", createdAt: at(3 * DAY), lastSeenAt: at(0), current: false, ...overrides });

test("an empty label reads as an unknown device", () => {
  assert.equal(deviceName({ label: "" }), "Unknown device");
  assert.equal(deviceName({ label: "  " }), "Unknown device");
  assert.equal(deviceName({ label: "Firefox on Android" }), "Firefox on Android");
});

test("last active text follows the hourly granularity of lastSeenAt", () => {
  assert.equal(lastActiveText(session({ current: true, lastSeenAt: at(5 * DAY) }), now), "This device");
  assert.equal(lastActiveText(session({ lastSeenAt: at(59 * 60 * 1000) }), now), "Active in the last hour");
  assert.equal(lastActiveText(session({ lastSeenAt: at(HOUR) }), now), "Active 1 hour ago");
  assert.equal(lastActiveText(session({ lastSeenAt: at(23 * HOUR) }), now), "Active 23 hours ago");
  assert.equal(lastActiveText(session({ lastSeenAt: at(DAY + HOUR) }), now), "Active yesterday");
  assert.equal(lastActiveText(session({ lastSeenAt: at(3 * DAY) }), now), "Active 3 days ago");
  assert.equal(lastActiveText(session({ lastSeenAt: "2026-11-10T12:00:00Z" }), now), "Active 10 November");
  assert.equal(lastActiveText(session({ lastSeenAt: "2025-12-30T12:00:00Z" }), now), "Active 30 December 2025");
});

test("signed-in text names the day the session started", () => {
  assert.equal(signedInText({ createdAt: "2026-11-02T12:00:00Z" }, now), "Signed in 2 November");
  assert.equal(signedInText({ createdAt: "2025-11-02T12:00:00Z" }, now), "Signed in 2 November 2025");
});

test("revoking removes one row, and revoking the others keeps only this device", () => {
  const list = [session({ id: "1", current: true }), session({ id: "2" }), session({ id: "3" })];
  assert.deepEqual(withoutSession(list, "2").map((s) => s.id), ["1", "3"]);
  assert.deepEqual(onlyCurrent(list).map((s) => s.id), ["1"]);
});

test("the Account page shows the signed-in devices card through the shell's API client", () => {
  const page = readFileSync(new URL("../features/account/account-page.tsx", import.meta.url), "utf8");
  const card = readFileSync(new URL("../features/account/sessions-card.tsx", import.meta.url), "utf8");
  const frame = readFileSync(new URL("../features/settings/settings-frame.tsx", import.meta.url), "utf8");
  assert.match(page, /open === "devices" && <SessionsCard \/>/);
  assert.match(frame, /api<DeviceSessions>\("\/api\/account\/sessions"/);
  assert.match(card, /useSettingsSummary\(\)/);
  assert.match(card, /"\/api\/account\/sessions\/revoke-others", \{ method: "POST" \}/);
  assert.match(card, /`\/api\/account\/sessions\/\$\{encodeURIComponent\(session\.id\)\}`, \{ method: "DELETE" \}/);
  assert.match(card, /session\.current \? signOut\(\)/);
  assert.match(card, /<ConfirmDialog[\s\S]*?title="Sign out of all other devices\?"/);
  assert.match(card, /className="secondary"[^\n]*>Sign out of all other devices</);
  assert.match(card, /<span className=\{styles\.badge\}>This device<\/span>/);
});
