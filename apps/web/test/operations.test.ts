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
  const at = caddy.indexOf("{$DAYBOOK_SITE_ADDRESS");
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
  for (const s of ["daybook-api:${DAYBOOK_VERSION:?", "daybook-web:${DAYBOOK_VERSION:?"]) assert.ok(load.includes(s), s);
  assert.equal(load.split("pull_policy: never").length - 1, 2);
  assert.ok(!/^\s*build:/m.test(load));
  assert.equal(load.split(/\r?\n/).filter((l) => /^\s*ports:/.test(l)).length, 2);
  for (const name of ["proxy", "mailpit"]) assert.ok(/^\s*ports: !reset \[\]\s*$/m.test(block(load, name)), name);
});

test("home overlay publishes the proxy only on the Tailscale address", () => {
  const home = root("deploy/compose.home.yaml");
  assert.deepEqual([...home.matchAll(/^  (\w+):/gm)].map((m) => m[1]), ["proxy"]);
  const proxy = block(home, "proxy");
  assert.ok(/^\s*ports: !override\s*$/m.test(proxy));
  const ip = "${DAYBOOK_TAILSCALE_IP:?set DAYBOOK_TAILSCALE_IP in deploy/.env}";
  const ports = proxy.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('- "${DAYBOOK_TAILSCALE_IP'));
  assert.deepEqual(ports, [`- "${ip}:80:80"`, `- "${ip}:443:443"`, `- "${ip}:443:443/udp"`]);
  assert.ok(/^\s*- \/var\/run\/tailscale:\/var\/run\/tailscale:ro\s*$/m.test(proxy));
  assert.ok(!home.includes("0.0.0.0"));
});

test("only a passing CI push on main promotes release/home, and the home deploy runs all three Compose files", () => {
  const flow = root(".github/workflows/promote-home.yml").replaceAll("\r\n", "\n");
  assert.ok(flow.includes("on:\n  workflow_run:\n    workflows: [CI]\n    types: [completed]\n    branches: [main]\n"));
  assert.ok(/^permissions: \{\}$/m.test(flow));
  assert.ok(flow.includes("    if: github.event_name == 'workflow_dispatch' || (github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push')\n"));
  assert.ok(flow.includes("    permissions:\n      contents: write\n      actions: read\n"));
  assert.ok(flow.includes('git merge-base --is-ancestor origin/release/home "$sha"'));
  const script = flow.slice(flow.indexOf("        run: |"));
  assert.ok(script.length > 20 && !script.includes("${{"), "expressions reach the script only through env");
  const deploy = root("scripts/deploy-home.sh");
  assert.ok(deploy.includes("dc() { docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml \"$@\"; }"));
  assert.ok(!/\bdc config\b/.test(deploy));
  assert.ok(/^main "\$@"; exit\r?$/m.test(deploy));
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
  for (const s of ['"level":"ERROR"', "email sending near daily limit", "--since 11m", "DAYBOOK_ALERT_PING_URL", "DAYBOOK_ORIGIN", "RestartCount", "StartedAt", "docker inspect -f '{{range .Config.Env}}"]) assert.ok(script.includes(s), s);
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
  assert.ok(/^FROM node:24\.\d+\.\d+-alpine/m.test(root("apps/web/Dockerfile")));
});

test("AC-27 storage-bytes.sql matches the quota query", () => {
  const norm = (s: string) => s.replace(/\s+/g, " ");
  const quota = norm(root("apps/api/db/queries/storage.sql")).replaceAll("$1", "u.id");
  const script = root("scripts/storage-bytes.sql");
  const flat = norm(script);
  const parts = quota.match(/\(SELECT coalesce\(.*? FROM (\w+) WHERE \1\.user_id = u\.id\)/g) ?? [];
  assert.equal(parts.length, 5);
  for (const p of parts) assert.ok(flat.includes(p), p);
  assert.ok(root("docs/codebase/operations.md").includes("storage|<largest account bytes>|<accounts over 42 MiB>|<largest account's version bytes>"));
  assert.ok(flat.includes("BEGIN READ ONLY;"));
  assert.ok(script.includes("\set QUIET on"));
  assert.equal(flat.split("SELECT 'storage'").length - 1, 1);
  const last = flat.slice(flat.indexOf("SELECT 'storage'"), flat.indexOf("FROM per_user;"));
  assert.ok(last.length > 0);
  for (const s of ["email", "u.id"]) assert.ok(!last.includes(s), s);
  const counts = createHash("sha256").update(root("scripts/db-counts.sql").replaceAll("\r\n", "\n")).digest("hex");
  assert.equal(counts, "88b1a36bec6733f81b1d6a410afb2f9d1c5123f085697410232c0995b6565a2a");
});
