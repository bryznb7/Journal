import { OLD_SESSION_COOKIE } from "./old-names";

export function hasSessionCookie(cookies: { has(name: string): boolean }): boolean {
  return cookies.has("nowment_session") || cookies.has(OLD_SESSION_COOKIE);
}
