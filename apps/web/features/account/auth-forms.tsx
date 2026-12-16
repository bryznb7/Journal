"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type FormEventHandler, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { useBotCheck } from "./bot-check";
import { icons } from "../../components/icons";
import { useClientValue } from "../../components/use-client-value";
import { AGE_RULE } from "../../lib/brand";
import { fullPageLoad } from "../../lib/full-page-load";
import { localDateString, longDay } from "../../lib/dates";
import { cleanCode } from "../../lib/two-factor";
import { usePasskeySignIn } from "./passkey-sign-in";
import { RecoveryKeySetup } from "./journal-lock";
import { deriveSecrets, parseRecoveryKey, recoveryWrapKey, unwrapJournalKey, wrapJournalKey } from "../../lib/crypto";
import { postJSON, sendPassword, unlockWithWrapKey, type SignedIn } from "../../lib/journal-keys";
import styles from "./auth-forms.module.css";

type ApiError = Error & { code?: string };

const accountRequest = <T = void>(path: string, body: object) => postJSON<T>(path, body);

async function finishSignIn(answer: SignedIn, wrapKey: CryptoKey, onSetup: (answer: SignedIn) => void, next: () => void) {
  if (answer.encryption === "none") { onSetup(answer); return; }
  if (answer.keys) await unlockWithWrapKey(Number(answer.id), answer.keys.password, wrapKey).catch(() => {});
  next();
}

function returnTo() {
  const supplied = new URLSearchParams(location.search).get("redirect_url");
  if (!supplied) return "/dashboard";
  try {
    const target = new URL(supplied, location.origin);
    return target.origin === location.origin && !["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/verify-email"].some((path) => target.pathname.startsWith(path)) ? target.href : "/dashboard";
  } catch { return "/dashboard"; }
}

const SIGN_IN_WORDS: Record<string, string> = {
  invalid_credentials: "That email and password don’t match.",
};

const SIGN_UP_WORDS: Record<string, string> = {
  signup_closed: "This Nowment is invite-only and that address isn’t on its list. Ask the person who runs it to add you.",
  email_in_use: "That email already has an account. Sign in, or reset your password if you’ve forgotten it.",
};

const WEAK_PASSWORD = "Use at least 12 characters for your password.";

function calm(problem: ApiError, words: Record<string, string>) {
  return (problem.code && words[problem.code]) || problem.message;
}

function joinIds(...ids: (string | false | undefined)[]) {
  return ids.filter(Boolean).join(" ") || undefined;
}

function weakPassword(onWeak: () => void): FormEventHandler<HTMLInputElement> {
  return (event) => {
    if (!event.currentTarget.validity.tooShort) return;
    event.preventDefault();
    onWeak();
    event.currentTarget.focus();
  };
}

function AuthDate() {
  const label = useClientValue(() => longDay(localDateString(), localDateString()), "");
  return <p className={styles.date} aria-hidden="true">{label && <><span className={styles.dot} />{label}</>}</p>;
}

export function AuthHead({ title, lede, date = true, headingRef }: { title: string; lede?: ReactNode; date?: boolean; headingRef?: Ref<HTMLHeadingElement> }) {
  return <div className={styles.head}>
    {date && <AuthDate />}
    <h1 id="auth-title" ref={headingRef} tabIndex={-1} className={styles.title}>{title}</h1>
    {lede && <p className={styles.lede}>{lede}</p>}
  </div>;
}

export function FormError({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} role="alert" className={styles.alert}>{icons.alert}<span>{children}</span></p>;
}

function EmailField({ id, autoComplete, value, onChange, inputRef, invalid, errorId }: {
  id: string; autoComplete: "username" | "username webauthn" | "email"; value: string; onChange: (value: string) => void;
  inputRef?: Ref<HTMLInputElement>; invalid?: boolean; errorId?: string;
}) {
  return <div className="field">
    <label htmlFor={id}>Email</label>
    <input ref={inputRef} id={id} type="email" autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} required
      aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
      className={styles.input} value={value} onChange={(event) => onChange(event.target.value)} />
  </div>;
}

