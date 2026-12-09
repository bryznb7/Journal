import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const docsDir = new URL("../../../docs/", import.meta.url);
const codebaseDocs = ["CODEBASE.md", ...readdirSync(new URL("codebase/", docsDir)).map((name) => `codebase/${name}`)];
const readDoc = (name: string) => readFileSync(new URL(name, docsDir), "utf8");

test("CODEBASE.md documents each feature's key terms", () => {
  const doc = codebaseDocs.map(readDoc).join("\n");
  for (const s of ["prompt-shuffle", "/api/thoughts?from=", "/api/memories/on-this-day", "Markdown", "/week", "/api/review/year", "word-prefix", "tag=", "service worker", "offline.html", "Can't reach Dearo. Kept on this device, will retry", "/api/reminder", "VAPID", "push_subscriptions", "app/not-found.tsx", "/privacy", "/terms", "DAYBOOK_CONTACT_EMAIL", "DAYBOOK_SIGNUP_ALLOWLIST", "signup_closed", "signup-closed:", "bot_check_failed", "bot_check_unavailable", "botCheckToken", "TURNSTILE_SECRET_KEY", "TURNSTILE_SITE_KEY", "SMTP_FROM_NAME", "Message-ID", "mail_unavailable", "DAYBOOK_EMAIL_DAILY_LIMIT", "mailNearLimit", "compose.prod.yaml", "DAYBOOK_SITE_ADDRESS", "backup-postgres.sh", "db-counts.sql", "journal_versions", "/api/journal/versions/", "lib/dashboard-stats.ts", "#f3f4f6", "daybook-static-v11", "features/dashboard/home-view.tsx", "Review your week", "features/journal/day-editor.tsx", "legacy `accentColor` field", "Dearo", "/help", "AGE_RULE", "DAYBOOK_LEGAL_STATUS", "DAYBOOK_LEGAL_OPERATOR", "DAYBOOK_LEGAL_REGION", "DAYBOOK_LEGAL_HOST", "DAYBOOK_LEGAL_BACKUP_PROVIDER", "DAYBOOK_LEGAL_EMAIL_PROVIDER", "DAYBOOK_LEGAL_GOVERNING_LAW", "DAYBOOK_LEGAL_EFFECTIVE_DATE", "DAYBOOK_LEGAL_STATUS=final", "dearo-journal-", "Content-Security-Policy", "ops-alert.sh", "DAYBOOK_ALERT_PING_URL", "usage-counts.sql", "--usage", "load-test.mjs", "compose.load.yaml", "log_error_verbosity=terse", "http.handlers.reverse_proxy", '{"ok":false}', "proxy.ts", "?markdown=1", "storage_full", "lock_timeout", "storage-bytes.sql", "X-Daybook-Contract", "client_outdated", "MinWebContract", "UpdateBanner", "offline-theme.js", "ports: !reset []", "pageCsp", "bot_check_required", "emailChangeMax", "maxConcurrentRestores", "/print?from=", "Print or save as PDF", "PRINT_BATCH"]) assert.ok(doc.includes(s), s);
  assert.ok(!doc.includes("last-write-wins"));
  assert.ok(!doc.includes("There is no service worker"));
  assert.ok(!doc.includes("local multi-user"));
  for (const s of ["four section colours", "dashboard week strip", "DAYBOOK_DEV_API", "daybook-static-v3", "daybook-static-v4", "daybook-static-v5", "daybook-static-v6", "daybook-static-v7", "daybook-static-v8", "daybook-static-v9", "daybook-static-v10", "#e9eef2", "is the only cross-tenant statement", "Can't reach Daybook"]) assert.ok(!doc.includes(s), s);
});

test("the docs state the storage cap the API enforces", () => {
  const { maxUserStorageMiB } = JSON.parse(readFileSync(new URL("../../api/internal/postgres/testdata/storage-cap.json", import.meta.url), "utf8"));
  const adrs = readdirSync(new URL("adr/", docsDir)).map((name) => `adr/${name}`);
  for (const name of ["codebase/api.md", "adr/0020-storage-cap.md"]) assert.ok(readDoc(name).includes(`capped at ${maxUserStorageMiB} MiB`), name);
  for (const name of [...codebaseDocs, ...adrs]) {
    for (const [, mib] of readDoc(name).matchAll(/capped at (\d+) MiB/g)) assert.equal(Number(mib), maxUserStorageMiB, name);
  }
});

function sentences(line: string): number {
  let count = 1, tick = false, quote = false, depth = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "`") tick = !tick;
    else if (tick) continue;
    else if (c === '"') quote = !quote;
    else if (quote) continue;
    else if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && ".?!".includes(c) && line[i + 1] === " ") count++;
  }
  return count;
}

