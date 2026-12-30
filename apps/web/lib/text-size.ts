export type TextSize = "standard" | "large" | "largest";

const key = "nowment:text-size";

export const textSizes: { value: TextSize; label: string }[] = [
  { value: "standard", label: "Standard" },
  { value: "large", label: "Large" },
  { value: "largest", label: "Largest" }
];

export function readTextSize(storage: Pick<Storage, "getItem"> | null): TextSize {
  try {
    const value = storage?.getItem(key);
    return value === "large" || value === "largest" ? value : "standard";
  } catch {
    return "standard";
  }
}

export function writeTextSize(storage: Pick<Storage, "setItem" | "removeItem"> | null, value: TextSize): void {
  try {
    if (value === "standard") storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {}
}

export function showTextSize(root: { dataset: DOMStringMap }, value: TextSize): void {
  if (value === "standard") delete root.dataset.textSize;
  else root.dataset.textSize = value;
}
