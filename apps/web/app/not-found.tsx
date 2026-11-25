import { cookies } from "next/headers";
import Link from "next/link";
import { AuthPage } from "../features/account/auth-page";

// The cookie is only a hint, as on `/`. Unknown URLs get HTTP 404; notFound() from the signed-in routes renders this page with status 200 (observed on the live stack).
export default async function NotFound() {
  const signedIn = (await cookies()).has("daybook_session");
  return <>
    <title>Page not found – Dearo</title>
    <AuthPage title="Page not found.">
      <div className="daybook-auth-form">
        <h2>Nothing here</h2>
        <p>This page doesn’t exist or has moved.</p>
        <p><Link className="button-link" href="/">Back to home</Link></p>
        {signedIn && <p><Link className="button-link" href="/dashboard">Go to dashboard</Link></p>}
      </div>
    </AuthPage>
  </>;
}
