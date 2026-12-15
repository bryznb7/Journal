import type { ReactNode } from "react";

const marks: [string, ReactNode][] = [
  ["**word**", <strong key="b">Bold</strong>],
  ["*word*", <em key="i">Italic</em>],
  ["~~word~~", <s key="s">Strike</s>],
  ["# Heading", "Heading"],
  ["- item", "List"],
  ["- [ ] item", "To do"],
  ["> line", "Quote"],
  ["[words](https://…)", "Link"],
  ["#walks", "Tag"]
];

export const formatIcon = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon"><path d="M4 7V5h10v2M9 5v12M7 17h4M14 12h6M14 16h6M14 20h6" /></svg>;

export function FormatGuide() {
  return <div className="format-guide">
    <p>Write in plain text. These marks format the Read view.</p>
    <dl>
      {marks.map(([mark, meaning]) => <div key={mark}><dt><code>{mark}</code></dt><dd>{meaning}</dd></div>)}
    </dl>
    <p>Leave an empty line between paragraphs.</p>
  </div>;
}
