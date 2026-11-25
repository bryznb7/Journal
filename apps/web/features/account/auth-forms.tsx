"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useBotCheck } from "./bot-check";
import { useClientValue } from "../../components/use-client-value";
import { AGE_RULE } from "../../lib/brand";
import { cleanCode } from "../../lib/two-factor";

type ApiError = Error & { code?: string };

export async function accountRequest<T = void>(path: string, body: object): Promise<T> {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = response.status === 204 || response.status === 202 ? null : await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result?.error?.message ?? "Please try again.") as ApiError;
    error.code = result?.error?.code;
    throw error;
  }
  return result as T;
}

function returnTo() {
  const supplied = new URLSearchParams(location.search).get("redirect_url");
  if (!supplied) return "/dashboard";
  try {
    const target = new URL(supplied, location.origin);
    return target.origin === location.origin && !["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/verify-email"].some((path) => target.pathname.startsWith(path)) ? target.href : "/dashboard";
  } catch { return "/dashboard"; }
}

export function SignInForm({ siteKey }: { siteKey?: string }) {
  const bot = useBotCheck(siteKey);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [unverified, setUnverified] = useState(false);
  // Set once the API answers bot_check_required (too many failed sign-ins for this email from elsewhere); later sign-ins carry a token.
  const [checkNeeded, setCheckNeeded] = useState(false);
  // Set once the API answers two_factor_required; later sign-ins send the email, password and code together.
  const [codeNeeded, setCodeNeeded] = useState(false);
  const [code, setCode] = useState("");
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (codeNeeded) codeInput.current?.focus(); }, [codeNeeded]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setError(""); setUnverified(false);
    const withCheck = checkNeeded;
    const body: Record<string, string> = { email, password };
    if (withCheck) body.botCheckToken = bot.token;
    if (codeNeeded) body.code = cleanCode(code);
    try { await accountRequest("/api/auth/sign-in", body); location.assign(returnTo()); }
    catch (failure) {
      const problem = failure as ApiError;
      setUnverified(problem.code === "email_unverified");
      if (problem.code === "bot_check_required") setCheckNeeded(true);
      if (problem.code === "two_factor_required") { setCodeNeeded(true); setError(codeNeeded ? problem.message : ""); }
      else setError(problem.message);
      if (problem.code === "invalid_code") setCode("");
      if (withCheck) bot.spent();
      setPending(false);
    }
  }
  async function resend() {
    setPending(true);
    try { await accountRequest("/api/auth/resend-verification", { email, botCheckToken: bot.token }); setError("Verification email sent. Check your inbox."); }
    catch (failure) { setError((failure as Error).message); }
    finally { setPending(false); bot.spent(); }
  }
  return <form className="daybook-auth-form" onSubmit={submit}>
    <h2>Sign in</h2>
    <label>Email<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
    <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
    {codeNeeded && <>
      <label>Authentication code<input ref={codeInput} autoComplete="one-time-code" inputMode="numeric" required maxLength={20} aria-describedby="sign-in-code-hint" value={code} onChange={(event) => setCode(event.target.value)} /></label>
      <p id="sign-in-code-hint">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
    </>}
    {error && <p role="alert">{error}</p>}
    {checkNeeded && bot.widget}
    <button type="submit" className="primary" disabled={pending || (checkNeeded && !bot.ready)}>Sign in</button>
    {unverified && !checkNeeded && bot.widget}
    {unverified && <button type="button" disabled={pending || !bot.ready} onClick={resend}>Resend verification email</button>}
    <p><Link href="/forgot-password">Forgot password?</Link></p>
    <p>New here? <Link href="/sign-up">Create an account</Link></p>
  </form>;
}

export function SignUpForm({ siteKey }: { siteKey?: string }) {
  const bot = useBotCheck(siteKey);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [message, setMessage] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [pending, setPending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const wasSent = useRef(false);
  // Swapping views unmounts the focused control; move focus to the new view so keyboard and screen-reader users land on it.
  useEffect(() => {
    if (sentTo) heading.current?.focus();
    else if (wasSent.current) emailInput.current?.focus();
    wasSent.current = !!sentTo;
  }, [sentTo]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setMessage("");
    try { await accountRequest("/api/auth/register", { name, email, password, ageConfirmed: true, botCheckToken: bot.token }); setSentTo(email.trim()); setPassword(""); }
    catch (failure) { setMessage((failure as Error).message); }
    finally { setPending(false); bot.spent(); }
  }
  // The form is replaced, so a second submit is impossible; name and email stay filled for "Use a different email".
  if (sentTo) return <div className="daybook-auth-form">
    <h2 ref={heading} tabIndex={-1}>Check your email</h2>
    <p role="status" className="auth-notice">We sent a verification link to <strong>{sentTo}</strong>. It lasts 24 hours. Open it and enter your password to finish.</p>
    <p><Link href="/sign-in">Sign in</Link></p>
    <button type="button" className="secondary" onClick={() => setSentTo("")}>Use a different email</button>
  </div>;
  return <form className="daybook-auth-form" onSubmit={submit}>
    <h2>Create account</h2>
    <label>Name<input autoComplete="name" maxLength={80} required value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label>Email<input ref={emailInput} type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
    <label>Password<input type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
    <p>Use at least 12 characters.</p>
    {message && <p role="alert">{message}</p>}
    <label className="auth-check"><input type="checkbox" required checked={ageConfirmed} onChange={(event) => setAgeConfirmed(event.target.checked)} /> {AGE_RULE}</label>
    {bot.widget}
    <button type="submit" className="primary" disabled={pending || !bot.ready}>Create account</button>
    <p>By creating an account you agree to the <Link href="/terms">Terms</Link> and the <Link href="/privacy">Privacy Policy</Link>.</p>
    <p>Already have an account? <Link href="/sign-in">Sign in</Link></p>
  </form>;
}

export function ForgotPasswordForm({ siteKey }: { siteKey?: string }) {
  const bot = useBotCheck(siteKey);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true);
    try { await accountRequest("/api/auth/forgot-password", { email, botCheckToken: bot.token }); setMessage("If this address has an account, a reset link is in its inbox."); }
    catch (failure) { setMessage((failure as Error).message); }
    finally { setPending(false); bot.spent(); }
  }
  return <form className="daybook-auth-form" onSubmit={submit}>
    <h2>Reset password</h2>
    <label>Email<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
    {message && <p role="status">{message}</p>}
    {bot.widget}
    <button type="submit" className="primary" disabled={pending || !bot.ready}>Send reset link</button>
    <p><Link href="/sign-in">Back to sign in</Link></p>
  </form>;
}

