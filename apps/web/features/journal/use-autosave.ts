"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createAutosaver, watchReconnect, type AutosaveStatus } from "../../lib/autosave";
import { adoptSessionDraft } from "../../lib/drafts";
import { flushOnLeave } from "../../lib/thoughts";

type Extra = { base(): string; verify(): Promise<void> };

export function useAutosave(draftKey: string, save: (value: string) => Promise<void>, onStatus: (status: AutosaveStatus, error?: unknown) => void, extra: Extra) {
  const callbacks = useRef({ key: draftKey, save, onStatus, extra });
  const [active, setActive] = useState<{ key: string; saver: ReturnType<typeof createAutosaver> } | null>(null);
  useLayoutEffect(() => {
    if (callbacks.current.key !== draftKey) callbacks.current = { key: draftKey, save, onStatus, extra };
    else { callbacks.current.save = save; callbacks.current.onStatus = onStatus; callbacks.current.extra = extra; }
  });

  useEffect(() => {
    const current = callbacks.current;
    try { adoptSessionDraft(draftKey, sessionStorage, localStorage); } catch {}
    const saver = createAutosaver({
      draftKey,
      storage: localStorage,
      save: (value) => current.save(value),
      onStatus: (status, error) => current.onStatus(status, error),
      base: () => current.extra.base(),
      verify: () => current.extra.verify()
    });
    const stop = watchReconnect(window, document, () => saver.retry());
    const stopLeaving = flushOnLeave(window, document, saver.send);
    setActive({ key: draftKey, saver });
    return () => { stop(); stopLeaving(); saver.leave(); };
  }, [draftKey]);

  return active?.key === draftKey ? active.saver : null;
}
