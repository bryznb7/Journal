"use client";

import { useEffect, useRef, useState } from "react";
import { createAutosaver, type AutosaveStatus } from "../../lib/autosave";

export function useAutosave(draftKey: string, save: (value: string) => Promise<void>, onStatus: (status: AutosaveStatus) => void) {
  const callbacks = useRef({ key: draftKey, save, onStatus });
  const [active, setActive] = useState<{ key: string; saver: ReturnType<typeof createAutosaver> } | null>(null);
  if (callbacks.current.key !== draftKey) callbacks.current = { key: draftKey, save, onStatus };
  else { callbacks.current.save = save; callbacks.current.onStatus = onStatus; }

  useEffect(() => {
    const current = callbacks.current;
    const saver = createAutosaver({ draftKey, save: (value) => current.save(value), onStatus: (status) => current.onStatus(status) });
    setActive({ key: draftKey, saver });
    return () => saver.cancel();
  }, [draftKey]);

  return active?.key === draftKey ? active.saver : null;
}
