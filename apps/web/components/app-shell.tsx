"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import { createApiClient, createShellIdentity, type ApiClient } from "../lib/api";
import { createSettingsSaver } from "../lib/settings";
import { createAppearanceUpdate } from "../lib/theme";
import type { Account, AccentColor, AppearanceMode, Settings } from "../lib/types";
import { GlobalSearch } from "./global-search";

export type DaybookContext = {
  userId: string;
  account: Account;
  updateAccount(account: Account): void;
  signOut(): Promise<void>;
  api: ApiClient;
  settings: Settings;
  applySettings(settings: Settings): void;
  settingsWriter: ReturnType<typeof createSettingsSaver>;
  settingsLocked: boolean;
  acceptSettings(settings: Settings, version: number): boolean;
  lockSettings(): void;
  unlockSettings(): void;
  suspendSettings(): void;
  resumeSettings(settings: Settings, ticket: number): boolean;
  setStatus(message: string, state?: "default" | "success" | "error"): void;
};

const Daybook = createContext<DaybookContext | null>(null);
const defaultSettings: Settings = { appearanceMode: "system", accentColor: "green", birthDate: null };
const appearanceModes: AppearanceMode[] = ["light", "dark", "system"];
const accentColors: AccentColor[] = ["green", "blue", "plum", "terracotta", "gold"];

