export function localDateString(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function lifeWeeks(birthDate: string, today = localDateString()): number {
  const elapsed = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${birthDate}T00:00:00Z`);
  return Math.min(5200, Math.max(0, Math.floor(elapsed / 604800000)));
}
