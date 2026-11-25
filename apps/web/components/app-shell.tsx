"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from "react";
import { createApiClient, createShellIdentity, type ApiClient } from "../lib/api";
import { pendingDraftLinks, rememberOfflineUser, signOutDevice, userDraftKeys } from "../lib/drafts";
import { forgetThisDevice } from "../lib/push";
import { createSettingsSaver } from "../lib/settings";
import { localDateString, watchLocalDay } from "../lib/dates";
import { readCollapsed, writeCollapsed } from "../lib/sidebar";
import { applyThemeColor, createAppearanceChoice } from "../lib/theme";
import { ConfirmDialog } from "./confirm-dialog";
import { UpdateBanner } from "./update-banner";
import { InstallButton } from "./install-button";
import type { Account, AccentColor, AppearanceMode, JournalEntry, Settings } from "../lib/types";
import { icons, logo, sectionIcon, type Section } from "./icons";
import { SearchPalette } from "./search-palette";
import { useClientValue } from "./use-client-value";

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
  // The local date (YYYY-MM-DD) shared by the sidebar and pages; it changes at midnight and on wake.
  today: string;
  todayWritten: boolean | null;
  setTodayWritten(value: boolean): void;
  openSearch(query?: string): void;
};

const ShellContext = createContext<DaybookContext | null>(null);
const defaultSettings: Settings = { appearanceMode: "system", accentColor: "green", birthDate: null };
const appearanceModes: AppearanceMode[] = ["light", "dark", "system"];
const accentColors: AccentColor[] = ["green", "blue", "plum", "terracotta", "gold"];

const navigation: [string, string, Section][] = [
  ["Home", "/dashboard", "home"],
  ["Journal", "/journal", "journal"],
  ["Memories", "/memories", "memories"],
  ["Thoughts", "/thoughts", "thoughts"],
  ["Wishlist", "/wishlist", "wishlist"]
];
const themeChoices: [AppearanceMode, string, keyof typeof icons][] = [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["system", "Auto", "system"]];

