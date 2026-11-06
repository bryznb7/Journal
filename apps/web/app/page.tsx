import { cookies } from "next/headers";
import { LandingPage } from "../features/landing/landing-page";
import { LegacyHashRedirect } from "../features/landing/legacy-hash-redirect";
import { StandaloneRedirect } from "../features/landing/standalone-redirect";

export const metadata = { description: "A private daily journal with memories, thoughts and a wishlist." };

// The cookie is only a hint: a stale one still reaches /dashboard, whose API 401 sends the visitor to sign-in.
export default async function Home() {
  if ((await cookies()).has("daybook_session")) {
    return <><LegacyHashRedirect fallback="/dashboard" /><p className="opening-status" role="status">Opening Daybook…</p></>;
  }
  return <><LegacyHashRedirect fallback={null} /><StandaloneRedirect /><LandingPage /></>;
}
