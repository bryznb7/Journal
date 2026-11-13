import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("CODEBASE.md documents each feature's key terms", () => {
  const doc = readFileSync(new URL("../../../docs/CODEBASE.md", import.meta.url), "utf8");
  for (const s of ["prompt-shuffle", "/api/thoughts?from=", "/api/memories/on-this-day", "Markdown", "/week", "/api/review/year", "word-prefix", "tag=", "service worker", "offline.html", "Can't reach Daybook. Kept on this device, will retry", "/api/reminder", "VAPID", "push_subscriptions", "app/not-found.tsx", "/privacy", "/terms", "DAYBOOK_CONTACT_EMAIL", "DAYBOOK_SIGNUP_ALLOWLIST", "signup_closed", "signup-closed:", "compose.prod.yaml", "DAYBOOK_SITE_ADDRESS", "backup-postgres.sh", "db-counts.sql", "journal_versions", "/api/journal/versions/", "lib/dashboard-stats.ts", "goalStatus", "#f7f5f0", "daybook-static-v3", "--control-border", "features/dashboard/home-view.tsx", "layout D", "Review your week", "Week in review", "legacy `accentColor` field"]) assert.ok(doc.includes(s), s);
  assert.ok(!doc.includes("last-write-wins"));
  assert.ok(!doc.includes("There is no service worker"));
  assert.ok(!doc.includes("local multi-user"));
  for (const s of ["four section colours", "dashboard week strip", "DAYBOOK_DEV_API"]) assert.ok(!doc.includes(s), s);
});

test("README holds the production runbook", () => {
  const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  for (const s of ["## Production server", "compose.prod.yaml", "DAYBOOK_SIGNUP_ALLOWLIST", "backup-postgres.sh --check", "db-counts.sql", "docker volume rm daybook-self_daybook-postgres", "signup_closed", "AC-13", "AC-24"]) assert.ok(readme.includes(s), s);
  const report = readFileSync(new URL("../../../docs/superpowers/reports/2026-09-24-saas-migration-phase-6-readiness.md", import.meta.url), "utf8");
  assert.equal(report.split(/\r?\n/)[0], "Superseded by docs/superpowers/specs/2026-11-06-private-production-launch-design.md");
});