export function PasswordField({ id, label = "Password", autoComplete, value, onChange, inputRef, hint, minLength, invalid, errorId, onInvalid }: {
  id: string; label?: string; autoComplete: "current-password" | "new-password"; value: string; onChange: (value: string) => void;
  inputRef?: Ref<HTMLInputElement>; hint?: string; minLength?: number; invalid?: boolean; errorId?: string; onInvalid?: FormEventHandler<HTMLInputElement>;
}) {
  const [shown, setShown] = useState(false);
  const hintId = `${id}-hint`;
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className={styles.secret}>
      <input ref={inputRef} id={id} type={shown ? "text" : "password"} autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} required minLength={minLength}
        aria-invalid={invalid || undefined} aria-describedby={joinIds(hint && hintId, invalid && errorId)}
        className={`${styles.input} ${styles.secretInput}`} value={value} onChange={(event) => onChange(event.target.value)} onInvalid={onInvalid} />
      <button type="button" className={styles.reveal} aria-pressed={shown} aria-controls={id} onClick={() => setShown(!shown)}>
        {shown ? "Hide" : "Show"}<span className="visually-hidden"> password</span>
      </button>
    </div>
    {hint && <p id={hintId} className="field-hint">{hint}</p>}
  </div>;
}

function SwitchLine({ lead, href, children }: { lead?: string; href: string; children: ReactNode }) {
  return <p className={styles.switch}>{lead && <span>{lead}</span>}<Link href={href} className={styles.switchLink}>{children}</Link></p>;
}

