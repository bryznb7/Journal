import { isValidDate } from "./dates";
import { isThoughtId } from "./thoughts";

export function isYearParam(value: string): boolean {
  return /^\d{4}$/.test(value);
}

const routes: [RegExp, (value: string) => boolean][] = [
  [/^\/journal\/([^/]+)$/, isValidDate],
  [/^\/year\/([^/]+)$/, isYearParam],
  [/^\/thoughts\/([^/]+)$/, (value) => value === "new" || isThoughtId(value)]
];

function decoded(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function invalidRouteParam(pathname: string): boolean {
  for (const [pattern, valid] of routes) {
    const match = pattern.exec(pathname);
    if (!match) continue;
    const value = decoded(match[1]);
    return value === null || !valid(value);
  }
  return false;
}
