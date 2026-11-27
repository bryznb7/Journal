# Home Server on Tailscale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner run Dearo on their own Linux laptop behind a network they do not control. The proxy is published only on the laptop's Tailscale address, and Caddy gets the `*.ts.net` certificate from tailscaled. The VPS runbook stays as it is, and a README section lists every step that differs.

**Architecture:** No Go, web runtime, migration, sqlc or script change. One new Compose overlay (`deploy/compose.home.yaml`) on top of the prod overlay, one commented `.env.example` line, a README section, an `operations.md` sentence, and two pin tests.

**Tech Stack:** Docker Compose (2.24.4 or later for `!override`), Caddy 2.11 with its built-in Tailscale certificate source, Tailscale on the host, `node:test` through `tsx` for the pins.

**Spec:** `docs/superpowers/specs/2026-11-27-home-server-tailscale-design.md`

## Global Constraints

- Code starts only after the owner has answered the spec's Open questions; the defaults stand for any that are left unanswered.
- Agents never touch the laptop, the live `daybook-self` stack, SSH, real keys or real data. Docker use is limited to `docker compose ... config` with a scratch env file in the session scratchpad. Never `up`, `run` or `create` the real project.
- `scripts/backup-postgres.sh`, `scripts/ops-alert.sh`, `deploy/compose.prod.yaml`, `deploy/compose.yaml` and `deploy/Caddyfile` stay byte-for-byte unchanged (`git diff --quiet main -- scripts deploy/compose.prod.yaml deploy/compose.yaml deploy/Caddyfile`).
- Internal names stay: `DAYBOOK_*`, project `daybook-self`. The new variable is `DAYBOOK_TAILSCALE_IP`.
- Before Task 1: `test -x apps/web/node_modules/.bin/tsx || npm --prefix apps/web ci`. Every task ends with root `npm test` green.
- The gate for the finished change is `bash scripts/ci.sh` (the pins are under `apps/`). If `docker info` fails, report the Go, sqlc and AC-3 checks as unverified.

## Review Focus

1. **`!override` in a third file.** The prod overlay already uses `ports: !override`; the home overlay's `!override` must replace the merged list, so exactly three host-bound ports remain (AC-3 checks the rendered config, not just the file).
2. **Volume merge.** Compose merges `volumes` by target, so the home overlay's single entry adds `/var/run/tailscale` and keeps `/data`, `/config` and `/etc/caddy/Caddyfile` (AC-3).
3. **The `block()` helper.** `operations.test.ts:7-11` cuts a service block at the first blank line, so the overlay's `proxy` block must contain no blank line.
4. **docs.test.ts sections.** Its `section()` finds the first `### <heading>`. The new README section must not add `### Deploy`, `### Rollback`, `### Operations` or `### Breach plan` headings, or the VPS pins could read the wrong text; use `###` headings that are unique in the README.

---

### Task 1: Home overlay and its pin

**Files:**
- Create: `deploy/compose.home.yaml`
- Modify: `apps/web/test/operations.test.ts` (new test after AC-8), `deploy/.env.example` (one commented line)

**Covers:** AC-1, AC-3

- [ ] **Step 1: Write the failing test.** Add after the AC-8 test in `apps/web/test/operations.test.ts`:

```ts
test("home overlay publishes the proxy only on the Tailscale address", () => {
  const home = root("deploy/compose.home.yaml");
  assert.deepEqual([...home.matchAll(/^  (\w+):/gm)].map((m) => m[1]), ["proxy"]);
  const proxy = block(home, "proxy");
  assert.ok(/^\s*ports: !override\s*$/m.test(proxy));
  const ip = "${DAYBOOK_TAILSCALE_IP:?set DAYBOOK_TAILSCALE_IP in deploy/.env}";
  const ports = proxy.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('- "${DAYBOOK_TAILSCALE_IP'));
  assert.deepEqual(ports, [`- "${ip}:80:80"`, `- "${ip}:443:443"`, `- "${ip}:443:443/udp"`]);
  assert.ok(/^\s*- \/var\/run\/tailscale:\/var\/run\/tailscale\s*$/m.test(proxy));
  assert.ok(!home.includes("0.0.0.0"));
});
```

