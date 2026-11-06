import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("CODEBASE.md documents each feature's key terms", () => {
  const doc = readFileSync(new URL("../../../docs/CODEBASE.md", import.meta.url), "utf8");
  for (const s of ["prompt-shuffle", "/api/thoughts?from=", "/api/memories/on-this-day", "Markdown", "/week", "/api/review/year", "word-prefix", "tag=", "service worker", "offline.html", "Can't reach Daybook. Kept on this device, will retry", "/api/reminder", "VAPID", "push_subscriptions", "app/not-found.tsx", "/privacy", "/terms", "DAYBOOK_CONTACT_EMAIL"]) assert.ok(doc.includes(s), s);
  assert.ok(!doc.includes("There is no service worker"));
});
