export type TwoFactorStatus = { enabled: boolean; recoveryCodesLeft: number };
export type TwoFactorSetup = { secret: string; uri: string };
export type RecoveryCodes = { recoveryCodes: string[] };

export function groupedKey(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

export function cleanCode(input: string): string {
  const trimmed = input.trim();
  const digits = trimmed.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? digits : trimmed;
}

export function recoveryCodesFile(codes: string[], email: string, created: Date): string {
  return [
    "Nowment recovery codes",
    `Account: ${email}`,
    `Created: ${created.toISOString().slice(0, 10)}`,
    "",
    "Each code signs in once when you can't use your authenticator app.",
    "Keep them somewhere safe, away from this device.",
    "",
    ...codes,
    ""
  ].join("\n");
}
