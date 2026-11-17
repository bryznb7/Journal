// Owner-set values for the privacy and terms pages. One map so the env names never drift.
const LEGAL_ENV = {
  operator: "DAYBOOK_LEGAL_OPERATOR",
  region: "DAYBOOK_LEGAL_REGION",
  host: "DAYBOOK_LEGAL_HOST",
  backupProvider: "DAYBOOK_LEGAL_BACKUP_PROVIDER",
  emailProvider: "DAYBOOK_LEGAL_EMAIL_PROVIDER",
  governingLaw: "DAYBOOK_LEGAL_GOVERNING_LAW",
  effectiveDate: "DAYBOOK_LEGAL_EFFECTIVE_DATE",
} as const;

type LegalKey = keyof typeof LEGAL_ENV;
export type LegalValues = { status: "draft" | "final" } & Record<LegalKey, string | null>;

const UNSAFE = /[\u0000-\u001f\u007f<>]/;

function clean(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  return value.length === 0 || value.length > 120 || UNSAFE.test(value) ? null : value;
}

// The date renders as the original string, so it must be a real calendar day in YYYY-MM-DD.
function calendarDate(value: string | null): string | null {
  if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

// Final fails closed: a missing value throws (500) rather than render a placeholder.
export function legalValues(env: Record<string, string | undefined>): LegalValues {
  const status = env.DAYBOOK_LEGAL_STATUS?.trim() || "draft";
  if (status !== "draft" && status !== "final") throw new Error("Invalid DAYBOOK_LEGAL_STATUS");
  const values = { status } as LegalValues;
  for (const key of Object.keys(LEGAL_ENV) as LegalKey[]) values[key] = clean(env[LEGAL_ENV[key]]);
  values.effectiveDate = calendarDate(values.effectiveDate);
  if (status === "final") {
    const missing = (Object.keys(LEGAL_ENV) as LegalKey[]).filter((key) => values[key] === null).map((key) => LEGAL_ENV[key]);
    if (missing.length > 0) throw new Error("Missing legal settings: " + missing.join(", "));
  }
  return values;
}

export function legalShown(values: LegalValues): Record<LegalKey, string> {
  const shown = {} as Record<LegalKey, string>;
  for (const key of Object.keys(LEGAL_ENV) as LegalKey[]) shown[key] = values[key] ?? `[owner to set: ${LEGAL_ENV[key]}]`;
  return shown;
}
