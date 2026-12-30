const LEGAL_ENV = {
  operator: "NOWMENT_LEGAL_OPERATOR",
  region: "NOWMENT_LEGAL_REGION",
  host: "NOWMENT_LEGAL_HOST",
  backupProvider: "NOWMENT_LEGAL_BACKUP_PROVIDER",
  emailProvider: "NOWMENT_LEGAL_EMAIL_PROVIDER",
  governingLaw: "NOWMENT_LEGAL_GOVERNING_LAW",
  effectiveDate: "NOWMENT_LEGAL_EFFECTIVE_DATE",
} as const;

type LegalKey = keyof typeof LEGAL_ENV;
type LegalValues = Record<LegalKey, string>;

const UNSAFE = /[\u0000-\u001f\u007f<>]/;
const SPACE_AT_ENDS = /^\p{White_Space}+|\p{White_Space}+$/gu;

export function legalText(raw: string | undefined): string | null {
  const value = (raw ?? "").replace(SPACE_AT_ENDS, "");
  return value.length === 0 || [...value].length > 120 || UNSAFE.test(value) ? null : value;
}

export function legalDate(raw: string | undefined): string | null {
  const value = legalText(raw);
  if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

export function legalValues(env: Record<string, string | undefined>): LegalValues {
  const values = {} as Record<LegalKey, string | null>;
  for (const key of Object.keys(LEGAL_ENV) as LegalKey[]) {
    values[key] = key === "effectiveDate" ? legalDate(env[LEGAL_ENV[key]]) : legalText(env[LEGAL_ENV[key]]);
  }
  const missing = (Object.keys(LEGAL_ENV) as LegalKey[]).filter((key) => values[key] === null).map((key) => LEGAL_ENV[key]);
  if (missing.length > 0) throw new Error("Missing legal settings: " + missing.join(", "));
  return values as LegalValues;
}
