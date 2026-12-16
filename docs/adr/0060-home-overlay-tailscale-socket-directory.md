# 0060. The home overlay mounts tailscaled's runtime directory read-only, not its socket file

Status: Retired 2026-12-17: the home-server setup and its deploys were removed, so the files and README sections named below no longer exist.
Recorded: 2026-12-02, from code comments.

## Context

On the home server Caddy gets the `*.ts.net` certificate by talking to tailscaled over its socket in `/var/run/tailscale`.
tailscaled recreates that socket when it restarts, and a bind mount of the single socket file keeps pointing at the old one, so Caddy would lose tailscaled after any restart.
Caddy only connects to the socket and has no reason to write anything into the host directory.

## Decision

`deploy/compose.home.yaml` mounts the host's `/var/run/tailscale` directory, not the socket file, into the proxy, read-only (`/var/run/tailscale:/var/run/tailscale:ro`).
README "Home server (Tailscale)", Home setup, keeps that directory across tailscaled restarts with `RuntimeDirectoryPreserve=yes`, so the mount stays valid.

## Consequences

Mounting `/var/run/tailscale/tailscaled.sock` directly works until the first tailscaled restart and then fails silently.
Dropping `RuntimeDirectoryPreserve=yes` from the runbook lets systemd remove the directory on restart, which breaks the mount the same way.
Dropping `:ro` lets the proxy container leave files in a host directory that tailscaled owns.

## Code

- `deploy/compose.home.yaml`: the proxy's `volumes`
- `apps/web/test/operations.test.ts`: "home overlay publishes the proxy only on the Tailscale address"
- `apps/web/test/docs.test.ts`: the README home-server runbook check, which requires `RuntimeDirectoryPreserve=yes`
