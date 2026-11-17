"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOAD_FAILED = "The bot check couldn't load. Check your connection, allow challenges.cloudflare.com, then reload the page.";

let loading: Promise<Turnstile> | undefined;

// One script tag per page; a failed load is forgotten so a later mount can try again.
function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => resolve((window as unknown as { turnstile: Turnstile }).turnstile);
    script.onerror = () => { loading = undefined; script.remove(); reject(new Error(LOAD_FAILED)); };
    document.head.appendChild(script);
  });
  return loading;
}

// Cloudflare's flexible size has a 300px minimum, so narrower cards need the compact widget.
export function botCheckSize(width: number): "compact" | "normal" {
  return width < 300 ? "compact" : "normal";
}

export function botCheckTheme(mode: string | undefined): "light" | "dark" | "auto" {
  return mode === "light" || mode === "dark" ? mode : "auto";
}

// Tokens are single use: call spent() after every request that carried one.
export function useBotCheck(siteKey?: string): { token: string; ready: boolean; widget: ReactNode; spent: () => void } {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [token, setToken] = useState("");
  const [failed, setFailed] = useState(false);
  const widgetId = useRef<string | undefined>(undefined);
  const api = useRef<Turnstile | undefined>(undefined);
  useEffect(() => {
    if (!siteKey || !node) return;
    let cancelled = false;
    loadTurnstile().then((turnstile) => {
      if (cancelled) return;
      api.current = turnstile;
      widgetId.current = turnstile.render(node, {
        sitekey: siteKey,
        callback: (value: string) => setToken(value),
        "expired-callback": () => setToken(""),
        "error-callback": () => setToken(""),
        theme: botCheckTheme(document.documentElement.dataset.theme),
        size: botCheckSize(node.clientWidth),
      });
    }, () => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      if (widgetId.current !== undefined) api.current?.remove(widgetId.current);
      widgetId.current = undefined;
      setToken("");
    };
  }, [siteKey, node]);
  const spent = useCallback(() => {
    if (!siteKey) return;
    setToken("");
    if (widgetId.current !== undefined) api.current?.reset(widgetId.current);
  }, [siteKey]);
  if (!siteKey) return { token: "", ready: true, widget: null, spent };
  const widget = <div className="bot-check" ref={setNode}>{failed && <p role="alert">{LOAD_FAILED}</p>}</div>;
  return { token, ready: token !== "", widget, spent };
}
