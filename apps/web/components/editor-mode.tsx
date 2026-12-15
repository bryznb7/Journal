"use client";

import { FormatGuide, formatIcon } from "./format-guide";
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
      <button ref={buttonRef} type="button" className="format-help-button" aria-expanded={open} aria-controls="format-help" onClick={toggle}>{formatIcon}Formatting</button>
      <div id="format-help" className="format-help-pop" role="region" aria-label="Formatting help" hidden={!open}><FormatGuide /></div>
    </div>}
  </div>;
}