export function useDaybook(): DaybookContext {
  const value = useContext(ShellContext);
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

// Moves to the new day at each local midnight, and on wake (visible, focus, pageshow) since timers pause while the device sleeps.
export function useLocalToday(): string;
export function useLocalToday(initial: null): string | null;
export function useLocalToday(initial: string | null = localDateString()): string | null {
  return useSyncExternalStore(subscribeLocalDay, localDateString, () => initial);
}
const subscribeLocalDay = (onChange: () => void) => watchLocalDay(() => onChange());

export function AppShell({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [isLoaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const isSignedIn = account !== null;
  const userId = account?.id ?? null;
  const pathname = usePathname();
  const identity = useMemo(() => createShellIdentity(), []);
  const navToggle = useRef<HTMLButtonElement>(null);
  const firstNavLink = useRef<HTMLAnchorElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const accountWrap = useRef<HTMLDivElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);
  const [outdated, setOutdated] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsLocked, setSettingsLocked] = useState(false);
  const [settings, setSettings] = useState(defaultSettings);
  const [status, setStatusValue] = useState({ message: "", state: "default" as "default" | "success" | "error" });
  // The stored preference is read in the browser only; a toggle here wins from then on.
  const storedCollapsed = useClientValue(() => { try { return readCollapsed(localStorage); } catch { return false; } }, false);
  const [collapsedChoice, setCollapsedChoice] = useState<boolean | null>(null);
  const collapsed = collapsedChoice ?? storedCollapsed;
  const [menuOpen, setMenuOpen] = useState(false);
  const [todayWritten, setTodayWrittenValue] = useState<boolean | null>(null);
  const themeGroup = useRef<HTMLDivElement>(null);
  const refocusTheme = useRef(false);
  const isMac = useClientValue(() => /Mac|iPhone|iPad/.test(navigator.platform), false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [initialQuery, setInitialQuery] = useState("");
  const [drafts, setDrafts] = useState<{ href: string; label: string }[]>([]);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const today = useLocalToday();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) { redirectToSignIn(); return; }
        if (!response.ok) throw new Error("Account unavailable.");
        const signedIn = await response.json() as Account;
        setAccount(signedIn);
        try { rememberOfflineUser(localStorage, signedIn.id); } catch {}
      })
      .catch((error: Error) => { if (error.name !== "AbortError") setLoadError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoaded(true); });
    return () => controller.abort();
  }, []);

  const setStatus = useCallback((message: string, state: "default" | "success" | "error" = "default") => {
    setStatusValue({ message, state });
  }, []);

  const api = useMemo(() => createApiClient({
    getUserId: identity.getUserId,
    onUnauthenticated: redirectToSignIn,
    onOutdated: () => setOutdated(true)
  }), [identity]);

  // Drafts are removed only after the server confirms the sign-out; a failure keeps the user here.
  const signOutNow = useCallback(async () => {
    await signOutDevice(fetch, localStorage, userId!);
    await forgetThisDevice("serviceWorker" in navigator ? navigator.serviceWorker : undefined);
    identity.sync(null);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load on purpose: it drops the signed-out account's client state
    location.assign("/sign-in");
  }, [identity, userId]);

  const signOut =useCallback(async () => {
    try {
      if (userDraftKeys(localStorage, userId!).length > 0) { setConfirmSignOut(true); return; }
      await signOutNow();
    } catch (e) { setStatus((e as Error).message, "error"); }
  }, [setStatus, signOutNow, userId]);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read after commit, once the page's own effects have restored or removed its drafts
      setDrafts(userId ? pendingDraftLinks(userDraftKeys(localStorage, userId), userId).filter((l) => l.href !== pathname && !(pathname === "/journal" && l.href === `/journal/${today}`)) : []);
    } catch {}
  }, [pathname, userId, today]);

  const applySettings = useCallback((value: Settings) => {
    const next = validSettings(value);
    setSettings(next);
    document.documentElement.dataset.theme = next.appearanceMode;
    applyThemeColor(next.appearanceMode);
    try {
      localStorage.setItem("daybook:theme", JSON.stringify({
        appearanceMode: next.appearanceMode
      }));
    } catch {}
  }, []);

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
  // Another account signed in under this shell (another tab): the page reloads rather than mix two accounts.
  const invalidated = isLoaded && identity.getShellUserId() !== null && identity.getShellUserId() !== userId;

  useEffect(() => {
    if (!isLoaded) return;
    if (invalidated) {
      location.reload();
      return;
    }
    if ((!isSignedIn || !userId) && !loadError) {
      redirectToSignIn();
      return;
    }
  }, [invalidated, isLoaded, isSignedIn, loadError, userId]);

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
    const media = matchMedia("(max-width: 760px)");
    const close = () => setNavOpen(false);
    media.addEventListener("change", close);
    return () => media.removeEventListener("change", close);
  }, []);

  useEffect(() => {
    if (!identityValid || !userId) return;
    const controller = new AbortController();
    api<JournalEntry>(`/api/journal/${today}`, { signal: controller.signal })
      .then((entry) => setTodayWrittenValue(entry.content.trim() !== ""))
      .catch(() => {});
    return () => controller.abort();
  }, [api, identityValid, pathname, today, userId]);

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      if (!accountWrap.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuOpen]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (searchOpen) {
        // The palette closes itself from its input; this covers focus being elsewhere.
        setSearchOpen(false);
      } else if (menuOpen) {
        setMenuOpen(false);
        accountButton.current?.focus();
      } else if (navOpen) {
        setNavOpen(false);
        navToggle.current?.focus();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [menuOpen, navOpen, searchOpen]);

  const setTodayWritten = useCallback((value: boolean) => setTodayWrittenValue(value), []);
  const openSearch = useCallback((query = "") => { setInitialQuery(query); setSearchOpen(true); }, []);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        // A native modal makes the page inert, so the palette behind it could not take focus.
        if (document.querySelector("dialog:modal")) return;
        setSearchOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsedChoice(next);
    setMenuOpen(false);
    try { writeCollapsed(localStorage, next); } catch {}
  };

  const toggleNavigation = () => {
    const open = !navOpen;
    setNavOpen(open);
    if (open) requestAnimationFrame(() => firstNavLink.current?.focus());
  };

  const closeNavigation = (restoreFocus = false) => {
    setNavOpen(false);
    if (restoreFocus) navToggle.current?.focus();
  };

  const themeDisabled = savingTheme || !settingsLoaded || settingsLocked;
  const chooseTheme = async (mode: AppearanceMode) => {
    if (identity.getUserId() !== userId || themeDisabled) return;
    const previous = settingsWriter.current();
    const choice = createAppearanceChoice(settingsLoaded ? previous : null, mode);
    if (!choice) return;
    setSavingTheme(true);
    try {
      await settingsWriter.update({ appearanceMode: choice.next.appearanceMode }, async () => {
        const saved = await api<Settings>("/api/settings", {
          method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(choice.body)
        });
        if (identity.getUserId() === userId) setStatus("Appearance saved.", "success");
        return saved;
      });
    } finally {
      setSavingTheme(false);
    }
  };

  // Disabling the buttons while saving drops keyboard focus; put it back on the checked option.
  useEffect(() => {
    if (savingTheme || !refocusTheme.current) return;
    refocusTheme.current = false;
    themeGroup.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus();
  }, [savingTheme]);

  const moveTheme = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || themeDisabled || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const current = themeChoices.findIndex(([mode]) => mode === settings.appearanceMode);
    const next = themeChoices[(Math.max(current, 0) + step + themeChoices.length) % themeChoices.length][0];
    refocusTheme.current = true;
    void chooseTheme(next);
  };

  if (loadError) return <main className="configuration-error" role="alert">Unable to load your account. <button type="button" onClick={() => location.reload()}>Retry</button></main>;
  if (!isLoaded || invalidated || !identityValid || !isSignedIn || !userId || !account) {
    return <p className="opening-status" role="status">Opening Dearo…</p>;
  }

  const name = account.name.split(/\s+/)[0] || "there";
  const email = account.email;
  const initial = name.slice(0, 1).toUpperCase();
  const visibleDark = settings.appearanceMode === "dark" || (settings.appearanceMode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const context = { userId, account, updateAccount: setAccount, signOut, api, settings, applySettings, settingsWriter, settingsLocked, acceptSettings, lockSettings, unlockSettings, suspendSettings, resumeSettings, setStatus, today, todayWritten, setTodayWritten, openSearch };

  return (
    <ShellContext.Provider value={context}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className="app-shell" data-collapsed={collapsed ? "" : undefined}>
        <header className="mobile-bar">
          <button ref={navToggle} className="nav-toggle" type="button" aria-controls="app-sidebar" aria-expanded={navOpen} onClick={toggleNavigation}>
            {icons.menu}<span>Menu</span>
          </button>
          <span className="brand-name">Dearo</span>
          <span className="mobile-actions">
            <button type="button" className="icon-btn" aria-label="Search your journal" onClick={() => openSearch()}>{icons.search}</button>
            <Link className="icon-btn" href={`/journal/${today}`} aria-label="Write today's entry">{icons.journal}</Link>
          </span>
        </header>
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
          <div className="side-top">
            <Link className="brand" href="/dashboard" aria-label="Dearo home" onClick={() => closeNavigation()}>
              {logo}<span className="brand-name side-hide">Dearo</span>
            </Link>
            <button type="button" className="icon-btn flat side-collapse" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} onClick={toggleCollapsed}>{icons.panel}</button>
          </div>
          <Link className="side-item side-today" href={`/journal/${today}`} title={collapsed ? "Today's entry" : undefined} onClick={() => closeNavigation()}>
            <span className="side-icon">{icons.plus}{todayWritten === false && <i className="side-dot side-dot-badge" aria-hidden="true" />}</span>
            <span className="side-label">Today&rsquo;s entry</span>
            {todayWritten === false && <><span className="visually-hidden">, not written yet</span><i className="side-dot side-dot-inline" aria-hidden="true" /></>}
          </Link>
          <nav id="primary-nav" aria-label="Primary navigation">
            {navigation.map(([label, href, section], index) => (
              <Link
                className="side-item"
                href={href}
                key={href}
                ref={index === 0 ? firstNavLink : undefined}
                title={collapsed ? label : undefined}
                aria-current={pathname === href || pathname.startsWith(`${href}/`) ? "page" : undefined}
                onClick={() => closeNavigation()}
              >
                <span className="side-icon">{sectionIcon(section)}</span>
                <span className="side-label">{label}</span>
              </Link>
            ))}
          </nav>
          <div className="side-account" ref={accountWrap}>
            {menuOpen && (
              <div className="side-menu" id="account-menu" role="group" aria-label="Account">
                <p className="side-menu-head"><strong>{account.name}</strong><small>{email}</small></p>
                <p className="side-menu-title" id="appearance-label">Appearance</p>
                <div ref={themeGroup} role="radiogroup" aria-labelledby="appearance-label" onKeyDown={moveTheme}>
                  {themeChoices.map(([mode, label, icon], index) => (
                    <button key={mode} type="button" role="radio" tabIndex={index === Math.max(themeChoices.findIndex(([m]) => m === settings.appearanceMode), 0) ? 0 : -1} aria-checked={settings.appearanceMode === mode} disabled={themeDisabled} onClick={() => chooseTheme(mode)}>
                      {icons[icon]}{label}{settings.appearanceMode === mode && <span className="side-check">{icons.check}</span>}
                    </button>
                  ))}
                </div>
                <hr />
                <Link href="/account" onClick={() => { setMenuOpen(false); closeNavigation(); }}>Account settings</Link>
                <Link href="/settings" onClick={() => { setMenuOpen(false); closeNavigation(); }}>Settings</Link>
                <Link href="/help" onClick={() => { setMenuOpen(false); closeNavigation(); }}>Help</Link>
                <InstallButton />
                <button type="button" onClick={signOut}>Sign out</button>
              </div>
            )}
            <button ref={accountButton} className="side-user" type="button" aria-expanded={menuOpen} aria-controls="account-menu" aria-label={`Account menu for ${name}`} onClick={() => setMenuOpen(!menuOpen)}>
              <span className="side-avatar" aria-hidden="true">{initial}</span>
              <span className="side-name"><strong>{name}</strong><small>{email}</small></span>
              <span className="side-chevron" aria-hidden="true">{icons.right}</span>
            </button>
          </div>
        </aside>
        <button className="nav-backdrop" type="button" aria-label="Close navigation" hidden={!navOpen} onClick={() => closeNavigation(true)} />
        <div className="app-content">
          <div className="shell-topbar">
            <button type="button" className="search-field" aria-label="Search your journal" onClick={() => openSearch()}>
              {icons.search}<span>Search your journal</span><kbd>{isMac ? "⌘ K" : "Ctrl K"}</kbd>
            </button>
          </div>
          {outdated && <UpdateBanner />}
          <main id="main-content" tabIndex={-1}>
            {drafts.length > 0 && <p role="status" className="note">Unsaved writing on this device: {drafts.map((l, i) => <Fragment key={l.href}>{i ? ", " : ""}<Link href={l.href}>{l.label}</Link></Fragment>)}</p>}
            {children}
          </main>
        </div>
      </div>
      {confirmSignOut && <ConfirmDialog title="Please confirm" description="This device has unsaved writing. Signing out deletes it from this device." confirmLabel="Sign out and delete unsaved writing" onClose={() => setConfirmSignOut(false)} onConfirm={signOutNow} />}
      <SearchPalette open={searchOpen} initialQuery={initialQuery} dark={visibleDark} onClose={() => setSearchOpen(false)} onToggleTheme={() => chooseTheme(visibleDark ? "light" : "dark")} />
      <div id="status" role="status" aria-live="polite" data-state={status.state}>{status.message}</div>
    </ShellContext.Provider>
  );
}