`ip` is a plain double-quoted string, so `${DAYBOOK_TAILSCALE_IP…}` stays literal there; only the template literals interpolate `ip`.

- [ ] **Step 2: Run it and see it fail** with ENOENT for `deploy/compose.home.yaml`: `npm --prefix apps/web test`.
- [ ] **Step 3: Create `deploy/compose.home.yaml`** with exactly the YAML in spec Behavior 1 (the three comment lines, `services:`, `proxy:` with `ports: !override`, the three port lines, `volumes:` with its comment line and the `/var/run/tailscale` mount). No blank line inside the `proxy` block.
- [ ] **Step 4: Add to `deploy/.env.example`**, next to `DAYBOOK_ORIGIN`:

```sh
# Home server only (deploy/compose.home.yaml): the laptop's `tailscale ip -4`. The VPS overlays ignore it.
# DAYBOOK_TAILSCALE_IP=
```

- [ ] **Step 5: Run the test and see it pass:** `npm --prefix apps/web test`.
- [ ] **Step 6: AC-3, config only.** If `docker info` succeeds, write a scratch env file outside the repo (the session scratchpad) with throwaway values: `DAYBOOK_VERSION=000000000000`, `DAYBOOK_ORIGIN=https://example.tail0000.ts.net`, `DAYBOOK_SIGNUP_ALLOWLIST=owner@example.com`, `POSTGRES_PASSWORD=0123456789abcdef` (plus any other variable `config` says is required) and `DAYBOOK_TAILSCALE_IP=100.64.0.1`. Then:

```bash
f="-f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml"
docker compose $f --env-file "$scratch" config -q
docker compose $f --env-file "$scratch" config --format json | jq -c '[.services.proxy.ports[].host_ip], [.services.proxy.volumes[].target]'
```

Expect `["100.64.0.1","100.64.0.1","100.64.0.1"]`, and a target list that holds `/var/run/tailscale`, `/data`, `/config` and `/etc/caddy/Caddyfile`. Remove the `DAYBOOK_TAILSCALE_IP` line from the scratch file, run `config -q` again, and expect a non-zero exit whose message names `DAYBOOK_TAILSCALE_IP`. Never paste the full `config` output; delete the scratch file afterwards. If Docker is down, record AC-3 as unverified.
- [ ] **Step 7: Root `npm test` green, then commit:** `feat(deploy): home-server overlay that publishes the proxy only on Tailscale`.

### Task 2: README "Home server (Tailscale)" section and its pin

**Files:**
- Modify: `README.md` (one line at the top of `## Production server`; new `## Home server (Tailscale)` between `### Edge cases` and `## Google Play`)
- Modify: `apps/web/test/docs.test.ts` (new test after "README holds the production runbook")

**Covers:** AC-2

- [ ] **Step 1: Write the failing test** in `apps/web/test/docs.test.ts`:

```ts
test("README holds the home-server runbook", () => {
  const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  const start = readme.indexOf("## Home server (Tailscale)");
  assert.ok(start > readme.indexOf("## Production server"), "after Production server");
  const end = readme.indexOf("\n## ", start + 1);
  const home = readme.slice(start, end < 0 ? undefined : end);
  const alias = "alias dc='docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml'";
  for (const s of [alias, "DAYBOOK_TAILSCALE_IP", "net.ipv4.ip_nonlocal_bind=1", "HandleLidSwitch=ignore", "compose.home.yaml"]) assert.ok(home.includes(s), s);
  for (let n = 1; n <= 8; n++) assert.ok(home.includes(`H-${n}:`), `H-${n}`);
  for (const h of ["### Deploy", "### Rollback", "### Operations", "### Breach plan"]) assert.ok(!home.includes(`${h}\n`), h);
});
```

