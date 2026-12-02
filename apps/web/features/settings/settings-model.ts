import { isValidDate } from "../../lib/dates";
import type { AppearanceMode, Reminder } from "../../lib/types";

export type SettingsPageName = "settings" | "account";
export type SettingsKey = "appearance" | "reminder" | "life" | "backup" | "markdown";
export type AccountKey = "profile" | "security" | "devices";
export type CategoryKey = SettingsKey | AccountKey;

export const settingsKeys: readonly SettingsKey[] = ["appearance", "reminder", "life", "backup", "markdown"];
export const accountKeys: readonly AccountKey[] = ["profile", "security", "devices"];

export const defaultCategory: Record<SettingsPageName, CategoryKey> = { settings: "appearance", account: "profile" };

export function pageOf(key: CategoryKey): SettingsPageName {
  return (accountKeys as readonly string[]).includes(key) ? "account" : "settings";
}

export function categoryFromHash(page: SettingsPageName, hash: string): CategoryKey | null {
  const key = hash.replace(/^#/, "");
  const keys: readonly string[] = page === "settings" ? settingsKeys : accountKeys;
  return keys.includes(key) ? key as CategoryKey : null;
}

export function categoryHref(key: CategoryKey): string {
  return `/${pageOf(key)}#${key}`;
}

const modeLabels: Record<AppearanceMode, string> = { light: "Light", dark: "Dark", system: "System" };

export function appearanceValue(mode: AppearanceMode): string {
  return modeLabels[mode];
}

export function reminderValue(reminder: Reminder | null): string | null {
  if (!reminder || reminder.publicKey === null) return null;
  return reminder.time !== null && reminder.devices > 0 ? reminder.time : "Off";
}

export function twoFactorValue(enabled: boolean | null): string | null {
  if (enabled === null) return null;
  return enabled ? "Two-factor on" : "Two-factor off";
}

export function devicesValue(count: number | null): string | null {
  if (count === null) return null;
  return count === 1 ? "1 device" : `${count} devices`;
}

export function parseTime(input: string): string | null {
  const match = /^\s*(\d{1,2})\s*[:.h]?\s*(\d{2})\s*$/.exec(input);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export type DateParts = { day: string; month: string; year: string };

export const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function dateParts(value: string | null): DateParts {
  if (!value || !isValidDate(value)) return { day: "", month: "", year: "" };
  const [year, month, day] = value.split("-");
  return { day: String(Number(day)), month: String(Number(month)), year };
}

export function partsDate(parts: DateParts, today: string): { value: string } | { error: string } | null {
  const day = parts.day.trim();
  const year = parts.year.trim();
  if (!day && !parts.month && !year) return null;
  if (!day || !parts.month || !year) return { error: "Enter a day, a month and a year." };
  if (!/^\d{1,2}$/.test(day) || !/^\d{4}$/.test(year)) return { error: "Enter the day as a number and the year as four digits." };
  const value = `${year}-${parts.month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (!isValidDate(value)) return { error: "Enter a real date." };
  if (value > today) return { error: "Enter a date that isn't after today." };
  return { value };
}

export function longDate(value: string): string {
  const { day, month, year } = dateParts(value);
  return day ? `${day} ${monthNames[Number(month) - 1]} ${year}` : "";
}
