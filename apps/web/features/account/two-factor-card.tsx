"use client";

import { useState, type FormEvent } from "react";
import { useNowment } from "../../components/app-shell";
import { passwordSecret } from "../../lib/journal-keys";
import { qrMatrix, qrPath } from "../../lib/qr";
import { cleanCode, groupedKey, recoveryCodesFile, type RecoveryCodes, type TwoFactorSetup } from "../../lib/two-factor";
import { frameStyles, glyphs, useSettingsSummary } from "../settings/settings-frame";
import styles from "./account.module.css";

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
  return <svg className={styles.qr} viewBox={`${-quiet} ${-quiet} ${size} ${size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges">
    <rect x={-quiet} y={-quiet} width={size} height={size} fill="#fff" stroke="none" />
    <path d={qrPath(matrix)} fill="#000" stroke="none" />
  </svg>;
}

export function TwoFactorCard() {
  const { account } = useNowment();
  const { twoFactor: status, twoFactorError, setTwoFactor: setStatus } = useSettingsSummary();
  const [step, setStep] = useState<Step>("idle");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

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
    link.href = url; link.download = "nowment-recovery-codes.txt";
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const passwordField = <div className="field">
    <label htmlFor="two-factor-password">Current password</label>
    <input id="two-factor-password" type="password" autoComplete="current-password" required autoFocus value={password} onChange={(event) => setPassword(event.target.value)} />
  </div>;
  const actions = (label: string, submitClass = "primary") => <div className={frameStyles.actions}>
    <button type="submit" className={submitClass} disabled={pending}>{label}</button>
    <button type="button" className="plain" disabled={pending} onClick={() => go("idle")}>Cancel</button>
  </div>;
  const shown = error || (status === null ? twoFactorError : "");

  return <section className={styles.block} aria-labelledby="account-two-factor-heading">
    <div className={styles.blockHead}>
      <span className={styles.blockIcon}>{glyphs.security}</span>
      <h3 id="account-two-factor-heading" className={styles.blockTitle}>Two-factor sign-in</h3>
      {status && <span className={styles.badge}>{status.enabled ? "On" : "Off"}</span>}
    </div>
    <div className={styles.blockBody}>
      <div className={styles.blockText}>
        {status === null && !twoFactorError && <p className={frameStyles.settingHelp} role="status">Checking…</p>}
        {status?.enabled && <>
          <p className={styles.text}>Signing in needs your password and a code from your authenticator app.</p>
          <p className={styles.fact}>Recovery codes: {status.recoveryCodesLeft} left of 10</p>
          <p className={frameStyles.settingHelp}>Each code signs you in once if you lose your phone. New codes replace all the old ones.</p>
        </>}
        {status && !status.enabled && <p className={styles.text}>Add a code from an authenticator app to your password, so a leaked password alone can&apos;t open your journal.</p>}
      </div>
      {status && step === "idle" && (status.enabled
        ? <div className={frameStyles.actions}>
            <button type="button" className="secondary" onClick={() => go("regenerate")}>Make new codes</button>
            <button type="button" className="secondary" onClick={() => go("disable")}>Turn off</button>
          </div>
        : <button type="button" className="primary" onClick={() => go("password")}>Turn on two-factor</button>)}
    </div>
    {shown && <p className={frameStyles.error} role="alert">{shown}</p>}
    {message && <p className={frameStyles.message} role="status">{message}</p>}

    {step === "password" && <form className={frameStyles.form} onSubmit={(event) => run(event, async () => {
      setSetup(await post<TwoFactorSetup>("/api/account/two-factor/setup", { password: await passwordSecret(account.email, password) }));
      setPassword(""); setStep("scan");
    })}>
      <p className={frameStyles.settingHelp}>First, confirm it&apos;s you.</p>
      {passwordField}
      {actions("Continue")}
    </form>}

    {step === "scan" && setup && <form className={frameStyles.form} onSubmit={(event) => run(event, async () => {
      const body = await post<RecoveryCodes>("/api/account/two-factor/enable", { code: cleanCode(code) });
      setStatus({ enabled: true, recoveryCodesLeft: body.recoveryCodes.length });
      showCodes(body.recoveryCodes);
    })}>
      <ol className={styles.steps}>
        <li>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator, 1Password or Aegis.</li>
        <li>Scan this code, or enter the key by hand.</li>
        <li>Type the 6-digit code the app shows.</li>
      </ol>
      <div className={styles.scan}>
        <QrCode uri={setup.uri} />
        <p className={frameStyles.settingHelp}>Key: <code className={styles.key}>{groupedKey(setup.secret)}</code></p>
      </div>
      <div className="field">
        <label htmlFor="two-factor-code">6-digit code from the app</label>
        <input id="two-factor-code" autoComplete="one-time-code" inputMode="numeric" required autoFocus maxLength={9} value={code} aria-describedby="two-factor-code-hint" onChange={(event) => setCode(event.target.value)} />
        <p id="two-factor-code-hint" className="field-hint">Turning it on signs out your other devices.</p>
      </div>
      {actions("Turn on")}
    </form>}

    {step === "codes" && <div className={frameStyles.form}>
      <p className={styles.text}><strong>Save your recovery codes.</strong> Each one signs you in once if you lose your phone. They won&apos;t be shown again.</p>
      <ul className={styles.codes} aria-label="Recovery codes">{codes.map((item) => <li key={item}><code>{item}</code></li>)}</ul>
      <div className={frameStyles.actions}>
        <button type="button" className="secondary" onClick={copyCodes}>Copy</button>
        <button type="button" className="secondary" onClick={downloadCodes}>Download</button>
        <button type="button" className="primary" onClick={() => go("idle")}>Done</button>
      </div>
    </div>}

    {step === "regenerate" && <form className={frameStyles.form} onSubmit={(event) => run(event, async () => {
      const body = await post<RecoveryCodes>("/api/account/two-factor/recovery-codes", { password: await passwordSecret(account.email, password) });
      setStatus({ enabled: true, recoveryCodesLeft: body.recoveryCodes.length });
      showCodes(body.recoveryCodes);
    })}>
      <p className={frameStyles.settingHelp}>New codes replace all your old ones. You see them once, to copy or download.</p>
      {passwordField}
      {actions("Make new codes")}
    </form>}

    {step === "disable" && <form className={frameStyles.form} onSubmit={(event) => run(event, async () => {
      await post("/api/account/two-factor/disable", { password: await passwordSecret(account.email, password), code: cleanCode(code) });
      setStatus({ enabled: false, recoveryCodesLeft: 0 });
      go("idle"); setMessage("Two-factor sign-in is off.");
    })}>
      <p className={frameStyles.settingHelp}>Anyone with your password could then open your journal. You can turn it on again later.</p>
      {passwordField}
      <div className="field">
        <label htmlFor="two-factor-off-code">Code from your authenticator app, or a recovery code</label>
        <input id="two-factor-off-code" autoComplete="one-time-code" required maxLength={20} value={code} onChange={(event) => setCode(event.target.value)} />
      </div>
      {actions("Turn off two-factor", "secondary")}
    </form>}
  </section>;
}
