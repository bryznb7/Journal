"use client";

import { useEffect, useRef } from "react";

// onAppend, where given, keeps both: the saved text, then this device's text below it.
export function DraftConflict({ text, onKeep, onUse, onAppend }: { text: string; onKeep: () => void; onUse: () => void; onAppend?: () => void }) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => { notice.current?.focus(); }, []);
  return <div role="alert" className="thought-draft-error" tabIndex={-1} ref={notice}>
    <p>This device has unsaved text from before the latest saved version.</p>
    <p>The saved version will stay in Version history.</p>
    <pre>{text}</pre>
    <button type="button" onClick={onKeep}>Keep saved version</button>
    <button type="button" onClick={onUse}>{"Use this device's text"}</button>
    {onAppend && <button type="button" onClick={onAppend}>{"Add this device's text below"}</button>}
  </div>;
}
