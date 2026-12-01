# Home Server on Tailscale Design

## Goal and boundary

Problem: the owner wants to run Dearo on their own Linux laptop instead of a rented VPS. The laptop is on a boarding-house (kost) network that the owner does not control. A `tracert` from the owner's PC on 2026-11-27 passes `192.168.0.1` (the kost router), `192.168.50.1`, `10.240.255.254` (a private address on the ISP side) and `192.168.100.5` before the first public hop. So the laptop has no public address, nobody can forward 80/443 to it, and Let's Encrypt cannot reach Caddy. Other tenants share the `192.168.0.x` network. The README "Production server" runbook assumes a public IPv4, an A record and HTTP-01 validation, and none of them work here.

The audience is the owner alone: the sign-up allowlist holds only the owner's email, and the devices are the Linux laptop (server), the owner's Windows PC and phone.

In scope:
1. A third Compose overlay, `deploy/compose.home.yaml`, that publishes the proxy only on the laptop's Tailscale IPv4 and gives Caddy the tailscaled socket, so Caddy gets the `*.ts.net` certificate itself.
2. A README section "Home server (Tailscale)": laptop setup, and how each step of the VPS runbook changes, with home gates H-1 to H-8.
3. `docs/codebase/operations.md` text for the new overlay and runbook section.
4. Pin tests for the overlay (`apps/web/test/operations.test.ts`) and the README section (`apps/web/test/docs.test.ts`).

