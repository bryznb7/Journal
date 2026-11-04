import type { BackupDocument } from "./types";

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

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
      return `## ${weekdays[d.getUTCDay()]}, ${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}\n\n${entry.content.trimEnd()}`;
    });
  return [year === null ? "# Daybook journal" : `# Daybook journal – ${year}`, ...blocks].join("\n\n") + "\n";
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
