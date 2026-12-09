import { NextResponse, type NextRequest } from "next/server";
import { invalidRouteParam } from "./lib/route-params";

export function proxy(request: NextRequest) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const scriptSrc = `'self' 'nonce-${nonce}' https://challenges.cloudflare.com${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`;
  const csp = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "frame-src https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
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
  const missing = invalidRouteParam(request.nextUrl.pathname) && !request.headers.has("rsc");
  const response = NextResponse.next({ request: { headers }, status: missing ? 404 : undefined });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=(self), payment=(), usb=()");
  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|fonts/|screenshots/|icon-192\.png|icon-512\.png|icon\.svg|apple-icon\.png|manifest\.webmanifest|offline\.html|offline-theme\.js|offline\.js|sw\.js).*)"]
};
