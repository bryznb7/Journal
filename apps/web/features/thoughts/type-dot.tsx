import { typeChipClass } from "../../lib/thoughts";
import styles from "./type-dot.module.css";

const tones: Record<string, string> = { "chip-0": styles.tone0, "chip-1": styles.tone1, "chip-2": styles.tone2 };

export function TypeDot({ types, typeId, className }: { types: { id: number }[]; typeId: number | null; className?: string }) {
  return <span className={[styles.dot, tones[typeChipClass(types, typeId)] ?? styles.none, className].filter(Boolean).join(" ")} aria-hidden="true" />;
}