export function SignInForm({ siteKey }: { siteKey?: string }) {
  const bot = useBotCheck(siteKey);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [invalid, setInvalid] = useState<"" | "credentials" | "code">("");
  const [pending, setPending] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const [checkNeeded, setCheckNeeded] = useState(false);
  const [codeNeeded, setCodeNeeded] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<SignedIn | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (codeNeeded) codeInput.current?.focus(); }, [codeNeeded]);
  const passkeyButton = useRef<HTMLButtonElement>(null);
  const passkey = usePasskeySignIn(passkeyButton, () => location.assign(returnTo()), (message) => flushSync(() => {
    setError(message); setInvalid(""); setNotice(""); setUnverified(false);
  }));
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setError(""); setNotice(""); setUnverified(false);
    const withCheck = checkNeeded;
    const body: Record<string, string> = { email };
    if (withCheck) body.botCheckToken = bot.token;
    if (codeNeeded) body.code = cleanCode(code);
    try {
      const { answer, wrapKey } = await sendPassword<SignedIn>("/api/auth/sign-in", email, password, body);
      await finishSignIn(answer, wrapKey, setSetup, () => location.assign(returnTo()));
    }
    catch (failure) {
      const problem = failure as ApiError;
      flushSync(() => {
        setUnverified(problem.code === "email_unverified");
        if (problem.code === "bot_check_required") setCheckNeeded(true);
        if (problem.code === "two_factor_required") { setCodeNeeded(true); setError(codeNeeded ? problem.message : ""); }
        else setError(calm(problem, SIGN_IN_WORDS));
        if (problem.code === "invalid_code") setCode("");
        if (problem.code === "invalid_credentials") { setCodeNeeded(false); setRecovery(false); setCode(""); setPassword(""); }
        setInvalid(problem.code === "invalid_credentials" ? "credentials" : problem.code === "invalid_code" ? "code" : "");
        setPending(false);
      });
      if (withCheck) bot.spent();
      if (problem.code === "invalid_credentials") passwordInput.current?.focus();
      if (problem.code === "invalid_code") codeInput.current?.focus();
    }
  }
  async function resend() {
    setPending(true); setError(""); setNotice("");
    try { await accountRequest("/api/auth/resend-verification", { email, botCheckToken: bot.token }); setNotice("Verification email sent. Check your inbox."); }
    catch (failure) { setError((failure as Error).message); }
    finally { setPending(false); bot.spent(); }
  }
  function leaveCode(target: "email" | "password") {
    flushSync(() => { setCodeNeeded(false); setRecovery(false); setCode(""); setError(""); setInvalid(""); });
    (target === "email" ? emailInput : passwordInput).current?.focus();
  }
  function switchCode() {
    flushSync(() => { setRecovery(!recovery); setCode(""); setError(""); setInvalid(""); });
    codeInput.current?.focus();
  }
  const codeInvalid = invalid === "code" && !!error;
  const credentialsInvalid = invalid === "credentials" && !!error;
  if (setup) return <RecoveryKeySetup email={setup.email} userId={Number(setup.id)} password={password} onDone={() => location.assign(returnTo())} />;
  return <>
    {codeNeeded && <button type="button" className={`plain ${styles.back}`} onClick={() => leaveCode("password")}>{icons.left}Back</button>}
    {codeNeeded
      ? <AuthHead title="Enter your code" date={false} lede={<span className={styles.signingAs}>
          <span>Signing in as <strong>{email}</strong></span>
          <span aria-hidden="true">·</span>
          <button type="button" className={styles.change} onClick={() => leaveCode("email")}>Change<span className="visually-hidden"> email</span></button>
        </span>} />
      : <AuthHead title="Welcome back" lede="Your journal, thoughts and plans are here when you are." />}
    <form className={styles.form} onSubmit={submit} aria-labelledby="auth-title">
      <div className={styles.group} hidden={codeNeeded}>
        <EmailField id="sign-in-email" autoComplete="username webauthn" value={email} onChange={setEmail} inputRef={emailInput} invalid={credentialsInvalid} errorId="sign-in-error" />
        <div className={styles.passwordGroup}>
          <PasswordField id="sign-in-password" autoComplete="current-password" value={password} onChange={setPassword} inputRef={passwordInput} invalid={credentialsInvalid} errorId="sign-in-error" />
          <Link href="/forgot-password" className={styles.forgot}>Forgot your password?</Link>
        </div>
      </div>
      {codeNeeded && <div className="field">
        {recovery ? <>
          <label htmlFor="sign-in-recovery">Recovery code</label>
          <input ref={codeInput} id="sign-in-recovery" autoComplete="off" inputMode="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={20}
            aria-invalid={codeInvalid || undefined} aria-describedby={joinIds("sign-in-code-hint", codeInvalid && "sign-in-error")}
            className={`${styles.input} ${styles.recoveryInput}`} value={code} onChange={(event) => setCode(event.target.value)} />
          <p id="sign-in-code-hint" className="field-hint">Enter one of the recovery codes you saved when you turned on two-factor sign-in.</p>
        </> : <>
          <label htmlFor="sign-in-code">Authentication code</label>
          <input ref={codeInput} id="sign-in-code" autoComplete="one-time-code" inputMode="numeric" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={20}
            aria-invalid={codeInvalid || undefined} aria-describedby={joinIds("sign-in-code-hint", codeInvalid && "sign-in-error")}
            className={`${styles.input} ${styles.codeInput}`} value={code} onChange={(event) => setCode(event.target.value)} />
          <p id="sign-in-code-hint" className="field-hint">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
        </>}
      </div>}
      {error && <FormError id="sign-in-error">{error}</FormError>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {checkNeeded && bot.widget}
      <button type="submit" className="primary" disabled={pending || passkey.pending || (checkNeeded && !bot.ready)}>Sign in</button>
      {passkey.ready && !codeNeeded && <button ref={passkeyButton} type="button" className="secondary" disabled={pending || passkey.pending} onClick={passkey.signIn}>
        {passkey.pending ? "Waiting for your passkey…" : "Sign in with a passkey"}
      </button>}
      {unverified && !checkNeeded && bot.widget}
      {unverified && <button type="button" className="secondary" disabled={pending || !bot.ready} onClick={resend}>Resend verification email</button>}
      {codeNeeded && <button type="button" className={`plain ${styles.quiet}`} onClick={switchCode}>{recovery ? "Use your authenticator app" : "Use a recovery code"}</button>}
    </form>
    {!codeNeeded && <SwitchLine lead="New here?" href="/sign-up">Create an account</SwitchLine>}
  </>;
}

