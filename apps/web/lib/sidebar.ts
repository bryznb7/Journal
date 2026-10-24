const key = "daybook:sidebar-collapsed";

export function readCollapsed(storage: Pick<Storage, "getItem"> | null): boolean {
  try { return storage?.getItem(key) === "1"; } catch { return false; }
}

export function writeCollapsed(storage: Pick<Storage, "setItem"> | null, value: boolean): void {
  try { storage?.setItem(key, value ? "1" : "0"); } catch {}
}
