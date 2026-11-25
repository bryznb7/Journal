"use client";

export type EditorView = "write" | "read";

// Write shows the text box; Read shows the same text with its Markdown formatting. Autosave is unaffected.
export function EditorMode({ view, onChange, disabled }: { view: EditorView; onChange(view: EditorView): void; disabled?: boolean }) {
  return <div className="editor-mode">
    <div className="editor-mode-switch" role="group" aria-label="Editor view">
      <button type="button" aria-pressed={view === "write"} disabled={disabled} onClick={() => onChange("write")}>Write</button>
      <button type="button" aria-pressed={view === "read"} disabled={disabled} onClick={() => onChange("read")}>Read</button>
    </div>
    <details className="format-help">
      <summary>Formatting</summary>
      <ul>
        <li><code>**bold**</code>, <code>*italic*</code>, <code>~~strike~~</code></li>
        <li><code># Heading</code>, <code>&gt; quote</code>, <code>---</code> for a line</li>
        <li><code>- item</code>, <code>1. item</code>, <code>- [ ] to do</code></li>
        <li><code>[words](https://…)</code> for a link</li>
      </ul>
    </details>
  </div>;
}
