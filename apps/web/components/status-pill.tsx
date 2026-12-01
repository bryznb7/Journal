import { icons } from "./icons";
import type { GoalTone } from "../lib/wishlist";

const toneIcon = { ok: icons.check, warn: icons.alert, bad: icons.alert };

export function StatusPill({ status }: { status: { label: string; tone: GoalTone } }) {
  const icon = status.tone === "neutral" ? (status.label === "Dropped" ? icons.close : icons.calendar) : toneIcon[status.tone];
  return <span className={`pill status is-${status.tone}`}>{icon}{status.label}</span>;
}
