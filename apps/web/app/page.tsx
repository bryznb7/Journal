import { cookies } from "next/headers";
import { connection } from "next/server";
import { LandingPage } from "../features/landing/landing-page";
import { LegacyHashRedirect } from "../features/landing/legacy-hash-redirect";
import { noticeText, SiteNotice } from "../features/landing/site-notice";
import { StandaloneRedirect } from "../features/landing/standalone-redirect";
import { hasSessionCookie } from "../lib/session-cookie";

export const metadata = { description: "A private daily journal with memories, thoughts and goals." };

export default async function Home() {
  await connection();
  if (hasSessionCookie(await cookies())) {
    return <><LegacyHashRedirect fallback="/dashboard" /><p className="opening-status" role="status">Opening Nowment…</p></>;
  }
  return <><LegacyHashRedirect fallback={null} /><StandaloneRedirect /><SiteNotice text={noticeText(process.env.NOWMENT_NOTICE)} /><LandingPage /></>;
}