export function SignUpForm({ siteKey }: { siteKey?: string }) {
  const bot = useBotCheck(siteKey);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [message, setMessage] = useState("");
  const [invalid, setInvalid] = useState<"" | "email" | "password">("");
  const [inviteOnly, setInviteOnly] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [pending, setPending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const wasSent = useRef(false);
  useEffect(() => {
    if (sentTo) heading.current?.focus();
    else if (wasSent.current) emailInput.current?.focus();
    wasSent.current = !!sentTo;
  }, [sentTo]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setMessage(""); setInvalid("");
    try {
      const { authSecret } = await deriveSecrets(email, password);
      await accountRequest("/api/auth/register", { name, email, password: authSecret, ageConfirmed: true, botCheckToken: bot.token });
      setSentTo(email.trim()); setPassword("");
    }
    catch (failure) {
      const problem = failure as ApiError;
      setMessage(calm(problem, SIGN_UP_WORDS));
      if (problem.code === "signup_closed") setInviteOnly(true);
      if (problem.code === "signup_closed" || problem.code === "email_in_use") setInvalid("email");
    }
    finally { setPending(false); bot.spent(); }
  }
  if (sentTo) return <>
    <AuthHead title="Check your email" date={false} headingRef={heading} />
    <p role="status" className={styles.lede}>We sent a verification link to <strong className={styles.address}>{sentTo}</strong>. It lasts 24 hours. Open it and enter your password to finish.</p>
    <div className={styles.actions}>
      <button type="button" className="secondary" onClick={() => setSentTo("")}>Use a different email</button>
    </div>
    <SwitchLine lead="Already verified?" href="/sign-in">Sign in</SwitchLine>
  </>;
  return <>
    <AuthHead title="Create your Nowment" lede="What you write stays private to you." />
    {inviteOnly && <p className={styles.allowlist}>Sign up with the email address the person who runs this Nowment added for you.</p>}
    <form className={styles.form} onSubmit={submit} aria-labelledby="auth-title">
      <div className="field">
        <label htmlFor="sign-up-name">Display name</label>
        <input id="sign-up-name" autoComplete="nickname" maxLength={80} required className={styles.input} value={name} onChange={(event) => setName(event.target.value)} />
      </div>
      <EmailField id="sign-up-email" autoComplete="email" value={email} onChange={setEmail} inputRef={emailInput} invalid={invalid === "email" && !!message} errorId="sign-up-error" />
      <PasswordField id="sign-up-password" autoComplete="new-password" minLength={12} hint="Use at least 12 characters." value={password} onChange={setPassword}
        invalid={invalid === "password" && !!message} errorId="sign-up-error" onInvalid={weakPassword(() => { setMessage(WEAK_PASSWORD); setInvalid("password"); })} />
      <label className={styles.check}><input type="checkbox" required checked={ageConfirmed} onChange={(event) => setAgeConfirmed(event.target.checked)} /><span>{AGE_RULE}</span></label>
      {message && <FormError id="sign-up-error">{message}</FormError>}
      {bot.widget}
      <button type="submit" className="primary" disabled={pending || !bot.ready}>Create account</button>
      <p className={styles.terms}>By creating an account you agree to the <Link href="/terms" className={styles.inlineLink}>Terms</Link> and the <Link href="/privacy" className={styles.inlineLink}>Privacy Policy</Link>.</p>
    </form>
    <SwitchLine lead="Already have an account?" href="/sign-in">Sign in</SwitchLine>
  </>;
}

export function ForgotPasswordForm({ siteKey }: { siteKey?: string }) {
  const bot = useBotCheck(siteKey);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setMessage(""); setError("");
    try { await accountRequest("/api/auth/forgot-password", { email, botCheckToken: bot.token }); setMessage("If this address has an account, a reset link is in its inbox."); }
    catch (failure) { setError((failure as Error).message); }
    finally { setPending(false); bot.spent(); }
  }
  return <>
    <AuthHead title="Reset your password" lede="Enter the email you sign in with, and we’ll send you a link to choose a new password." />
    <form className={styles.form} onSubmit={submit} aria-labelledby="auth-title">
      <EmailField id="forgot-email" autoComplete="email" value={email} onChange={setEmail} />
      {error && <FormError id="forgot-error">{error}</FormError>}
      {message && <p role="status" className={styles.notice}>{message}</p>}
      {bot.widget}
      <button type="submit" className="primary" disabled={pending || !bot.ready}>Send reset link</button>
    </form>
    <SwitchLine href="/sign-in">Back to sign in</SwitchLine>
  </>;
}

