const ADDRESS = /^[^\s@<>"?&,;]+@[^\s@<>"?&,;]+\.[^\s@<>"?&,;]+$/;

export function contactEmail(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (value.length === 0 || value.length > 254 || !ADDRESS.test(value)) return null;
  return value;
}