const navigation = [
  ["Dashboard", "/dashboard", <><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/></>],
  ["Journal", "/journal", <><path d="m5 19 3.5-.8L19 7.7a2.1 2.1 0 0 0-3-3L5.5 15.2zM14.5 6.2l3.3 3.3M4 21h16"/></>],
  ["Memories", "/memories", <><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v14H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 6.5v14M8 8h8M8 12h6"/></>],
  ["Thoughts", "/thoughts", <><path d="M9 18h6M10 21h4M8.5 15.5C6.3 14.2 5 12 5 9.5a7 7 0 1 1 14 0c0 2.5-1.3 4.7-3.5 6"/></>],
  ["Wishlist", "/wishlist", <><path d="M20.8 4.6a5.2 5.2 0 0 0-7.4 0L12 6l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 20.8l8.8-8.8a5.2 5.2 0 0 0 0-7.4Z"/></>],
  ["Settings", "/settings", <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.4 2.4-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5v.2h-3.4v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1-2.4-2.4.1-.1A1.7 1.7 0 0 0 6 15a1.7 1.7 0 0 0-1.5-1H4.3v-3.4h.2A1.7 1.7 0 0 0 6 9a1.7 1.7 0 0 0-.3-1.9l-.1-.1L8 4.6l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5v-.2h3.4v.2a1.7 1.7 0 0 0 1.9.3l.1-.1L19.8 7l-.1.1A1.7 1.7 0 0 0 19.4 9a1.7 1.7 0 0 0 1.5 1h.2V14h-.2a1.7 1.7 0 0 0-1.5 1Z"/></>]
] as const;

export function useDaybook(): DaybookContext {
  const value = useContext(Daybook);
  if (!value) throw new Error("useDaybook must be used inside AppShell.");
  return value;
}

function redirectToSignIn() {
  const target = new URL("/sign-in", location.origin);
  target.searchParams.set("redirect_url", location.href);
  location.assign(target.href);
}

function validSettings(value: Settings): Settings {
  return {
    appearanceMode: appearanceModes.includes(value?.appearanceMode) ? value.appearanceMode : "system",
    accentColor: accentColors.includes(value?.accentColor) ? value.accentColor : "green",
    birthDate: typeof value?.birthDate === "string" || value?.birthDate === null ? value.birthDate : null
  };
}

export function AppShell({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [isLoaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const isSignedIn = account !== null;
  const userId = account?.id ?? null;
  const pathname = usePathname();
  const identity = useMemo(createShellIdentity, []);
  const navToggle = useRef<HTMLButtonElement>(null);
  const firstNavLink = useRef<HTMLAnchorElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const accountMenu = useRef<HTMLDivElement>(null);
  const [invalidated, setInvalidated] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsLocked, setSettingsLocked] = useState(false);
  const [settings, setSettings] = useState(defaultSettings);
  const [status, setStatusValue] = useState({ message: "", state: "default" as "default" | "success" | "error" });
  const [currentDate, setCurrentDate] = useState({ dateTime: "", label: "" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) { redirectToSignIn(); return; }
        if (!response.ok) throw new Error("Account unavailable.");
        setAccount(await response.json() as Account);
      })
      .catch((error: Error) => { if (error.name !== "AbortError") setLoadError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoaded(true); });
    return () => controller.abort();
  }, []);

  const signOut = useCallback(async () => {
    try { await fetch("/api/auth/sign-out", { method: "POST" }); }
    finally { identity.sync(null); location.assign("/sign-in"); }
  }, [identity]);

  const setStatus = useCallback((message: string, state: "default" | "success" | "error" = "default") => {
    setStatusValue({ message, state });
  }, []);

  const applySettings = useCallback((value: Settings) => {
    const next = validSettings(value);
    setSettings(next);
    document.documentElement.dataset.theme = next.appearanceMode;
    document.documentElement.dataset.accent = next.accentColor;
    try {
      localStorage.setItem("daybook:theme", JSON.stringify({
        appearanceMode: next.appearanceMode,
        accentColor: next.accentColor
      }));
    } catch {}
  }, []);

  const api = useMemo(() => createApiClient({
    getUserId: identity.getUserId,
    onUnauthenticated: redirectToSignIn
  }), [identity]);

  const settingsWriter = useMemo(() => createSettingsSaver({
    initial: defaultSettings,
    save: (next) => api<Settings>("/api/settings", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(next)
    }),
    apply: (next) => { if (identity.getUserId()) applySettings(next); },
    onError: (error) => { if (identity.getUserId()) setStatus(error.message, "error"); }
  }), [api, applySettings, identity, setStatus]);

  const acceptSettings = useCallback((value: Settings, version: number) => {
    if (!identity.getUserId() || !settingsWriter.accept(value, version)) return false;
    setSettingsLoaded(true);
    return true;
  }, [identity, settingsWriter]);
  const suspendSettings = useCallback(() => {
    settingsWriter.suspend();
    setSettingsLocked(true);
  }, [settingsWriter]);
  const lockSettings = useCallback(() => {
    settingsWriter.lock();
    setSettingsLocked(true);
  }, [settingsWriter]);
  const unlockSettings = useCallback(() => {
    settingsWriter.unlock();
    setSettingsLocked(false);
  }, [settingsWriter]);
  const resumeSettings = useCallback((value: Settings, ticket: number) => {
    if (!identity.getUserId() || !settingsWriter.recover(value, ticket)) return false;
    setSettingsLocked(false);
    setSettingsLoaded(true);
    return true;
  }, [identity, settingsWriter]);

  const identityValid = isLoaded ? identity.sync(userId ?? null) : false;

  useEffect(() => {
    if (!isLoaded) return;
    if (identity.getShellUserId() && identity.getShellUserId() !== userId) {
      setInvalidated(true);
      location.reload();
      return;
    }
    if ((!isSignedIn || !userId) && !loadError) {
      redirectToSignIn();
      return;
    }
  }, [identity, isLoaded, isSignedIn, loadError, userId]);

  useEffect(() => {
    if (!identityValid || !isSignedIn || !userId) return;
    const controller = new AbortController();
    const version = settingsWriter.version();
    api<Settings>("/api/settings", { signal: controller.signal })
      .then((value) => {
        if (identity.getUserId() === userId) acceptSettings(value, version);
      })
      .catch((error: Error) => {
        if (identity.getUserId() === userId && settingsWriter.version() === version && error.name !== "AbortError") setStatus("Unable to load appearance. Using system defaults.", "error");
      });
    return () => controller.abort();
  }, [acceptSettings, api, identity, identityValid, isSignedIn, setStatus, settingsWriter, userId]);

  useEffect(() => {
    const now = new Date();
    setCurrentDate({
      dateTime: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
      label: now.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })
    });
    const media = matchMedia("(max-width: 760px)");
    const close = () => setNavOpen(false);
    media.addEventListener("change", close);
    return () => media.removeEventListener("change", close);
  }, []);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (navOpen) {
        setNavOpen(false);
        navToggle.current?.focus();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [navOpen]);

  const toggleNavigation = () => {
    const open = !navOpen;
    setNavOpen(open);
    if (open) requestAnimationFrame(() => firstNavLink.current?.focus());
  };

  const closeNavigation = (restoreFocus = false) => {
    setNavOpen(false);
    if (restoreFocus) navToggle.current?.focus();
  };

  const changeTheme = async () => {
    if (identity.getUserId() !== userId || savingTheme || settingsLocked) return;
    const previous = settingsWriter.current();
    const update = createAppearanceUpdate(settingsLoaded ? previous : null, matchMedia("(prefers-color-scheme: dark)").matches);
    if (!update) return;
    setSavingTheme(true);
    try {
      await settingsWriter.update({ appearanceMode: update.next.appearanceMode }, async () => {
        const saved = await api<Settings>("/api/settings", {
          method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(update.body)
        });
        if (identity.getUserId() === userId) setStatus("Appearance saved.", "success");
        return saved;
      });
    } finally {
      setSavingTheme(false);
    }
  };

  if (loadError) return <main className="configuration-error" role="alert">Unable to load your account. <button type="button" onClick={() => location.reload()}>Retry</button></main>;
  if (!isLoaded || invalidated || !identityValid || !isSignedIn || !userId || !account) {
    return <p className="opening-status" role="status">Opening Daybook…</p>;
  }

  const name = account.name.split(/\s+/)[0] || "there";
  const email = account.email;
  const initial = name.slice(0, 1).toUpperCase();
  const nextMode = createAppearanceUpdate(settings, matchMedia("(prefers-color-scheme: dark)").matches)!.next.appearanceMode;
  const context = { userId, account, updateAccount: setAccount, signOut, api, settings, applySettings, settingsWriter, settingsLocked, acceptSettings, lockSettings, unlockSettings, suspendSettings, resumeSettings, setStatus };

  return (
    <Daybook.Provider value={context}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className="app-shell">
        <aside
          className="app-sidebar"
          data-open={navOpen ? "" : undefined}
          id="app-sidebar"
          ref={sidebar}
          onBlur={(event) => {
            if (navOpen && (!event.relatedTarget || !sidebar.current?.contains(event.relatedTarget))) {
              closeNavigation(event.relatedTarget?.classList.contains("nav-backdrop"));
            }
          }}
        >
          <Link className="brand" href="/dashboard" aria-label="Daybook dashboard" onClick={() => closeNavigation()}>
            <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path d="M24 9C18 4 10 5 6 9v28c5-4 13-4 18 1 5-5 13-5 18-1V9c-4-4-12-5-18 0Zm0 0v29"/></svg>
            <span>Daybook</span>
          </Link>
          <p className="brand-caption">Write a better tomorrow.</p>
          <nav id="primary-nav" aria-label="Primary navigation">
            {navigation.map(([label, href, icon], index) => (
              <Link
                href={href}
                key={href}
                ref={index === 0 ? firstNavLink : undefined}
                aria-current={pathname === href || pathname.startsWith(`${href}/`) ? "page" : undefined}
                onClick={() => closeNavigation()}
              >
                <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true">{icon}</svg>
                <span>{label}</span>
              </Link>
            ))}
          </nav>
        </aside>
        <button className="nav-backdrop" type="button" aria-label="Close navigation" hidden={!navOpen} onClick={() => closeNavigation(true)} />
        <div className="app-content">
          <header className="app-topbar">
            <button ref={navToggle} className="nav-toggle" type="button" aria-controls="app-sidebar" aria-expanded={navOpen} onClick={toggleNavigation}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
              <span>Menu</span>
            </button>
            <GlobalSearch />
            <button className="topbar-theme" type="button" aria-label={`Switch to ${nextMode} mode`} disabled={savingTheme || !settingsLoaded || settingsLocked} onClick={changeTheme}>{nextMode === "dark" ? "☾" : "☼"}</button>
            <time className="current-date" dateTime={currentDate.dateTime}>{currentDate.label}</time>
            <div className="account-actions">
              <button className="account-menu-button" type="button" popoverTarget="account-menu" aria-label={`Account for ${name}`}>
                <span className="topbar-avatar" aria-hidden="true">
                  <span>{initial}</span>
                </span>
              </button>
              <div className="account-menu" id="account-menu" popover="auto" ref={accountMenu}>
                <Link className="account-link" href="/account" onClick={() => accountMenu.current?.hidePopover()}>
                  <span className="menu-avatar" aria-hidden="true">
                    <span>{initial}</span>
                  </span>
                  <span className="account-copy"><strong>{name}</strong><span className="account-email">{email}</span></span>
                </Link>
                <Link className="account-link compact" href="/account">Manage account</Link>
                <button className="sign-out" type="button" onClick={signOut}>Sign out</button>
              </div>
            </div>
          </header>
          <main id="main-content" tabIndex={-1}>{children}</main>
        </div>
      </div>
      <div id="status" role="status" aria-live="polite" data-state={status.state}>{status.message}</div>
    </Daybook.Provider>
  );
}