- [ ] **Step 2: Run it and see it fail:** `npm --prefix apps/web test`.
- [ ] **Step 3: Write the section.** Write in the README's existing voice: plain steps, commands in backticks, `dc` defined once. The top of `## Production server` gains one sentence: "For a laptop on a network you do not control, with no public address, see Home server (Tailscale) below." The new section has these `###` headings (none of them reuse a VPS heading):
  1. `### Home setup`: what the setup is for, one paragraph from spec Goal and boundary. Then, in order: the Tailscale account, MagicDNS and HTTPS Certificates, and the warning about names in certificate-transparency logs (Behavior 7, O1); install and `systemctl enable docker tailscaled`, `tailscale up`, key expiry off, `tailscale ip -4` (Behavior 6); the `net.ipv4.ip_nonlocal_bind=1` sysctl file and why (Behavior 3); the ufw lines (Behavior 5); lid, sleep, the server install or disabled listeners, network, battery, firmware power-on, LUKS with TPM (Behavior 6).
  2. `### Home dc`: the `alias dc='…'` line verbatim (Behavior 4), and a warning line: "Never run `up` with only `compose.yaml` and `compose.prod.yaml` here: that publishes 80 and 443 to everyone on the LAN." Also say that the backup and alert scripts keep their own two-file `dc`, which is fine because they never start containers.
  3. `### Home launch differences`: the O1 to O7, Deploy, Rollback and Restore bullets of Behavior 7.
  4. `### Home gates`: H-1 to H-8 as `- [ ] H-n: …` checklist lines (Behavior 8), and the sentence that they replace AC-14, AC-15, AC-23 and the host parts of AC-13 and AC-16, while every other gate applies as written.
- [ ] **Step 4: Run the new test and the existing docs pins; all pass:** `npm --prefix apps/web test`.
- [ ] **Step 5: Root `npm test` green, then commit:** `docs(readme): home-server runbook on Tailscale`.

### Task 3: Operations area file

**Files:**
- Modify: `docs/codebase/operations.md` ("Production overlay and settings")

**Covers:** spec Verification and documentation

- [ ] **Step 1:** After the `compose.prod.yaml` sentence (`operations.md:27`), add: "`deploy/compose.home.yaml` is the home-server overlay, run after the prod overlay: it publishes the proxy's 80, 443 and 443/udp only on `DAYBOOK_TAILSCALE_IP` (required, so `config` fails without it), and mounts the host's `/var/run/tailscale` directory so Caddy gets the `*.ts.net` certificate from tailscaled. `backup-postgres.sh` and `ops-alert.sh` keep their two-file `dc`, which still finds the containers because they only run `exec`, `logs`, `ps` and `inspect`."
- [ ] **Step 2:** Change "The README "Production server" section is the VPS runbook (…)." so that it also says: "and "Home server (Tailscale)" lists how a laptop behind a network you do not control differs, with gates H-1 to H-8."
- [ ] **Step 3:** Check that `docs/CODEBASE.md:22` (the operations row covers `deploy/`) needs no change, and that no other doc names the overlay set as only two files. Fix any that do (`grep -rn "compose.prod.yaml" docs README.md`).
- [ ] **Step 4: Root `npm test` green, then commit:** `docs(operations): home overlay and runbook pointer`.

### Task 4: Verification gate

- [ ] **Step 1:** `docker info`, then `bash scripts/ci.sh`. If Docker is down, run `npm test` and report the Go, sqlc and AC-3 checks as unverified.
- [ ] **Step 2:** `git diff --quiet main -- scripts deploy/compose.prod.yaml deploy/compose.yaml deploy/Caddyfile` exits 0.
- [ ] **Step 3:** Run `daybook-review` on `main...HEAD` (deploy and docs lenses), and fix anything confirmed.

### Task 5: Owner steps (not agents)

These happen on the laptop, after the merge and on the owner's request only:

- [ ] Follow README "Home server (Tailscale)", then the VPS launch steps with the listed differences.
- [ ] Pass H-1 to H-8 and the unchanged pre-migration gates.
- [ ] O7: move the data from the PC (it reads live data, so it runs only on the owner's request), then the post-migration gates.