test("the codebase docs keep one sentence per line", () => {
  for (const name of codebaseDocs) {
    readDoc(name).split(/\r?\n/).forEach((line, i) => assert.equal(/^[#|]/.test(line) ? 1 : sentences(line), 1, `docs/${name}:${i + 1} holds more than one sentence; put each on its own line`));
  }
});

test("README holds the production runbook", () => {
  const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  for (const s of ["## Production server", "compose.prod.yaml", "DAYBOOK_SIGNUP_ALLOWLIST", "backup-postgres.sh --check", "db-counts.sql", "docker volume rm daybook-self_daybook-postgres", "signup_closed", "TURNSTILE_SITE_KEY", "SMTP_FROM_NAME", "DAYBOOK_EMAIL_DAILY_LIMIT", "AC-13", "AC-24", "DAYBOOK_LEGAL_STATUS", "DAYBOOK_LEGAL_EFFECTIVE_DATE"]) assert.ok(readme.includes(s), s);
  const report = readFileSync(new URL("../../../docs/superpowers/reports/2026-09-24-saas-migration-phase-6-readiness.md", import.meta.url), "utf8");
  assert.equal(report.split(/\r?\n/)[0], "Superseded by docs/superpowers/specs/2026-11-06-private-production-launch-design.md");
});

test("README holds the home-server runbook", () => {
  const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  const start = readme.indexOf("## Home server (Tailscale)");
  assert.ok(start > readme.indexOf("## Production server"), "after Production server");
  const end = readme.indexOf("\n## ", start + 1);
  const home = readme.slice(start, end < 0 ? undefined : end);
  const alias = "alias dc='docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml'";
  const fixes = ["RuntimeDirectoryPreserve=yes", "--snat-subnet-routes=false", "--ctorigdst", "git checkout <current> -- deploy/compose.home.yaml", "never start the stack's services"];
  fixes.push("ts-input", "connection.autoconnect yes", "STOP_CHARGE_THRESH_BAT0=80", "clevis luks bind -d", "tpm2-device=auto", "ExecStartPre=-/usr/bin/timeout 60");
  fixes.push("### Home continuous deploy", "scripts/deploy-home.sh --poll", "daybook-deploy.timer", "DAYBOOK_DEPLOY_PING_URL", "--allow-migrations <sha>", "sudo systemctl stop daybook-deploy.timer");
  for (let n = 1; n <= 3; n++) assert.ok(home.includes(`D-${n}:`), `D-${n}`);
  assert.match(readFileSync(new URL("../../../deploy/.env.example", import.meta.url), "utf8"), /^DAYBOOK_TAILSCALE_IP=\r?$/m, ".env.example lists DAYBOOK_TAILSCALE_IP");
  for (const s of [alias, "DAYBOOK_TAILSCALE_IP", "net.ipv4.ip_nonlocal_bind=1", "HandleLidSwitch=ignore", "compose.home.yaml", ...fixes]) assert.ok(home.includes(s), s);
  assert.ok(!home.includes("never start containers"), "backup --check does start a throwaway container");
  for (let n = 1; n <= 8; n++) assert.ok(home.includes(`H-${n}:`), `H-${n}`);
  for (const h of ["### Deploy", "### Rollback", "### Operations", "### Breach plan"]) assert.ok(!new RegExp(`^${h}\\r?$`, "m").test(home), h);
});

test("bot check and email settings reach the right services", () => {
  const root = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
  const compose = root("deploy/compose.yaml");
  const block = (name: string) => {
    const start = compose.search(new RegExp(`^  ${name}:`, "m"));
    return compose.slice(start).split(/\r?\n\r?\n/)[0];
  };
  const api = block("api");
  const web = block("web");
  for (const s of ["TURNSTILE_SITE_KEY: ${TURNSTILE_SITE_KEY:-}", "TURNSTILE_SECRET_KEY: ${TURNSTILE_SECRET_KEY:-}"]) assert.ok(api.includes(s), s);
  assert.ok(web.includes("TURNSTILE_SITE_KEY: ${TURNSTILE_SITE_KEY:-}"));
  assert.ok(!web.includes("TURNSTILE_SECRET_KEY"));
  for (const s of ["SMTP_FROM_NAME: ${SMTP_FROM_NAME:-}", "DAYBOOK_EMAIL_DAILY_LIMIT: ${DAYBOOK_EMAIL_DAILY_LIMIT:-}"]) assert.ok(api.includes(s), s);
  const example = root("deploy/.env.example");
  for (const s of ["TURNSTILE_SITE_KEY=", "TURNSTILE_SECRET_KEY=", "SMTP_FROM_NAME=", "DAYBOOK_EMAIL_DAILY_LIMIT="]) assert.ok(example.includes(s), s);
});

test("README runbook covers release, rollback and patching", () => {
  const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  const section = (heading: string) => {
    const start = readme.indexOf(`### ${heading}`);
    assert.ok(start >= 0, heading);
    const next = readme.indexOf("\n### ", start + 1);
    return readme.slice(start, next < 0 ? undefined : next);
  };
  const has = (heading: string, terms: string[]) => {
    const text = section(heading);
    for (const s of terms) assert.ok(text.includes(s), `${heading}: ${s}`);
  };
  has("Deploy", ["two releases and 30 days", "dc build --pull", "ops-check.mjs", "--force-recreate proxy", "X-Daybook-Contract", "Reload", "--no-deps --force-recreate proxy", "roll back the release"]);
  assert.ok(!section("Deploy").includes("roll back the Caddyfile"));
  has("Rollback", ["--no-build", "keep the new checkout"]);
  const storageCommand = "dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql";
  has("Operations", ["govulncheck", "npm audit", "golang:", "Dependabot", "ops-alert.sh", "usage-counts.sql", "daybook-1d-load", "compose.load.yaml", storageCommand, "42 MiB"]);
  const proxy = "dc up -d --no-deps --force-recreate proxy";
  for (const bullet of ["- **No migration in the release:**", "- **Additive migrations in the release:**"]) {
    const line = section("Rollback").split("\n").find((l) => l.startsWith(bullet)) ?? "";
    assert.ok(line.includes(proxy), bullet);
    assert.ok(line.indexOf(proxy) < line.indexOf("dc up -d --no-build"), bullet);
  }
  const script = readFileSync(new URL("../../../scripts/storage-bytes.sql", import.meta.url), "utf8");
  for (const text of [readme, script]) assert.ok(!text.includes("-f scripts/storage-bytes.sql"));
  assert.ok(section("Breach plan").includes("72 hours"));
  for (const s of ["never touches the database", "### Release checklist", "### Monthly patching", "DAYBOOK_EMAIL_DAILY_LIMIT=0"]) assert.ok(!readme.includes(s), s);
});
