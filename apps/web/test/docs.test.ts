import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const docsDir = new URL("../../../docs/", import.meta.url);
const codebaseDocs = ["CODEBASE.md", ...readdirSync(new URL("codebase/", docsDir)).map((name) => `codebase/${name}`)];
const readDoc = (name: string) => readFileSync(new URL(name, docsDir), "utf8").replace(/\r\n/g, "\n");
const PAGE_DIRS = ["how-to", "reference", "explanation"];
const pagesIn = (dir: string) => readdirSync(new URL(`${dir}/`, docsDir)).filter((name) => name.endsWith(".md")).map((name) => `${dir}/${name}`);
const runbookPages = () => [...pagesIn("how-to"), ...pagesIn("reference")];
const RUNBOOK = ["how-to/back-up-the-local-database", "how-to/launch-the-production-server", "how-to/migrate-the-pc-data-to-the-server", "how-to/deploy-a-release", "how-to/roll-back-a-release", "how-to/restore-production", "how-to/run-the-restore-drill", "how-to/operate-the-server", "how-to/respond-to-a-breach", "how-to/rotate-secrets", "how-to/invite-someone", "how-to/publish-on-google-play", "reference/personal-data", "reference/backups", "reference/production-settings-edge-cases"].map((page) => `${page}.md`);
const factPages = () => [...codebaseDocs, ...pagesIn("reference"), ...pagesIn("explanation")];
const readRoot = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the codebase docs and the reference and explanation pages document each feature's key terms", () => {
  const doc = factPages().map(readDoc).join("\n");
  for (const s of ["prompt-shuffle", "/api/thoughts?from=", "/api/memories/on-this-day", "Markdown", "/week", "/api/review/year", "word-prefix", "tag=", "service worker", "offline.html", "Can't reach Nowment. Kept on this device, will retry", "/api/reminder", "VAPID", "push_subscriptions", "app/not-found.tsx", "/privacy", "/terms", "DAYBOOK_CONTACT_EMAIL", "DAYBOOK_SIGNUP_ALLOWLIST", "signup_closed", "signup-closed:", "bot_check_failed", "bot_check_unavailable", "botCheckToken", "TURNSTILE_SECRET_KEY", "TURNSTILE_SITE_KEY", "SMTP_FROM_NAME", "Message-ID", "mail_unavailable", "DAYBOOK_EMAIL_DAILY_LIMIT", "mailNearLimit", "compose.prod.yaml", "DAYBOOK_SITE_ADDRESS", "backup-postgres.sh", "db-counts.sql", "journal_versions", "/api/journal/versions/", "lib/dashboard-stats.ts", "#f3f4f6", "daybook-static-v13", "features/dashboard/home-view.tsx", "Review your week", "features/journal/day-editor.tsx", "legacy `accentColor` field", "Nowment", "/help", "AGE_RULE", "DAYBOOK_LEGAL_OPERATOR", "DAYBOOK_LEGAL_REGION", "DAYBOOK_LEGAL_HOST", "DAYBOOK_LEGAL_BACKUP_PROVIDER", "DAYBOOK_LEGAL_EMAIL_PROVIDER", "DAYBOOK_LEGAL_GOVERNING_LAW", "DAYBOOK_LEGAL_EFFECTIVE_DATE", "nowment-journal-", "Content-Security-Policy", "ops-alert.sh", "DAYBOOK_ALERT_PING_URL", "usage-counts.sql", "--usage", "load-test.mjs", "compose.load.yaml", "log_error_verbosity=terse", "http.handlers.reverse_proxy", '{"ok":false}', "proxy.ts", "?markdown=1", "storage_full", "lock_timeout", "storage-bytes.sql", "X-Daybook-Contract", "client_outdated", "MinWebContract", "UpdateBanner", "offline-theme.js", "ports: !reset []", "pageCsp", "bot_check_required", "emailChangeMax", "maxConcurrentRestores", "/print?from=", "Print or save as PDF", "PRINT_BATCH"]) assert.ok(doc.includes(s), s);
  assert.ok(!doc.includes("last-write-wins"));
  assert.ok(!doc.includes("There is no service worker"));
  assert.ok(!doc.includes("local multi-user"));
  for (const s of ["four section colours", "dashboard week strip", "DAYBOOK_DEV_API", "daybook-static-v3", "daybook-static-v4", "daybook-static-v5", "daybook-static-v6", "daybook-static-v7", "daybook-static-v8", "daybook-static-v9", "daybook-static-v10", "daybook-static-v11", "daybook-static-v12", "#e9eef2", "is the only cross-tenant statement", "Can't reach Daybook", "Can't reach Dearo"]) assert.ok(!doc.includes(s), s);
});

