import { cookies } from "next/headers";
import { LandingPage } from "../features/landing/landing-page";
import { LegacyHashRedirect } from "../features/landing/legacy-hash-redirect";
import { StandaloneRedirect } from "../features/landing/standalone-redirect";

export const metadata = { description: "A private daily journal with memories, thoughts and goals." };

export default async function Home() {
  if ((await cookies()).has("daybook_session")) {
    return <><LegacyHashRedirect fallback="/dashboard" /><p className="opening-status" role="status">Opening Nowment…</p></>;
  }
  return <><LegacyHashRedirect fallback={null} /><StandaloneRedirect /><LandingPage /></>;
}
