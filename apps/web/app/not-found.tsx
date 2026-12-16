import { cookies } from "next/headers";
import { LazyNotFound } from "../features/not-found/lazy-not-found";

export default async function NotFound() {
  const signedIn = (await cookies()).has("daybook_session");
  return <>
    <title>Page not found – Nowment</title>
    <LazyNotFound signedIn={signedIn} />
  </>;
}
