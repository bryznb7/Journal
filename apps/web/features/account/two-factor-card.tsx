"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useDaybook } from "../../components/app-shell";
import { qrMatrix, qrPath } from "../../lib/qr";
import { cleanCode, groupedKey, recoveryCodesFile, type RecoveryCodes, type TwoFactorSetup, type TwoFactorStatus } from "../../lib/two-factor";

// Plain fetch, like the rest of the Account page: a wrong password answers 401, which the shell's API client
// would treat as a lost session.
async function post<T>(path: string, body: object): Promise<T> {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error?.message ?? "Please try again.");
  return result as T;
}

type Step = "idle" | "password" | "scan" | "codes" | "disable" | "regenerate";

function QrCode({ uri }: { uri: string }) {
  const matrix = qrMatrix(uri);
  const quiet = 4;
  const size = matrix.length + quiet * 2;
  return <svg className="two-factor-qr" viewBox={`${-quiet} ${-quiet} ${size} ${size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges">
    <rect x={-quiet} y={-quiet} width={size} height={size} fill="#fff" />
    <path d={qrPath(matrix)} fill="#000" />
  </svg>;
}

export function TwoFactorCard() {
  const { api, account } = useDaybook();
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    api<TwoFactorStatus>("/api/account/two-factor", { cache: "no-store" })
      .then((body) => { if (active) setStatus(body); })
      .catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [api]);

  // Leaving a step forgets what was typed into it, the password included.
  function go(next: Step) {
    setStep(next); setPassword(""); setCode(""); setError(""); setMessage("");
    if (next === "idle") { setSetup(null); setCodes([]); }
  }

  async function run(event: FormEvent, action: () => Promise<void>) {
    event.preventDefault(); setPending(true); setError(""); setMessage("");
    try { await action(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setPending(false); }
  }

  function showCodes(next: string[]) {
    setCodes(next); setStep("codes"); setPassword(""); setCode("");
  }

  async function copyCodes() {
    try { await navigator.clipboard.writeText(codes.join("\n")); setMessage("Recovery codes copied."); }
    catch { setError("Couldn't copy. Select the codes and copy them, or download them."); }
  }

  function downloadCodes() {
    const url = URL.createObjectURL(new Blob([recoveryCodesFile(codes, account.email, new Date())], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url; link.download = "dearo-recovery-codes.txt";
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const passwordField = <label>Current password<input type="password" autoComplete="current-password" required autoFocus value={password} onChange={(event) => setPassword(event.target.value)} /></label>;
  const actions = (label: string, danger = false) => <div className="account-actions">
    <button type="button" className="ghost" disabled={pending} onClick={() => go("idle")}>Cancel</button>
    <button type="submit" className={danger ? "danger" : "primary"} disabled={pending}>{label}</button>
  </div>;

  return <section className="card account-two-factor" aria-labelledby="account-two-factor-heading">
    <div className="account-row-main two-factor-head">
      <div>
        <h2 id="account-two-factor-heading">Two-factor sign-in</h2>
        <p className="note">
          {status === null ? "Checking…" : status.enabled
            ? `On. Signing in needs a code from your authenticator app. ${status.recoveryCodesLeft} of 10 recovery codes left.`
            : "Off. Add a code from an authenticator app to your password, so a leaked password alone can't open your journal."}
        </p>
      </div>
      {status && step === "idle" && (status.enabled
        ? <div className="account-actions">
            <button type="button" className="ghost" onClick={() => go("regenerate")}>New recovery codes</button>
            <button type="button" className="ghost" onClick={() => go("disable")}>Turn off</button>
          </div>
        : <button type="button" className="primary" onClick={() => go("password")}>Turn on</button>)}
    </div>
    {error && <p className="account-message" role="alert">{error}</p>}
    {message && <p className="account-message" role="status">{message}</p>}

    {step === "password" && <form className="account-form two-factor-body" onSubmit={(event) => run(event, async () => {
      setSetup(await post<TwoFactorSetup>("/api/account/two-factor/setup", { password }));
      setPassword(""); setStep("scan");
    })}>
      {passwordField}
      {actions("Continue")}
    </form>}

    {step === "scan" && setup && <form className="account-form two-factor-body" onSubmit={(event) => run(event, async () => {
      const body = await post<RecoveryCodes>("/api/account/two-factor/enable", { code: cleanCode(code) });
      setStatus({ enabled: true, recoveryCodesLeft: body.recoveryCodes.length });
      showCodes(body.recoveryCodes);
    })}>
      <ol className="two-factor-steps">
        <li>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator, 1Password or Aegis.</li>
        <li>Scan this code, or enter the key by hand.</li>
      </ol>
      <div className="two-factor-scan">
        <QrCode uri={setup.uri} />
        <p className="note">Key: <code className="two-factor-key">{groupedKey(setup.secret)}</code></p>
      </div>
      <label>6-digit code from the app<input autoComplete="one-time-code" inputMode="numeric" required autoFocus maxLength={9} value={code} onChange={(event) => setCode(event.target.value)} /></label>
      <p className="note">Turning it on signs out your other devices.</p>
      {actions("Turn on")}
    </form>}

    {step === "codes" && <div className="account-form two-factor-body">
      <p><strong>Save your recovery codes.</strong> Each one signs you in once if you lose your phone. They won’t be shown again.</p>
      <ul className="two-factor-codes" aria-label="Recovery codes">{codes.map((item) => <li key={item}><code>{item}</code></li>)}</ul>
      <div className="account-actions">
        <button type="button" className="ghost" onClick={copyCodes}>Copy</button>
        <button type="button" className="ghost" onClick={downloadCodes}>Download</button>
        <button type="button" className="primary" onClick={() => go("idle")}>Done</button>
      </div>
    </div>}

    {step === "regenerate" && <form className="account-form two-factor-body" onSubmit={(event) => run(event, async () => {
      const body = await post<RecoveryCodes>("/api/account/two-factor/recovery-codes", { password });
      setStatus({ enabled: true, recoveryCodesLeft: body.recoveryCodes.length });
      showCodes(body.recoveryCodes);
    })}>
      <p className="note">New codes replace all your old ones.</p>
      {passwordField}
      {actions("Make new codes")}
    </form>}

    {step === "disable" && <form className="account-form two-factor-body" onSubmit={(event) => run(event, async () => {
      await post("/api/account/two-factor/disable", { password, code: cleanCode(code) });
      setStatus({ enabled: false, recoveryCodesLeft: 0 });
      go("idle"); setMessage("Two-factor sign-in is off.");
    })}>
      {passwordField}
      <label>Code from your authenticator app, or a recovery code<input autoComplete="one-time-code" required maxLength={20} value={code} onChange={(event) => setCode(event.target.value)} /></label>
      {actions("Turn off", true)}
    </form>}
  </section>;
}
