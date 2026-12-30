import { contactEmail } from "./contact";

const DAY = 864e5;

function httpsOrigin(raw: string | undefined): string | null {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.protocol === "https:" && url.pathname === "/" ? url.origin : null;
}

export function securityTxt(env: Record<string, string | undefined>, now: Date): string | null {
  const email = contactEmail(env.NOWMENT_CONTACT_EMAIL);
  if (!email) return null;
  const origin = httpsOrigin(env.NOWMENT_ORIGIN);
  return [
    `Contact: mailto:${email}`,
    `Expires: ${new Date((Math.floor(now.getTime() / DAY) + 30) * DAY).toISOString()}`,
    "Preferred-Languages: en",
    ...(origin ? [`Canonical: ${origin}/.well-known/security.txt`] : [])
  ].map((line) => `${line}\n`).join("");
}
