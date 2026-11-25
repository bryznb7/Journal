"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIsClient } from "./use-client-value";

export function ConfirmDialog({ title, description, confirmLabel, onConfirm, onClose }: {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm(): Promise<void>;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeAction = useRef(onClose);
  // The latest onClose, for the dialog's close event; set after render, never during it.
  useLayoutEffect(() => { closeAction.current = onClose; });
  const mounted = useIsClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!mounted) return;
    const element = dialog.current;
    if (!element) return;
    const invoker = document.activeElement as HTMLElement | null;
    const close = () => {
      closeAction.current();
      if (invoker?.isConnected) invoker.focus();
    };
    element.addEventListener("close", close);
    element.showModal();
    return () => { element.removeEventListener("close", close); if (element.open) element.close(); };
  }, [mounted]);

  return mounted ? createPortal(<dialog ref={dialog} aria-labelledby="confirm-title" aria-describedby="confirm-description" onCancel={(event) => { if (pending) event.preventDefault(); }}>
    <form className="dialog-form" onSubmit={async (event) => {
      event.preventDefault();
      if (pending) return;
      setPending(true);
      setError("");
      try { await onConfirm(); dialog.current?.close(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to complete this action."); setPending(false); }
    }}>
      <h2 id="confirm-title">{title}</h2>
      <p id="confirm-description">{description}</p>
      {error && <p role="alert" className="dialog-error">{error}</p>}
      <div className="dialog-actions">
        <button type="button" disabled={pending} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="submit" className="danger" disabled={pending}>{confirmLabel}</button>
      </div>
    </form>
  </dialog>, document.body) : null;
}
