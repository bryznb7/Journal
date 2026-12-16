import { MONTH_NAMES, WEEKDAY_NAMES } from "./dates";
import { placeLine } from "./place";
import type { BackupDocument } from "./types";


const nonBlank = (doc: BackupDocument) => doc.dailyEntries.filter((entry) => entry.content.trim() !== "");

export function entryYears(doc: BackupDocument): string[] {
  return [...new Set(nonBlank(doc).map((entry) => entry.date.slice(0, 4)))].sort().reverse();
}

export function toMarkdown(doc: BackupDocument, year: string | null): string {
  const blocks = nonBlank(doc)
    .filter((entry) => year === null || entry.date.startsWith(year))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((entry) => {
      const d = new Date(`${entry.date}T00:00:00Z`);
      const place = entry.place ? `*${placeLine(entry.place).replace(/[*_\\]/g, "\\$&")}*\n\n` : "";
      return `## ${WEEKDAY_NAMES[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}\n\n${place}${entry.content.trimEnd()}`;
    });
  return [year === null ? "# Nowment journal" : `# Nowment journal – ${year}`, ...blocks].join("\n\n") + "\n";
}

export function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
