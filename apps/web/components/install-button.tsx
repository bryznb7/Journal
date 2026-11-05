"use client";

import { useState, useSyncExternalStore } from "react";
import { hasInstallPrompt, installMode, isIosDevice, promptInstall, subscribeInstall } from "../lib/install";

const never = () => () => {};
const isIos = () => isIosDevice(navigator.userAgent, navigator.maxTouchPoints);
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

// Chrome, Edge and Android hand over a real install prompt; iOS Safari has none, so it gets a hint.
// Other browsers (Firefox, desktop Safari) cannot install, so they see nothing.
export function InstallButton({ className }: { className?: string }) {
  const prompt = useSyncExternalStore(subscribeInstall, hasInstallPrompt, () => false);
  const ios = useSyncExternalStore(never, isIos, () => false);
  const standalone = useSyncExternalStore(never, isStandalone, () => false);
  const [hint, setHint] = useState(false);
  const mode = installMode({ prompt, ios, standalone });
  if (mode === "none") return null;
  return <>
    <button type="button" className={className} aria-expanded={mode === "ios-hint" ? hint : undefined} onClick={mode === "prompt" ? promptInstall : () => setHint(!hint)}>Install app</button>
    {mode === "ios-hint" && hint && <p className="install-hint" role="status">Tap Share, then Add to Home Screen.</p>}
  </>;
}
