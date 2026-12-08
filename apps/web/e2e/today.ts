import { localDateString } from "../lib/dates";

export async function daysDuring(act: () => Promise<unknown>, now: () => Date = () => new Date()): Promise<string[]> {
  const before = localDateString(now());
  await act();
  return [...new Set([before, localDateString(now())])];
}

export function oneOf(values: (string | number)[]): RegExp {
  const choices = [...new Set(values.map(String))].map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^(?:${choices.join("|")})$`);
}

export function pathDay(url: string, prefix: string): string {
  const path = new URL(url).pathname;
  return path.startsWith(prefix) ? path.slice(prefix.length) : "";
}
