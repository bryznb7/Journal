// Two-factor sign-in (the QR code is drawn by lib/qr.ts, kept apart so the sign-in page does not load it).
// Account page: GET /api/account/two-factor and POST .../setup, enable, disable, recovery-codes.

export type TwoFactorStatus = { enabled: boolean; recoveryCodesLeft: number };
export type TwoFactorSetup = { secret: string; uri: string };
export type RecoveryCodes = { recoveryCodes: string[] };

// The base32 key in groups of four, as authenticator apps show and accept it.
export function groupedKey(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

// What a user types: digits only for a six-digit code, else the recovery code as written.
export function cleanCode(input: string): string {
  const trimmed = input.trim();
  const digits = trimmed.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? digits : trimmed;
}

export function recoveryCodesFile(codes: string[], email: string, created: Date): string {
  return [
    "Dearo recovery codes",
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
