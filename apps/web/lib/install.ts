export type InstallPrompt = Event & { prompt(): Promise<unknown> };
export type InstallMode = "prompt" | "ios-hint" | "none";

export function isIosDevice(userAgent: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export const isStandaloneApp = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export function installMode(state: { prompt: boolean; ios: boolean; standalone: boolean }): InstallMode {
  if (state.standalone) return "none";
  if (state.prompt) return "prompt";
  return state.ios ? "ios-hint" : "none";
}

let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as InstallPrompt;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const hasInstallPrompt = () => deferred !== null;

export async function promptInstall(): Promise<void> {
  const prompt = deferred;
  if (!prompt) return;
  deferred = null;
  notify();
  try {
    await prompt.prompt();
  } catch {}
}
