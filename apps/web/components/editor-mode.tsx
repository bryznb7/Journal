"use client";

export type EditorView = "write" | "read";

export function EditorMode({ view, onChange, disabled, formatting = true }: { view: EditorView; onChange(view: EditorView): void; disabled?: boolean; formatting?: boolean }) {
  return <div className="editor-mode">
    <div className="editor-mode-switch" role="group" aria-label="Editor view">
      <button type="button" aria-pressed={view === "write"} disabled={disabled} onClick={() => onChange("write")}>Write</button>
      <button type="button" aria-pressed={view === "read"} disabled={disabled} onClick={() => onChange("read")}>Read</button>
    </div>
    {formatting && <details className="format-help">
      <summary>Formatting</summary>
      <ul>
        <li><code>**bold**</code>, <code>*italic*</code>, <code>~~strike~~</code></li>
        <li><code># Heading</code>, <code>&gt; quote</code>, <code>---</code> for a line</li>
        <li><code>- item</code>, <code>1. item</code>, <code>- [ ] to do</code></li>
        <li><code>[words](https://…)</code> for a link</li>
      </ul>
    </details>}
  </div>;
}