export function VerifyEmailForm({ siteKey }: { siteKey?: string }) {
  const bot = useBotCheck(siteKey);
  const started = useRef(false);
  const [message, setMessage] = useState("Verifying your email…");
  // Only verification links can be reissued: resend-verification cannot reissue email-change links.
  const [canResend, setCanResend] = useState(false);
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(false);
  // A sign-up link is not spent on load: the token waits here until the owner types the sign-up password.
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const resendEmail = useRef<HTMLInputElement>(null);
  const expired = useRef(false);
  // Swapping views unmounts the focused control; an expired link moves focus to the resend form (the page-load invalid link does not).
  useEffect(() => {
    if (expired.current && canResend && !token) { expired.current = false; resendEmail.current?.focus(); }
  }, [canResend, token]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const values = new URLSearchParams(location.hash.slice(1));
    const found = values.get("token");
    const purpose = values.get("purpose") ?? "verify";
    history.replaceState(null, "", location.pathname);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fragment is read and removed once, after hydration; the server never sees it
    if (!found) { setMessage("This verification link is invalid."); setCanResend(true); return; }
    if (purpose !== "email") { setToken(found); setMessage(""); return; }
    accountRequest("/api/auth/verify", { token: found, purpose })
      .then(() => setMessage("Email verified. You can sign in now."))
      .catch((error: ApiError) => setMessage(error.message));
  }, []);
  async function verify(event: FormEvent) {
    event.preventDefault(); setPending(true); setProblem("");
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load on purpose: the shell must start with the new session
    try { await accountRequest("/api/auth/verify", { token, purpose: "verify", password }); location.assign("/dashboard"); }
    catch (failure) {
      const error = failure as ApiError;
      if (error.code === "invalid_token") { expired.current = true; setToken(""); setPassword(""); setMessage(error.message); setCanResend(true); }
      else setProblem(error.message);
      setPending(false);
    }
  }
  async function resend(event: FormEvent) {
    event.preventDefault(); setPending(true); setProblem("");
    try { await accountRequest("/api/auth/resend-verification", { email, botCheckToken: bot.token }); setMessage("If that address is waiting for verification, a new link is on its way. It lasts 24 hours."); document.querySelector<HTMLElement>("main h1")?.focus(); }
    catch (failure) { setProblem((failure as Error).message); }
    finally { setPending(false); bot.spent(); }
  }
  return <div className="daybook-auth-form">
    <h2>Verify email</h2>
    {message && <p role="status">{message}</p>}
    {token && <form onSubmit={verify}>
      <p>Enter the password you chose when you signed up.</p>
      <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {problem && <p role="alert">{problem}</p>}
      <button type="submit" className="primary" disabled={pending}>Verify and sign in</button>
    </form>}
    {canResend && <form onSubmit={resend}>
      <p>Enter your email to get a new link.</p>
      <label>Email<input ref={resendEmail} type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      {problem && <p role="alert">{problem}</p>}
      {bot.widget}
      <button type="submit" className="primary" disabled={pending || !bot.ready}>Send a new link</button>
    </form>}
    <p><Link href="/sign-in">Sign in</Link></p>
  </div>;
}

export function ResetPasswordForm() {
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  // null until hydrated, since the server never sees the fragment; kept once used, because success removes it from the URL.
  const fragmentToken = useClientValue<string | null>(() => new URLSearchParams(location.hash.slice(1)).get("token") ?? "", null);
  const [usedToken, setUsedToken] = useState<string | null>(null);
  const token = usedToken ?? fragmentToken;
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true);
    try { await accountRequest("/api/auth/reset-password", { token, password }); setUsedToken(token); history.replaceState(null, "", location.pathname); setMessage("Password updated. Sign in with your new password."); }
    catch (failure) { setMessage((failure as Error).message); }
    finally { setPending(false); }
  }
  return <form className="daybook-auth-form" onSubmit={submit}>
    <h2>Choose a new password</h2>
    {token === "" && <p role="alert">This reset link is invalid.</p>}
    <label>New password<input type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
    {message && <p role="status">{message}</p>}
    <button type="submit" className="primary" disabled={pending || !token}>Update password</button>
    <p><Link href="/sign-in">Back to sign in</Link></p>
  </form>;
}
