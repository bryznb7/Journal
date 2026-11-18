import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";

const root = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const block = (text: string, name: string) => {
  const start = text.search(new RegExp(`^  ${name}:`, "m"));
  assert.ok(start >= 0, name);
  return text.slice(start).split(/\r?\n\r?\n/)[0];
};

test("AC-6 the Caddyfile sends the CSP", () => {
  const lines = root("deploy/Caddyfile").split(/\r?\n/).filter((l) => /Content-Security-Policy/.test(l));
  assert.equal(lines.length, 1);
  const value = lines[0].match(/"([^"]*)"/)?.[1] ?? "";
  const directives = ["default-src 'self'", "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com", "frame-src https://challenges.cloudflare.com", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:", "connect-src 'self'", "worker-src 'self'", "manifest-src 'self'", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'self'", "object-src 'none'"];
  const parts = value.split(";").map((s) => s.trim());
  for (const d of directives) assert.ok(parts.includes(d), d);
  const rest = parts.filter((s) => !s.startsWith("script-src") && !s.startsWith("frame-src"));
  assert.ok(!rest.join(";").includes("challenges.cloudflare.com"));
  assert.ok(!value.includes("upgrade-insecure-requests"));
  assert.ok(root("apps/web/features/legal/privacy-text.tsx").includes("as a script and frame from challenges.cloudflare.com"));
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
  for (const name of ["db", "migrate", "api", "web", "proxy", "mailpit", "sqlc"]) assert.ok(block(prod, name).includes("logging: *logging"), name);
  const db = block(root("deploy/compose.yaml"), "db");
  for (const s of ["log_error_verbosity=terse", "log_min_error_statement=panic"]) assert.ok(db.includes(s), s);
  const load = root("deploy/compose.load.yaml");
  for (const s of ["daybook-api:${DAYBOOK_VERSION:?", "daybook-web:${DAYBOOK_VERSION:?"]) assert.ok(load.includes(s), s);
  assert.equal(load.split("pull_policy: never").length - 1, 2);
  assert.ok(!/^\s*(build|ports):/m.test(load));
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
  assert.ok(/^FROM node:24\.\d+\.\d+-alpine/m.test(root("apps/web/Dockerfile")));
});