test("the docs state the storage cap the API enforces", () => {
  const { maxUserStorageMiB } = JSON.parse(readFileSync(new URL("../../api/internal/postgres/testdata/storage-cap.json", import.meta.url), "utf8"));
  const adrs = readdirSync(new URL("adr/", docsDir)).map((name) => `adr/${name}`);
  for (const name of ["reference/storage-cap.md", "adr/0020-storage-cap.md"]) assert.ok(readDoc(name).includes(`capped at ${maxUserStorageMiB} MiB`), name);
  for (const name of [...factPages(), ...adrs]) {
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

test("the codebase docs and the how-to, reference and explanation pages keep one sentence per line", () => {
  for (const name of [...codebaseDocs, ...PAGE_DIRS.flatMap(pagesIn)]) {
    let fence = "";
    readDoc(name).split("\n").forEach((line, i) => {
      const mark = line.match(/^\s*(`{3,}|~{3,})/);
      if (fence || mark) {
        if (!fence) fence = mark![1];
        else if (mark && mark[1].startsWith(fence)) fence = "";
        return;
      }
      const prose = line.replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ x]\]\s+)?/, "");
      assert.equal(/^[#|]/.test(prose) ? 1 : sentences(prose), 1, `docs/${name}:${i + 1} holds more than one sentence; put each on its own line`);
    });
  }
});

test("the how-to pages hold the production runbook", () => {
  const readme = readRoot("README.md");
  assert.ok(readme.includes("## Production server"));
  for (const page of RUNBOOK) assert.ok(readme.includes(`](docs/${page})`), page);
  const pages = runbookPages().map(readDoc).join("\n");
  for (const s of ["compose.prod.yaml", "DAYBOOK_SIGNUP_ALLOWLIST", "backup-postgres.sh --check", "db-counts.sql", "docker volume rm daybook-self_daybook-postgres", "signup_closed", "TURNSTILE_SITE_KEY", "SMTP_FROM_NAME", "DAYBOOK_EMAIL_DAILY_LIMIT", "AC-13", "AC-24", "DAYBOOK_LEGAL_EFFECTIVE_DATE"]) assert.ok(pages.includes(s), s);
  const report = readFileSync(new URL("../../../docs/superpowers/reports/2026-09-24-saas-migration-phase-6-readiness.md", import.meta.url), "utf8");
  assert.equal(report.split(/\r?\n/)[0], "Superseded by docs/superpowers/specs/2026-11-06-private-production-launch-design.md");
});

test("each docs folder's index links every page in it", () => {
  for (const dir of PAGE_DIRS) {
    const index = readDoc(`${dir}/README.md`);
    for (const page of pagesIn(dir)) if (page !== `${dir}/README.md`) assert.ok(index.includes(`](${page.slice(dir.length + 1)})`), page);
  }
});

test("every reference and explanation page belongs to an area the sweeps read", () => {
  const areas = codebaseDocs.filter((name) => name !== "CODEBASE.md").map((name) => readDoc(name).split("\n## Pages\n")[1] ?? "").join("\n");
  for (const page of [...pagesIn("reference"), ...pagesIn("explanation")]) if (!page.endsWith("/README.md")) assert.ok(areas.includes(`](../${page})`), `${page} is under no area's Pages, so docs-drift would never check it`);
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

test("the runbook pages cover release, rollback and patching", () => {
  const section = (page: string, heading: string) => {
    const text = readDoc(`how-to/${page}.md`);
    const start = text.indexOf(`\n## ${heading}\n`);
    assert.ok(start >= 0, `${page}: ${heading}`);
    const next = text.indexOf("\n## ", start + 1);
    return text.slice(start, next < 0 ? undefined : next);
  };
  const has = (text: string, terms: string[]) => {
    for (const s of terms) assert.ok(text.includes(s), s);
  };
  const deploy = section("deploy-a-release", "Steps");
  has(deploy, ["two releases and 30 days", "dc pull api web", "release.env", "same release", "/sdlc", "ops-check.mjs", "--force-recreate proxy", "X-Daybook-Contract", "--no-deps --force-recreate proxy", "roll back the release"]);
  has(section("deploy-a-release", "What visitors see"), ["Reload"]);
  assert.ok(!deploy.includes("roll back the Caddyfile"));
  const runbook = [readRoot("README.md"), ...runbookPages().map(readDoc)].join("\n");
  for (const s of ["dc build", "builder prune"]) assert.ok(!runbook.includes(s), s);
  const rollback = section("roll-back-a-release", "Roll back");
  has(rollback, ["--no-build", "keep the new checkout", "release.env", "/sdlc"]);
  const storageCommand = "dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql";
  has(section("operate-the-server", "Monthly"), ["govulncheck", "npm audit", "golang:", "Dependabot"]);
  has(section("operate-the-server", "Alerts"), ["ops-alert.sh", "Dependabot"]);
  has(section("operate-the-server", "Usage"), ["usage-counts.sql"]);
  has(section("operate-the-server", "Load test"), ["daybook-1d-load", "compose.load.yaml"]);
  has(section("operate-the-server", "Storage"), [storageCommand, "42 MiB"]);
  const proxy = "dc up -d --no-deps --force-recreate proxy";
  for (const bullet of ["- **No migration in the release:**", "- **Additive migrations in the release:**"]) {
    const start = rollback.indexOf(`\n${bullet}`);
    assert.ok(start >= 0, bullet);
    const next = rollback.indexOf("\n- ", start + 1);
    const block = rollback.slice(start, next < 0 ? undefined : next);
    assert.ok(block.includes(proxy), bullet);
    assert.ok(block.indexOf(proxy) < block.indexOf("dc up -d --no-build"), bullet);
  }
  const script = readRoot("scripts/storage-bytes.sql");
  for (const text of [runbook, script]) assert.ok(!text.includes("-f scripts/storage-bytes.sql"));
  assert.ok(readDoc("how-to/respond-to-a-breach.md").includes("72 hours"));
  for (const s of ["never touches the database", "### Release checklist", "### Monthly patching", "DAYBOOK_EMAIL_DAILY_LIMIT=0"]) assert.ok(!runbook.includes(s), s);
});

test("SECURITY.md says where to report and what comes back, and names no address", () => {
  const s = readFileSync(new URL("../../../SECURITY.md", import.meta.url), "utf8");
  for (const t of ["/.well-known/security.txt", "7 days", "Supported versions", "](docs/how-to/respond-to-a-breach.md)"]) assert.ok(s.includes(t), t);
  assert.doesNotMatch(s, /[\w.+-]+@[\w-]+\.[\w.]+/);
});
