import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import { createHash } from "node:crypto";

const root = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const block = (text: string, name: string) => {
  const start = text.search(new RegExp(`^  ${name}:`, "m"));
  assert.ok(start >= 0, name);
  return text.slice(start).split(/\r?\n\r?\n/)[0];
};

test("AC-6 the Caddyfile sends the CSP", () => {
  const lines = root("deploy/Caddyfile").split(/\r?\n/).filter((l) => /Content-Security-Policy/.test(l) && !/^\s*#/.test(l));
  assert.equal(lines.length, 1);
  assert.ok(/^\s*\?Content-Security-Policy /.test(lines[0]));
  const value = lines[0].match(/"([^"]*)"/)?.[1] ?? "";
  const directives = ["default-src 'self'", "script-src 'self' https://challenges.cloudflare.com", "frame-src https://challenges.cloudflare.com", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self' data:", "connect-src 'self'", "worker-src 'self'", "manifest-src 'self'", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'self'", "object-src 'none'"];
  const parts = value.split(";").map((s) => s.trim());
  for (const d of directives) assert.ok(parts.includes(d), d);
  const rest = parts.filter((s) => !s.startsWith("script-src") && !s.startsWith("frame-src"));
  assert.ok(!rest.join(";").includes("challenges.cloudflare.com"));
  assert.ok(!value.includes("upgrade-insecure-requests"));
  assert.equal(parts.length, 14);
  assert.ok(!parts.some((p) => p.startsWith("script-src") && p.includes("'unsafe-inline'")));
  const proxy = root("apps/web/proxy.ts");
  assert.ok(proxy.includes("`'self' 'nonce-${nonce}' https://challenges.cloudflare.com")&& proxy.includes("`script-src ${scriptSrc}`"));
  assert.ok(!proxy.replace(/\/\/.*/g, "").includes("strict-dynamic"));
  assert.ok(root("apps/web/features/legal/privacy-text.tsx").includes("as a script and frame from challenges.cloudflare.com"));
});

test("Caddy and the web proxy send the same Permissions-Policy", () => {
  const policy = "camera=(), microphone=(self), geolocation=(self), payment=(), usb=()";
  assert.ok(root("deploy/Caddyfile").includes(`Permissions-Policy "${policy}"`));
  assert.ok(root("apps/web/proxy.ts").includes(`"Permissions-Policy", "${policy}"`));
});

test("AC-7 Caddy drops proxy error logs", () => {
  const caddy = root("deploy/Caddyfile");
  const at = caddy.indexOf("{$NOWMENT_SITE_ADDRESS");
  assert.ok(at > 0);
  assert.ok(!/^\s*log\b/m.test(caddy.slice(at)));
  const exclude = caddy.slice(0, at).split(/\r?\n/).find((l) => /exclude .*http\.log\.error/.test(l)) ?? "";
  assert.ok(exclude.includes("http.handlers.reverse_proxy"));
  assert.ok(exclude.includes("http.stdlib"));
});

test("AC-8 journald logs, terse db logs and the load overlay", () => {
  const prod = root("deploy/compose.prod.yaml");
  assert.ok(/^\s*driver: journald/m.test(prod));
  for (const s of ["json-file", "max-size", "max-file"]) assert.ok(!prod.includes(s), s);
  for (const name of ["db", "migrate", "api", "web", "proxy", "mailpit"]) assert.ok(block(prod, name).includes("logging: *logging"), name);
  const db = block(root("deploy/compose.yaml"), "db");
  for (const s of ["log_error_verbosity=terse", "log_min_error_statement=panic"]) assert.ok(db.includes(s), s);
  const load = root("deploy/compose.load.yaml");
  assert.ok(!/^\s*build:(?! !reset null)/m.test(load));
  assert.equal(load.split(/\r?\n/).filter((l) => /^\s*ports:/.test(l)).length, 2);
  for (const name of ["proxy", "mailpit"]) assert.ok(/^\s*ports: !reset \[\]\s*$/m.test(block(load, name)), name);
});

test("the stack start.cmd starts comes back after a restart, and the stacks built from the base file alone do not", () => {
  const startLine = root("start.cmd").split(/\r?\n/).find((l) => / -p nowment-self .* up /.test(l)) ?? "";
  assert.deepEqual([...startLine.matchAll(/-f (\S+)/g)].map((m) => m[1].replace(/\\/g, "/")), ["deploy/compose.yaml", "deploy/compose.self.yaml"]);
  const overlay = root("deploy/compose.self.yaml");
  for (const name of ["db", "api", "web", "proxy", "mailpit"]) assert.match(block(overlay, name), /^ {4}restart: unless-stopped$/m, name);
  assert.ok(!/^ {2}migrate:/m.test(overlay));
  for (const file of ["deploy/compose.yaml", "deploy/compose.release.yaml"]) assert.ok(!/^\s*restart:/m.test(root(file)), file);
  assert.ok(!root("scripts/e2e-ci.sh").includes("compose.self.yaml"));
});

test("health checks are rare once a service is up, quick while it starts, and report a failure on the first failed check", () => {
  const base = root("deploy/compose.yaml");
  for (const name of ["db", "api", "web", "proxy", "mailpit"]) {
    const check = block(base, name).split(/^ {4}healthcheck:\r?\n/m)[1] ?? "";
    for (const setting of ["interval: 60s", "timeout: 30s", "retries: 1", "start_period: 90s", "start_interval: 1s"]) assert.ok(check.split(/\r?\n/).includes(`      ${setting}`), `${name} ${setting}`);
  }
  const overlays = readdirSync(new URL("../../../deploy", import.meta.url)).filter((f) => /^compose\..+\.yaml$/.test(f));
  assert.ok(overlays.includes("compose.prod.yaml"));
  for (const file of overlays) assert.ok(!/^\s*(interval|timeout|retries|start_period|start_interval):/m.test(root(`deploy/${file}`)), file);
  const probes = [base, root("deploy/compose.prod.yaml")].flatMap((text) => [...text.matchAll(/^ {6}test: (.*?)\r?$/gm)].map((m) => JSON.parse(m[1]) as string[]));
  assert.equal(probes.length, 6);
  for (const [kind, command] of probes) {
    assert.equal(kind, "CMD-SHELL");
    assert.match(command, /^for try in 1 2 3 4 5; do .+ && exit 0; sleep 2; done; exit 1$/);
  }
  assert.match(block(base, "db"), /pg_isready -h 127\.0\.0\.1 /);
  assert.match(block(base, "web"), /http:\/\/127\.0\.0\.1:3000\/offline\.html /);
  assert.ok(statSync(new URL("../public/offline.html", import.meta.url)).isFile());
});

test("every documented nowment-self command loads the restart overlay", () => {
  const pages = ["README.md", ...["how-to", "tutorials", "reference", "explanation"].flatMap((dir) => readdirSync(new URL(`../../../docs/${dir}`, import.meta.url)).filter((f) => f.endsWith(".md")).map((f) => `docs/${dir}/${f}`))];
  const commands = pages.flatMap((page) => [...root(page).matchAll(/compose -p nowment-self[^`\r\n]*/g)].map((m) => `${page}: ${m[0]}`));
  assert.ok(commands.length > 0);
  for (const command of commands) assert.ok(command.includes("compose.self.yaml"), command);
});

test("the stack's project, volumes, database and role are named nowment, and the container user keeps its number", () => {
  const base = root("deploy/compose.yaml");
  assert.match(base, /^name: nowment-self\r?$/m);
  assert.deepEqual([...base.slice(base.search(/^volumes:/m)).matchAll(/^ {2}(\S+):/gm)].map((m) => m[1]), ["nowment-postgres", "nowment-media", "nowment-mail"]);
  for (const key of ["POSTGRES_DB", "POSTGRES_USER"]) assert.deepEqual([...new Set([...base.matchAll(new RegExp(`\\$\\{${key}:-(\\w+)\\}`, "g"))].map((m) => m[1]))], ["nowment"], key);
  assert.match(root("apps/api/Dockerfile"), /addgroup -S -g 101 nowment && adduser -S -u 100 -G nowment nowment /);
});

test("production runs the release images by digest and cannot build", () => {
  for (const file of ["deploy/compose.prod.yaml", "deploy/compose.load.yaml"]) {
    const f = root(file);
    for (const app of ["api", "web"]) {
      const b = block(f, app);
      assert.ok(b.includes(`ghcr.io/bryznb7/nowment-${app}:\${NOWMENT_VERSION:-\${DAYBOOK_VERSION:?`), `${file} ${app}`);
      assert.ok(b.includes(`@\${NOWMENT_${app.toUpperCase()}_DIGEST:-\${DAYBOOK_${app.toUpperCase()}_DIGEST:?`), `${file} ${app}`);
      assert.match(b, /build: !reset null/);
      assert.match(b, /pull_policy: missing/);
    }
  }
  const images = root(".github/workflows/images.yml");
  for (const app of ["api", "web"]) assert.ok(images.includes(`ghcr.io/bryznb7/nowment-${app}`));
  const example = root("deploy/.env.example");
  for (const k of ["NOWMENT_API_DIGEST=", "NOWMENT_WEB_DIGEST="]) assert.ok(example.includes(k), k);
});

test("the e2e release overlay runs only the release images by digest", () => {
  const f = root("deploy/compose.release.yaml");
  for (const app of ["api", "web"]) {
    const b = block(f, app);
    assert.ok(b.includes(`ghcr.io/bryznb7/nowment-${app}:\${NOWMENT_VERSION:-\${DAYBOOK_VERSION:?`), app);
    assert.ok(b.includes(`@\${NOWMENT_${app.toUpperCase()}_DIGEST:-\${DAYBOOK_${app.toUpperCase()}_DIGEST:?`), app);
    assert.match(b, /build: !reset null/);
    assert.match(b, /pull_policy: missing/);
  }
  const services = f.split(/\r?\n/).filter((l) => /^  \S/.test(l)).map((l) => l.trim());
  assert.deepEqual(services, ["api:", "web:"]);
  const e2e = root("scripts/e2e-ci.sh");
  assert.ok(e2e.includes("NOWMENT_E2E_RELEASE_ENV"));
  assert.ok(e2e.includes("compose.release.yaml"));
});

test("AC-9 web code has no console calls", () => {
  for (const dir of ["app", "components", "features", "lib"]) {
    const base = new URL(`../${dir}/`, import.meta.url);
    for (const f of readdirSync(base, { recursive: true }) as string[]) {
      const url = new URL(f.replaceAll("\\", "/"), base);
      if (statSync(url).isFile()) assert.ok(!readFileSync(url, "utf8").includes("console."), `${dir}/${f}`);
    }
  }
});

test("AC-11 the alert script greps the real log strings", () => {
  const script = root("scripts/ops-alert.sh");
  for (const s of ['"level":"ERROR"', "email sending near daily limit", "--since 11m", "NOWMENT_ALERT_PING_URL", "NOWMENT_ORIGIN", "RestartCount", "StartedAt", "docker inspect -f '{{range .Config.Env}}"]) assert.ok(script.includes(s), s);
  assert.ok(!script.includes("Turnstile test secret in use"));
  const mail = root("apps/api/internal/auth/mail.go");
  for (const s of ['"email sending near daily limit"', '"email daily limit reached"']) assert.ok(mail.includes(s), s);
  assert.ok(root("apps/api/cmd/api/main.go").includes("Turnstile test secret in use"));
  assert.match(root("apps/api/cmd/api/main.go"), /DBPing:\s+pool\.Ping/);
});

test("Dependabot and the node image are pinned", () => {
  const dependabot = root(".github/dependabot.yml");
  for (const dir of ["/apps/api", "/apps/web"]) assert.ok(new RegExp(`package-ecosystem: "?docker"?\\s+directory: "?${dir}"?`).test(dependabot), dir);
  assert.ok(/package-ecosystem: "?docker-compose"?\s+directory: "?\/deploy"?/.test(dependabot));
  const compose = dependabot.slice(dependabot.search(/package-ecosystem: "?docker-compose"?/)).split(/\n  - package-ecosystem:/)[0];
  assert.match(compose, /dependency-name: "?postgres"?\s+update-types: \["version-update:semver-major"\]/);
  const entries = dependabot.split(/\n  - package-ecosystem:/).slice(1);
  const prefix = (eco: string) => entries.find((e) => e.startsWith(` "${eco}"`) || e.startsWith(` ${eco}`))?.match(/prefix: "?([a-z]+)"?/)?.[1];
  for (const eco of ["docker", "docker-compose", "gomod", "npm"]) assert.equal(prefix(eco), "fix", eco);
  assert.equal(prefix("github-actions"), "ci");
  assert.match(entries.find((e) => e.includes("npm"))!, /prefix-development: "?build"?/);
  for (const e of entries) assert.match(e, /include: "?scope"?/);
});

test("the web image and every CI job run the same Node major", () => {
  const tags = [...root("apps/web/Dockerfile").matchAll(/^FROM node:(\S+)/gm)].map((m) => m[1]);
  assert.equal(tags.length, 2);
  assert.equal(tags[0], tags[1]);
  const major = tags[0].match(/^(\d+)\.\d+\.\d+-alpine/)?.[1];
  assert.ok(major, tags[0]);
  const setups = root(".github/workflows/ci.yml").split("uses: actions/setup-node@").slice(1);
  assert.ok(setups.length > 0);
  for (const setup of setups) assert.equal(setup.split(/\n\s*- /)[0].match(/node-version: "?([^"\s]+)/)?.[1], major);
});

test("AC-27 storage-bytes.sql matches the quota query", () => {
  const norm = (s: string) => s.replace(/\s+/g, " ");
  const quota = norm(root("apps/api/db/queries/storage.sql")).replaceAll("$1", "u.id");
  const script = root("scripts/storage-bytes.sql");
  const flat = norm(script);
  const parts = quota.match(/\(SELECT coalesce\(.*? FROM (\w+) WHERE \1\.user_id = u\.id\)/g) ?? [];
  assert.equal(parts.length, 5);
  for (const p of parts) assert.ok(flat.includes(p), p);
  assert.ok(root("docs/reference/server-scripts.md").includes("storage|<largest account bytes>|<accounts over 42 MiB>|<largest account's version bytes>"));
  assert.ok(flat.includes("BEGIN READ ONLY;"));
  assert.ok(script.includes("\set QUIET on"));
  assert.equal(flat.split("SELECT 'storage'").length - 1, 1);
  const last = flat.slice(flat.indexOf("SELECT 'storage'"), flat.indexOf("FROM per_user;"));
  assert.ok(last.length > 0);
  for (const s of ["email", "u.id"]) assert.ok(!last.includes(s), s);
  const counts = createHash("sha256").update(root("scripts/db-counts.sql").replaceAll("\r\n", "\n")).digest("hex");
  assert.equal(counts, "88b1a36bec6733f81b1d6a410afb2f9d1c5123f085697410232c0995b6565a2a");
});

test("ci.sh scans the whole git history for secrets, redacted", () => {
  const ci = root("scripts/ci.sh");
  assert.match(ci, /step "secret scan \(gitleaks\)"/);
  assert.match(ci, /ghcr\.io\/gitleaks\/gitleaks:v\d+\.\d+\.\d+/);
  for (const s of ["--redact", "--exit-code 1", 'scan_range="$head --tags --remotes"', 'scan_range="$head --not --tags --remotes"', '"--log-opts=$scan_range"', "head=$(git rev-parse HEAD)", "git rev-parse --git-common-dir"]) assert.ok(ci.includes(s), s);
  assert.match(ci, /git rev-parse --is-shallow-repository\)" = true/, "a shallow clone must fail");
  assert.ok(ci.includes("[1-9][0-9]* commits scanned"), "a scan that read nothing must fail");
  assert.ok(ci.indexOf('step "secret scan') < ci.indexOf('step "npm test'), "the scan runs before the slow steps");
  assert.match(root(".gitleaks.toml"), /useDefault = true/);
  assert.match(block(root(".github/workflows/ci.yml"), "ci"), /fetch-depth: 0/);
});
