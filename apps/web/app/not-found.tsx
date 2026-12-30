import { cookies } from "next/headers";
import { LazyNotFound } from "../features/not-found/lazy-not-found";
import { hasSessionCookie } from "../lib/session-cookie";

export default async function NotFound() {
  const signedIn = hasSessionCookie(await cookies());
  return <>
    <title>Page not found – Nowment</title>
    <LazyNotFound signedIn={signedIn} />
  </>;
}