Non-goals: any Go or web runtime change; public access (Cloudflare Tunnel, Tailscale Funnel) and access for other people (Tailscale node sharing), which both need privacy-text changes (see Open questions); IPv6; changes to `scripts/backup-postgres.sh` or `scripts/ops-alert.sh` (Behavior 4); the data move from the PC (O7 stays the owner's step); any action on the laptop or the live stack by agents.

## Current evidence

- `deploy/compose.prod.yaml:31-40`: the proxy publishes `80:80`, `443:443` and `443:443/udp` on every host address (`ports: !override`), mounts `caddy_data` and `caddy_config`, and gets `DAYBOOK_SITE_ADDRESS` from `DAYBOOK_ORIGIN`. `deploy/compose.yaml:1` names the project `daybook-self`; `:98-102` pins `caddy:2.11.7-alpine`, publishes `127.0.0.1:${DAYBOOK_PORT:-4318}:8080` and bind-mounts the single file `./Caddyfile`.
- README:125: ufw does not filter ports that Docker publishes. On a shared LAN the prod overlay as written would expose 80/443 to every tenant.
- `deploy/Caddyfile:8`: the site address is `{$DAYBOOK_SITE_ADDRESS::8080}`. Caddy (2.5 and later) gets certificates for `*.ts.net` names from the local tailscaled over `/var/run/tailscale/tailscaled.sock` with no Caddyfile change; the container has no such socket today.
- Rate limits read `X-Real-IP`, which Caddy sets from `{client_ip}` (`Caddyfile:21-28`, `operations.md:9-11`). A port published on a specific host address is reached through Docker's DNAT rule, which keeps the source address, but tailscaled masquerades the traffic it forwards from `tailscale0` unless `--snat-subnet-routes=false` is set. With that flag (Behavior 6) each tailnet device keeps its own `100.x` bucket, and `trusted_proxies` needs no change.
- `apps/api/internal/config/config.go:97-100,142`: both Turnstile keys may be empty unless the allowlist is `open`. `compose.prod.yaml:16-27` requires `DAYBOOK_VERSION`, `DAYBOOK_ORIGIN` and `DAYBOOK_SIGNUP_ALLOWLIST`.
- `scripts/backup-postgres.sh:16` and `scripts/ops-alert.sh:10` define `dc` with the two VPS files and through Compose use only `exec`, `logs` and `ps` (plus `docker inspect`, and a throwaway `docker run` for `--check`). These find containers by project and service labels, so they work against a stack started with three files. `ops-alert.sh:49-65` reads the certificate of the `DAYBOOK_ORIGIN` host with `openssl s_client`; on the laptop MagicDNS resolves the `ts.net` name, so the check keeps working and also fails (`cert=unknown`) when the proxy is down.
- `apps/web/features/legal/privacy-text.tsx:30` says data is kept "on a server run by {shown.host} in {shown.region}", and `:46` lists `{shown.host}` as a recipient. Both come from `DAYBOOK_LEGAL_*`; no text names Tailscale.
- README O5 and Operations: the UptimeRobot monitors pull `https://<host>/api/health` from the internet and cannot reach a tailnet-only host. The Healthchecks checks are pushed by cron on the server, so they still work, and a missing ping also reports a dead laptop or a dead kost connection.
- `apps/web/test/operations.test.ts:42-55` (AC-8) pins `compose.prod.yaml` logging and `compose.load.yaml` ports; `apps/web/test/docs.test.ts:42-96` pins the VPS runbook by `### ` sections. Nothing reads a home overlay.

## Behavior

1. **Overlay.** New `deploy/compose.home.yaml`, applied after the prod overlay:

   ```yaml
   # Home-server overlay (README "Home server (Tailscale)"):
   #   docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml up -d
   # Publishes the proxy only on the laptop's Tailscale address, so tenants on the shared LAN cannot reach it.
   services:
     proxy:
       ports: !override
         - "${DAYBOOK_TAILSCALE_IP:?set DAYBOOK_TAILSCALE_IP in deploy/.env}:80:80"
         - "${DAYBOOK_TAILSCALE_IP:?set DAYBOOK_TAILSCALE_IP in deploy/.env}:443:443"
         - "${DAYBOOK_TAILSCALE_IP:?set DAYBOOK_TAILSCALE_IP in deploy/.env}:443:443/udp"
       volumes:
         # The directory, not the socket file, kept across tailscaled restarts by RuntimeDirectoryPreserve=yes (README Home setup).
         # Read-only: Caddy only connects to the socket and cannot leave files in the host directory.
         - /var/run/tailscale:/var/run/tailscale:ro
   ```

   Compose merges `volumes` by target path, so `caddy_data`, `caddy_config` and the Caddyfile mount stay. Everything else in the prod overlay applies unchanged: the images, restart policy, journald logging, required variables and Mailpit off.
2. **Origin and certificate.** `DAYBOOK_ORIGIN=https://<machine>.<tailnet>.ts.net`: the laptop's MagicDNS name, lower case, with no port and no slash. Caddy sees a `*.ts.net` site address and asks tailscaled for the certificate, and renews it the same way. This needs MagicDNS and HTTPS Certificates turned on in the Tailscale admin console.
3. **Boot order.** Docker can start before tailscaled has put the `100.x` address on `tailscale0`. A bind to an absent address fails, and a container that fails to start at boot may not be retried by its restart policy. The setup therefore sets `net.ipv4.ip_nonlocal_bind=1` in `/etc/sysctl.d/90-dearo.conf`, so the bind succeeds before the address exists and traffic flows once it appears. H-6 (a reboot with no login) proves it; Open question 4 is the fallback.
4. **`dc` on the laptop.** In the home section, `dc` means the three files. The `daybook` user's `~/.bashrc` holds `alias dc='docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml'`, so every Deploy, Rollback and Restore command uses the overlay. An `up` with only the two VPS files would republish 80/443 on every address, the LAN included. The README says so in a warning line, and H-2 and H-3 catch it. The scripts keep their two-file `dc`, because they never run `up`, `run` or `create` (Current evidence).
5. **Network rules on the laptop.** ufw `default deny incoming` plus `ufw allow in on tailscale0 to any port 22 proto tcp`, and no rule for 22 on the LAN: SSH works only over the tailnet, and a lockout is fixed at the laptop's own keyboard. Tailscale's `ts-input` chain runs before ufw and accepts everything on `tailscale0`, so tailnet devices reach every host service, and the ufw rule matters only if Tailscale's firewall rules are off. There is no ufw rule for 80/443, because Docker bypasses ufw and the bind address is the control. Tailscale works through outbound connections and needs no inbound rule. Linux accepts a packet for any local address on any interface, so a LAN host that deliberately routes the Tailscale address to the laptop would still match Docker's DNAT rule; a `DOCKER-USER` rule appended to `/etc/ufw/after.rules` (`-m conntrack --ctstate NEW --ctorigdst <tailscale ip> ! -i tailscale0 -j DROP`) drops it.
6. **Laptop hardening**, in addition to O2:
   - Lid and sleep: `HandleLidSwitch=ignore`, `HandleLidSwitchExternalPower=ignore` and `HandleLidSwitchDocked=ignore` in a drop-in under `/etc/systemd/logind.conf.d/`, and `systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target`.
   - A server install with no desktop session, or the desktop's listeners (CUPS, avahi) disabled, so H-2 holds.
   - Ethernet if the room has a port. Otherwise Wi-Fi that comes up at boot without a login: netplan on Ubuntu Server (the installer's setting already does), or `nmcli connection modify <name> connection.autoconnect yes connection.permissions ''` on a desktop install.
   - Battery charge limited to 80% through TLP (`STOP_CHARGE_THRESH_BAT0=80`) where `/sys/class/power_supply/BAT0/charge_control_end_threshold` exists, because a value written there directly resets at boot. Firmware "power on when AC is connected" where it exists; otherwise someone presses the power button after an outage that outlasts the battery.
   - Full-disk encryption (LUKS, chosen at install), unlocked by the TPM where there is a TPM 2.0, with the passphrase kept as a fallback (Open question 3): clevis (`clevis luks bind -d <dev> tpm2 '{}'` plus `clevis-initramfs`) on Ubuntu, or `systemd-cryptenroll --tpm2-device=auto <dev>` with `tpm2-device=auto` in `/etc/crypttab` where the initramfs is systemd-based.
   - `systemctl enable docker tailscaled`, then `tailscale up --snat-subnet-routes=false` (Current evidence, rate limits). A `systemctl edit tailscaled` drop-in sets `RuntimeDirectoryPreserve=yes`: `tailscaled.service` declares `RuntimeDirectory=tailscale`, so without it systemd deletes and recreates `/run/tailscale` on every restart, and the proxy's mount keeps the deleted directory. Turn off key expiry for this machine in the admin console, or the laptop leaves the tailnet when its key expires (180 days by default) until someone signs in again. `tailscale ip -4` gives `DAYBOOK_TAILSCALE_IP`.
   - O2's 2 GB RAM (or 1 GB plus swap) and UTC time zone apply: the laptop is a dedicated server, not a daily machine.
7. **Runbook mapping.** The home section lists only what differs from "Launch, in order":
   - O1: no domain and no DNS. Create the Tailscale account, turn on MagicDNS and HTTPS Certificates, and pick the machine and tailnet names. Both names are published in public certificate-transparency logs, so neither should identify the owner.
   - O2: as written, plus Behavior 3, 5 and 6, but without the three `ufw allow` lines for 22, 80 and 443 from anywhere.
   - O3: as written, except that `DAYBOOK_ORIGIN` is the `ts.net` origin, `DAYBOOK_TAILSCALE_IP` is added, `DAYBOOK_SIGNUP_ALLOWLIST` holds only the owner's email, both Turnstile keys stay empty, and `DAYBOOK_LEGAL_HOST` and `DAYBOOK_LEGAL_REGION` describe the laptop (for example `the operator, on their own computer`). SMTP is the provider the PC stack already uses, on port 587 (Open question 7).
   - O4: skipped when mail goes out from the provider's own address. SPF, DKIM and DMARC are then the provider's, and AC-18 still checks inbox delivery.
   - Start empty: `dc up -d --build` with the three-file `dc`.
   - O5: no UptimeRobot. The Healthchecks "ops-alert" check covers a dead laptop or kost connection (no ping), a stopped proxy (`cert=unknown`), api errors and the disk. The "backup" and "monthly-patch" checks stay.
   - O6 and O7: as written. O7 copies the dump with `scp` to the `ts.net` name.
   - Deploy, Rollback and Restore: unchanged apart from `dc`. In "Restore production", a lost laptop replaces a lost VPS: remove the old machine from the tailnet first so the new one can take the same name (a different name is a different origin, with O7 step 5's consequences), and set the new `DAYBOOK_TAILSCALE_IP`.
8. **Home gates.** These replace AC-14, AC-15, AC-23 and the host parts of AC-13 and AC-16. The other pre- and post-migration gates apply as written.
   - H-1: `dc config --format json | jq -r '.services.proxy.ports[].host_ip'` prints the Tailscale IP three times, and `.services.proxy.volumes[].target` includes `/var/run/tailscale`, `/data`, `/config` and `/etc/caddy/Caddyfile`; after `sudo systemctl restart tailscaled`, `dc exec proxy ls /var/run/tailscale` still lists `tailscaled.sock`.
   - H-2: on the laptop, `sudo ss -tlnup` shows docker-proxy on 80/tcp, 443/tcp and 443/udp only on the Tailscale IP. Apart from loopback, the only other listeners are sshd 22/tcp, tailscaled's own sockets and the DHCP client.
   - H-3: from the PC on the kost LAN, `Test-NetConnection <laptop LAN IP> -Port 22`, then 80, then 443, each print `TcpTestSucceeded : False`, and with Tailscale disconnected and a host route `route add <tailscale ip> mask 255.255.255.255 <laptop LAN IP>`, `Test-NetConnection <tailscale ip> -Port 443` prints False too (the `DOCKER-USER` drop). From the PC over the tailnet, the AC-17 command run 31 times gives 403 thirty times, then 429, and one POST from the phone (a different tailnet address) still gives 403.
   - H-4: from a tailnet device, `curl -sI https://<ts host>/` shows a valid certificate for the `ts.net` name and `strict-transport-security: max-age=31536000`, and `curl -sI http://<ts host>/` returns 308 to https.
   - H-5: `dc stop proxy` makes the next `ops-alert.sh` run ping `/fail` (`cert=unknown`), and `dc start proxy` clears it. Pulling the laptop's network turns the "ops-alert" check red after its period and grace.
   - H-6: `sudo reboot` with the lid closed and nobody signing in. Within 5 minutes the phone, on mobile data with Tailscale on, gets 200 and exactly `{"ok":true}` from `https://<ts host>/api/health`.
   - H-7: on the phone, on mobile data with Tailscale on: sign in, save an entry, reload and still see it, install the PWA and save the reminder. The reminder arrives with Tailscale off too, because it travels through the browser's push service.
   - H-8: `stat -c %a ~/.restic-password ~/.daybook-backup.env deploy/.env` prints `600` three times, and `sysctl net.ipv4.ip_nonlocal_bind` prints `= 1`.

Edge cases: if `DAYBOOK_TAILSCALE_IP` is unset, `dc config` and `dc up` fail with "set DAYBOOK_TAILSCALE_IP in deploy/.env" before any container changes. If the machine name changes, the origin changes, which signs everyone out and strands drafts and push subscriptions on the old origin (O7 step 5 applies). If the kost connection drops, devices cannot reach Dearo, the PWA shows `offline.html`, and journal saves stay on the device and retry. If Tailscale falls back to its relays (outbound UDP blocked), it gets slower but still works. If a direct path exists between the PC and the laptop on the LAN, Tailscale uses it, and traffic stays encrypted.

## Data model

There is no migration, no sqlc change and no backup format change. `scripts/db-counts.sql` is unchanged.

## API contract

There is no route, status or header change. `DAYBOOK_ORIGIN` is an existing setting with a new value.

## UI

There is no change. `/privacy` and `/terms` show the `DAYBOOK_LEGAL_*` values the owner sets.

## Security and privacy

- Exposure: the proxy is reachable only from devices in the owner's tailnet; the `DOCKER-USER` drop (Behavior 5) covers a LAN host that routes the Tailscale address to the laptop on purpose. Tenants on the LAN and the kost owner see only WireGuard packets, and Tailscale's relays carry encrypted packets when no direct path exists. Tailscale's coordination server learns device names, operating systems and addresses, never the content.
- The socket mount gives the proxy container control of tailscaled's local API, because the container runs as root. A compromised Caddy could change Tailscale settings, for example turn on Funnel. The mount is read-only, which stops Caddy leaving files in the host directory but not using the socket. This is accepted because only the owner's devices can reach Caddy; Open question 2 is the alternative.
- Certificate transparency: the machine and tailnet names become public when the certificate is issued (Behavior 7, O1).
- Theft: the laptop holds the only live copy, so disk encryption (Behavior 6) protects it, and the off-site restic backup is the recovery path.
- The privacy text is unchanged. The `DAYBOOK_LEGAL_*` values describe the laptop, and Tailscale needs no mention while the owner's account is the only one (Open question 5).
- There is no new logging. Rate limits keep one bucket per device (Current evidence).

## Acceptance criteria

- AC-1 (web-unit, `operations.test.ts`): `deploy/compose.home.yaml` defines only the `proxy` service. Its block holds `ports: !override` and exactly the three port lines of Behavior 1 in order (each bound to `${DAYBOOK_TAILSCALE_IP:?set DAYBOOK_TAILSCALE_IP in deploy/.env}`), and the volume line `- /var/run/tailscale:/var/run/tailscale:ro`. The file contains no `0.0.0.0`.
- AC-2 (web-unit, `docs.test.ts`): README has a `## Home server (Tailscale)` section after `## Production server`. It contains the three-file `alias dc=` line from Behavior 4, `DAYBOOK_TAILSCALE_IP`, `net.ipv4.ip_nonlocal_bind=1`, `HandleLidSwitch=ignore`, and H-1 through H-8. The existing VPS pins (`docs.test.ts:42-96`) still pass.
- AC-3 (agent, Docker, `config` only, never `up`): with a scratch env file that sets the prod-required variables and `DAYBOOK_TAILSCALE_IP=100.64.0.1`, `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml --env-file <scratch> config -q` exits 0. `config --format json` shows `host_ip` `100.64.0.1` on all three proxy ports, and proxy volume targets `/var/run/tailscale`, `/data`, `/config` and `/etc/caddy/Caddyfile`. With `DAYBOOK_TAILSCALE_IP` removed, `config -q` fails and its error names `DAYBOOK_TAILSCALE_IP`. If `docker info` fails, AC-3 is reported as unverified.
- AC-4 to AC-11 (owner, on the laptop): H-1 to H-8 (Behavior 8).

## Alternatives considered

- Port forwarding with dynamic DNS: impossible behind three NAT layers and the ISP's private addressing, on a router the owner does not own.
- Cloudflare Tunnel: public, but Cloudflare ends TLS and reads every journal request. It needs `trusted_proxies` with `CF-Connecting-IP`, a DNS-01 or plain-HTTP origin, a domain on Cloudflare, and privacy text naming Cloudflare as a recipient. Lost for an owner-only setup; it is the path if strangers must reach Dearo.
- Tailscale Funnel: a public `ts.net` URL with no domain, but it puts the sign-in page on the internet, and the address reaching Caddy is tailscaled's rather than the visitor's unless Caddy trusts a forwarded header, as with a tunnel. Lost for an owner-only setup.
- A Tailscale sidecar container (`network_mode: service:tailscale`): no published ports at all and no boot race, but it adds an auth-key secret, a state volume, `NET_ADMIN` and `/dev/net/tun`, and a second tailnet node, and the host still needs Tailscale for SSH. Lost on size; it is the second fallback in Open question 4.
- `tailscale cert` files mounted read-only, with a `tls <cert> <key>` Caddyfile line: no socket in the container, but it needs a renewal timer, a Caddy reload and a Caddyfile that differs between VPS and home. Lost on moving parts (Open question 2).
- `tailscale serve` in front of Caddy: TLS would end in tailscaled, Caddy would have to serve plain HTTP (a different site address), and every request would come from tailscaled's address, so all devices would share one rate-limit bucket. Lost.
- Binding to every address with a `DOCKER-USER` iptables rule that drops non-`tailscale0` traffic: works, but the rule lives outside Compose and must be persisted by hand. Lost as the only control; the final review found the bind address alone lets a deliberately routed LAN packet through, so a narrower `DOCKER-USER` drop is kept as a second layer (Behavior 5).
- A bind-address variable in `compose.prod.yaml` instead of a third file: the socket mount still cannot be made conditional, so a third file is needed anyway. Lost.

## Open questions

**Owner's answer (2026-11-27): the defaults below are accepted for all seven questions.**

1. Does the laptop replace the VPS plan or sit beside it? Default: beside it. The VPS runbook stays as written, and the home section lists the differences.
2. Socket mount or `tailscale cert` files? Default: the socket (Behavior 1), accepting the local-API exposure described in Security.
3. Disk encryption: TPM unlock, a passphrase at every boot, or none? Default: LUKS with TPM unlock where the laptop has a TPM 2.0; otherwise a passphrase at boot, accepting that Dearo stays down after a power cut until someone types it.
4. If H-6 fails even with `ip_nonlocal_bind`: a systemd drop-in that orders `docker.service` after `tailscaled.service` and waits for an address on `tailscale0` in `ExecStartPre`, or the sidecar? Default: the drop-in (README Home gates gives it: `After=`/`Wants=tailscaled.service` and an `ExecStartPre=-/usr/bin/timeout 60 …` wait that never blocks Docker for good), with the sidecar as the second fallback.
5. Before anyone else gets access (Tailscale node sharing) or the site goes public, does `/privacy` name Tailscale? Default: yes, in its own spec. It is not needed while the owner's account is the only one.
6. `DAYBOOK_LEGAL_STATUS`: `draft` (banner visible to the owner) or `final`? Default: `draft`, since the owner is the only reader.
7. SMTP: keep the provider the PC stack uses now (Gmail on 587 with an app password, sent from the provider's own address), or set up a domain with Resend or Postmark as in O4? Default: keep the current provider, and skip O4.

## Verification and documentation

Commands: `npm test` (AC-1, AC-2) and `bash scripts/ci.sh`, because the pins live under `apps/`. AC-3 uses `docker compose ... config` with a scratch env file, never `up`; Docker must be running, or AC-3 is reported as unverified.

Owner steps (not agents): everything on the laptop (Behavior 3, 5, 6 and 7), the gates H-1 to H-8, and O7 when moving the data.

Documentation:
- README: one line at the top of "Production server" pointing to the new section, and the new `## Home server (Tailscale)` section between "Production server" and "Google Play". It holds the setup (Behavior 3, 5 and 6), the three-file `dc` alias with the warning (Behavior 4), the runbook mapping (Behavior 7) and the home gates (Behavior 8).
- `docs/codebase/operations.md`, "Production overlay and settings": a sentence on `deploy/compose.home.yaml` (proxy ports only on `DAYBOOK_TAILSCALE_IP`, the tailscaled socket directory for the `ts.net` certificate, and the scripts' two-file `dc` staying valid because they never run `up`). The runbook sentence also names the "Home server (Tailscale)" section.
- `docs/CODEBASE.md`: unchanged. Its operations row already covers `deploy/`.
- `deploy/.env.example`: a commented `DAYBOOK_TAILSCALE_IP=` line, read only by the home overlay.
