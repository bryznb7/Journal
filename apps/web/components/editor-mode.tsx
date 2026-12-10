"use client";

import { usePopover } from "./use-popover";

export type EditorView = "write" | "read";

export function EditorMode({ view, onChange, disabled, formatting = true }: { view: EditorView; onChange(view: EditorView): void; disabled?: boolean; formatting?: boolean }) {
  const { open, toggle, rootRef, buttonRef } = usePopover();
  return <div className="editor-mode">
    <div className="editor-mode-switch" role="group" aria-label="Editor view">
      <button type="button" aria-pressed={view === "write"} disabled={disabled} onClick={() => onChange("write")}>Write</button>
      <button type="button" aria-pressed={view === "read"} disabled={disabled} onClick={() => onChange("read")}>Read</button>
    </div>
    {formatting && <div className="format-help" ref={rootRef}>
      <button ref={buttonRef} type="button" className="format-help-button" aria-label="Formatting help" aria-expanded={open} aria-controls="format-help" onClick={toggle}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6" /><path d="M12 17h.01" /></svg>
      </button>
      <div id="format-help" className="format-help-pop" role="region" aria-label="Formatting help" hidden={!open}>
        <ul>
          <li><code>**bold**</code>, <code>*italic*</code>, <code>~~strike~~</code></li>
          <li><code># Heading</code>, <code>&gt; quote</code>, <code>---</code> for a line</li>
          <li><code>- item</code>, <code>1. item</code>, <code>- [ ] to do</code></li>
          <li><code>[words](https://…)</code> for a link</li>
        </ul>
      </div>
    </div>}
  </div>;
}
