import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  // No strict-dynamic: Turnstile's runtime script is allowed by host, and strict-dynamic would ignore that host list.
  const scriptSrc = `'self' 'nonce-${nonce}' https://challenges.cloudflare.com${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`;
  const csp = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "frame-src https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'"
  ].join("; ");

  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

// Real static files and the API keep Caddy's default CSP; any other path, dotted or not, is a page (an unknown one
// renders the dynamic not-found.tsx) and needs the nonce. A new public/ file must be added here (proxy.test.ts walks
// public/ and fails otherwise). Do not use a generic dot exclusion: /index.html and /foo.txt are pages.
// Next reads config statically, so the matcher must stay a string literal.
export const config = {
  matcher: ["/((?!api|_next/static|_next/image|fonts/|screenshots/|icon-192\.png|icon-512\.png|icon\.svg|apple-icon\.png|manifest\.webmanifest|offline\.html|offline-theme\.js|offline\.js|sw\.js|theme-bootstrap\.js).*)"]
};