export function readVerifyLink(fragment: string): { token: string; emailToken: string; email: string } {
  const values = new URLSearchParams(fragment.slice(1));
  const token = values.get("token") ?? "";
  return values.get("purpose") === "email" ? { token: "", emailToken: token, email: "" } : { token, emailToken: "", email: values.get("email") ?? "" };
}

const readFragment = () => location.hash;

export function VerifyEmailForm({ siteKey }: { siteKey?: string }) {
  const bot = useBotCheck(siteKey);
  const started = useRef(false);
  const fragment = useClientValue<string | null>(readFragment, null);
  const [emailToken, setEmailToken] = useState<string | null>(null);
  const [message, setMessage] = useState("Verifying your email…");
  const [canResend, setCanResend] = useState(false);
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(false);
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [account, setAccount] = useState("");
  const [linkHasEmail, setLinkHasEmail] = useState(false);
  const [setup, setSetup] = useState<SignedIn | null>(null);
  const resendEmail = useRef<HTMLInputElement>(null);
  const expired = useRef(false);
  if (emailToken === null && fragment !== null) {
    const link = readVerifyLink(fragment);
    setEmailToken(link.emailToken);
    if (link.token) { setToken(link.token); setMessage(""); setAccount(link.email); setLinkHasEmail(!!link.email); }
    else if (!link.emailToken) { setMessage("This verification link is invalid."); setCanResend(true); }
  }
  useEffect(() => {
    if (expired.current && canResend && !token) { expired.current = false; resendEmail.current?.focus(); }
  }, [canResend, token]);
  useEffect(() => {
    if (emailToken === null) return;
    history.replaceState(null, "", location.pathname);
    if (!emailToken || started.current) return;
    started.current = true;
    accountRequest("/api/auth/verify", { token: emailToken, purpose: "email" })
      .then(() => setMessage("Email verified. You can sign in now."))
      .catch((error: ApiError) => setMessage(error.message));
  }, [emailToken]);
  async function verify(event: FormEvent) {
    event.preventDefault(); setPending(true); setProblem("");
    try {
      const { answer, wrapKey } = await sendPassword<SignedIn>("/api/auth/verify", account, password, { token, purpose: "verify" });
      await finishSignIn(answer, wrapKey, setSetup, () => fullPageLoad("/dashboard"));
    }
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
  if (setup) return <RecoveryKeySetup email={setup.email} userId={Number(setup.id)} password={password} onDone={() => fullPageLoad("/dashboard")} />;
  return <>
    <AuthHead title="Confirm your email" />
    {message && <p role="status" className={styles.notice}>{message}</p>}
    {token && <form className={styles.form} onSubmit={verify} aria-labelledby="auth-title">
      <p className={styles.formLede}>{linkHasEmail ? "Enter the password you chose when you signed up." : "Enter the email and password you signed up with."}</p>
      {!linkHasEmail && <EmailField id="verify-email" autoComplete="username" value={account} onChange={setAccount} />}
      <PasswordField id="verify-password" autoComplete="current-password" value={password} onChange={setPassword} invalid={!!problem} errorId="verify-error" />
      {problem && <FormError id="verify-error">{problem}</FormError>}
      <button type="submit" className="primary" disabled={pending}>Verify and sign in</button>
    </form>}
    {canResend && <form className={styles.form} onSubmit={resend} aria-labelledby="auth-title">
      <p className={styles.formLede}>Enter your email to get a new link.</p>
      <EmailField id="verify-resend-email"autoComplete="email" value={email} onChange={setEmail} inputRef={resendEmail} />
      {problem && <FormError id="verify-error">{problem}</FormError>}
      {bot.widget}
      <button type="submit" className="primary" disabled={pending || !bot.ready}>Send a new link</button>
    </form>}
    <SwitchLine lead="Already confirmed?" href="/sign-in">Sign in</SwitchLine>
  </>;
}

const ERASE_PHRASE = "erase my journal";

export function ResetPasswordForm() {
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [link, setLink] = useState<{ email: string; recovery: string | null } | null>(null);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [recoveryText, setRecoveryText] = useState("");
  const [phrase, setPhrase] = useState("");
  const fragmentToken = useClientValue<string | null>(() => new URLSearchParams(location.hash.slice(1)).get("token") ?? "", null);
  const [usedToken, setUsedToken] = useState<string | null>(null);
  const token = usedToken ?? fragmentToken;
  const problem = token === "" ? "This reset link is invalid." : error;
  useEffect(() => {
    if (!token || usedToken) return;
    let live = true;
    accountRequest<{ email: string; recovery: string | null }>("/api/auth/reset-password/key", { token })
      .then((answer) => { if (live) setLink(answer); })
      .catch((failure: Error) => { if (live) setError(failure.message); });
    return () => { live = false; };
  }, [token, usedToken]);
  const protectedJournal = !!link?.recovery;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!link) return;
    setMessage(""); setError("");
    if (protectedJournal && hasKey === null) { setError("Choose whether you have your recovery key."); return; }
    if (protectedJournal && hasKey === false && phrase.trim().toLowerCase() !== ERASE_PHRASE) { setError(`Type “${ERASE_PHRASE}” to start again with an empty journal.`); return; }
    let raw: Uint8Array | null = null;
    if (protectedJournal && hasKey) {
      const recovery = parseRecoveryKey(recoveryText);
      if (!recovery) { setError("That recovery key is not complete. Check each group and try again."); return; }
      try { raw = await unwrapJournalKey(link.recovery!, await recoveryWrapKey(recovery)); }
      catch { setError("That recovery key does not match this account."); return; }
    }
    setPending(true);
    try {
      const { authSecret, wrapKey } = await deriveSecrets(link.email, password);
      const body: Record<string, unknown> = { token, password: authSecret };
      if (raw) body.keys = { password: await wrapJournalKey(raw, wrapKey) };
      if (protectedJournal && hasKey === false) body.erase = true;
      await accountRequest("/api/auth/reset-password", body);
      setUsedToken(token); history.replaceState(null, "", location.pathname);
      setMessage(protectedJournal && hasKey === false ? "Password updated and your journal was erased. Sign in with your new password to start again." : "Password updated. Sign in with your new password.");
    }
    catch (failure) { setError((failure as Error).message); }
    finally { setPending(false); }
  }
  const done = !!usedToken;
  return <>
    <AuthHead title="Choose a new password" />
    <form className={styles.form} onSubmit={submit} aria-labelledby="auth-title">
      {protectedJournal && !done && <fieldset className={styles.form}>
        <legend>Do you have your recovery key?</legend>
        <p className={styles.formLede}>Your journal is locked with your password. Only your recovery key can unlock it with a new one.</p>
        <label><input type="radio" name="has-key" checked={hasKey === true} onChange={() => setHasKey(true)} /> Yes, I have it</label>
        <label><input type="radio" name="has-key" checked={hasKey === false} onChange={() => setHasKey(false)} /> No, I lost it</label>
      </fieldset>}
      {protectedJournal && hasKey && !done && <div className="field">
        <label htmlFor="reset-recovery">Recovery key</label>
        <input id="reset-recovery" autoComplete="off" spellCheck={false} value={recoveryText} onChange={(event) => setRecoveryText(event.currentTarget.value)} required />
      </div>}
      {protectedJournal && hasKey === false && !done && <div className="field">
        <p role="alert" className={styles.formLede}>Without the recovery key nobody, including Nowment, can unlock what you wrote. A new password starts an empty journal and erases every entry, thought and goal now.</p>
        <label htmlFor="reset-erase">Type “{ERASE_PHRASE}” to continue</label>
        <input id="reset-erase" autoComplete="off" value={phrase} onChange={(event) => setPhrase(event.currentTarget.value)} required />
      </div>}
      <PasswordField id="reset-password" label="New password" autoComplete="new-password" minLength={12} hint="Use at least 12 characters." value={password} onChange={setPassword}
        invalid={!!error} errorId="reset-error" onInvalid={weakPassword(() => setError(WEAK_PASSWORD))} />
      {problem && <FormError id="reset-error">{problem}</FormError>}
      {message && <p role="status" className={styles.notice}>{message}</p>}
      <button type="submit" className="primary" disabled={pending || !token || !link || done}>{protectedJournal && hasKey === false ? "Erase and update password" : "Update password"}</button>
    </form>
    <SwitchLine href="/sign-in">Back to sign in</SwitchLine>
  </>;
}
