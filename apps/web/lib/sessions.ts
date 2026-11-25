// Signed-in devices on the Account page: GET /api/account/sessions, DELETE /api/account/sessions/{id},
// POST /api/account/sessions/revoke-others.

export type DeviceSession = {
  id: string;
  label: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
};

export type DeviceSessions = { sessions: DeviceSession[] };

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export function deviceName(session: Pick<DeviceSession, "label">): string {
  return session.label.trim() || "Unknown device";
}

function shortDate(iso: string, now: Date): string {
  const date = new Date(iso);
  const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  if (date.getFullYear() !== now.getFullYear()) options.year = "numeric";
  return date.toLocaleDateString("en-US", options);
}

// The server moves lastSeenAt forward at most once an hour, so anything under an hour reads as "in the last hour".
export function lastActiveText(session: Pick<DeviceSession, "lastSeenAt" | "current">, now: Date): string {
  if (session.current) return "This device";
  const age = now.getTime() - new Date(session.lastSeenAt).getTime();
  if (age < HOUR) return "Active in the last hour";
  if (age < DAY) {
    const hours = Math.floor(age / HOUR);
    return `Active ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }
  if (age < 2 * DAY) return "Active yesterday";
  if (age < 7 * DAY) return `Active ${Math.floor(age / DAY)} days ago`;
  return `Active ${shortDate(session.lastSeenAt, now)}`;
}

export function signedInText(session: Pick<DeviceSession, "createdAt">, now: Date): string {
  return `Signed in ${shortDate(session.createdAt, now)}`;
}

export function withoutSession(sessions: DeviceSession[], id: string): DeviceSession[] {
  return sessions.filter((session) => session.id !== id);
}

export function onlyCurrent(sessions: DeviceSession[]): DeviceSession[] {
  return sessions.filter((session) => session.current);
}
