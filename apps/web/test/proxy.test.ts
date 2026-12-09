import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config, proxy } from "../proxy";

const POLICY = (nonce: string, dev = false) =>
  `default-src 'self'; script-src 'self' 'nonce-${nonce}' https://challenges.cloudflare.com${dev ? " 'unsafe-eval'" : ""}; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'; object-src 'none'`;

function nonceOf(policy: string | null) {
  return /'nonce-([A-Za-z0-9+/=]+)'/.exec(policy ?? "")?.[1] ?? "";
}

test("AC-10 each request gets its own nonce, on the request and the response", () => {
  const nonces = [0, 1].map(() => {
    const response = proxy(new NextRequest("http://localhost/"));
    const policy = response.headers.get("content-security-policy");
    const nonce = nonceOf(policy);
    assert.ok(nonce);
    assert.equal(response.headers.get("x-middleware-request-x-nonce"), nonce);
    assert.equal(response.headers.get("x-middleware-request-content-security-policy"), policy);
    return nonce;
  });
  assert.notEqual(nonces[0], nonces[1]);
});

test("AC-10 the policy is the spec string; unsafe-eval only in development", () => {
  const policy = proxy(new NextRequest("http://localhost/")).headers.get("content-security-policy") ?? "";
  assert.equal(policy, POLICY(nonceOf(policy)));
  const scriptSrc = /script-src ([^;]*)/.exec(policy)?.[1] ?? "";
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  assert.ok(!policy.includes("strict-dynamic"));
  assert.ok(!policy.includes("'unsafe-eval'"));
  const before = process.env.NODE_ENV;
  (process.env as Record<string, string | undefined>).NODE_ENV = "development";
  try {
    const dev = proxy(new NextRequest("http://localhost/")).headers.get("content-security-policy") ?? "";
    assert.equal(dev, POLICY(nonceOf(dev), true));
    assert.ok(/script-src [^;]*'unsafe-eval'/.test(dev));
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = before;
  }
});

function publicFiles(): string[] {
  const root = fileURLToPath(new URL("../public/", import.meta.url));
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => "/" + relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"));
}

test("AC-10 the matcher skips the API and every real static file, not unknown dotted paths", () => {
  const skipped = ["/api/x", "/_next/static/a.js", "/_next/image", "/offline.js", "/offline-theme.js", "/icon.svg", "/apple-icon.png", "/manifest.webmanifest", ...publicFiles()];
  assert.ok(skipped.includes("/sw.js") && skipped.some((path) => path.startsWith("/fonts/")) && skipped.some((path) => path.startsWith("/screenshots/")));
  for (const path of skipped) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url: `http://localhost${path}` }), false, path);
  }
  for (const path of ["/", "/dashboard", "/index.html", "/foo.txt"]) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url: `http://localhost${path}` }), true, path);
  }
});

test("an invalid signed-in route param answers 404 before the shell streams; client navigations keep 200", () => {
  for (const path of ["/journal/2026-13-45", "/journal/not-a-date", "/year/12", "/year/abcd", "/thoughts/abc", "/thoughts/0", "/thoughts/%E0%A4%A"]) {
    const response = proxy(new NextRequest(`http://localhost${path}`));
    assert.equal(response.status, 404, path);
    assert.ok(nonceOf(response.headers.get("content-security-policy")), path);
    assert.ok(response.headers.get("x-middleware-next"), path);
  }
  for (const path of ["/journal/2026-12-08", "/journal/2024-02-29", "/year/2026", "/thoughts/12", "/thoughts/%31", "/thoughts/new", "/journal", "/dashboard", "/", "/no-such-page", "/journal/2026-12-08/extra"]) {
    assert.equal(proxy(new NextRequest(`http://localhost${path}`)).status, 200, path);
  }
  assert.equal(proxy(new NextRequest("http://localhost/journal/2026-13-45", { headers: { rsc: "1" } })).status, 200);
});

test("pages allow the microphone and location for this site only, and no camera", () => {
  const response = proxy(new NextRequest("http://localhost/"));
  assert.equal(response.headers.get("permissions-policy"), "camera=(), microphone=(self), geolocation=(self), payment=(), usb=()");
});
