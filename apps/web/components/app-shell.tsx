"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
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
import { createApiClient, createShellIdentity, readWithLimit, type ApiClient } from "../lib/api";
import { fullPageLoad } from "../lib/full-page-load";
import { OFFLINE_USER_KEY, pendingDraftLinks, rememberOfflineUser, signOutDevice, userDraftKeys } from "../lib/drafts";
import { forgetDeviceKey, loadDeviceKey } from "../lib/device-key";
import { createKeptReads, type KeptReads } from "../lib/kept-reads";
import { createSealedApi, createVault, type Vault } from "../lib/vault";
import { EncryptingJournal, RecoveryKeySetup, UnlockJournal } from "../features/account/journal-lock";
import type { openPagesAhead } from "../lib/open-pages";
import { createArrivals, savesData, watchReads } from "../lib/page-reads";
import { forgetThisDevice } from "../lib/push";
import { flushOnLeave, thoughtDeletes } from "../lib/thoughts";
import { createSettingsSaver } from "../lib/settings";
import { isBlankEntry } from "../lib/dashboard-stats";
import { localDateString, watchLocalDay } from "../lib/dates";
import { readCollapsed, showCollapsed, writeCollapsed } from "../lib/sidebar";
import { appearanceBody, applyThemeColor, createAppearanceChoice, rememberTheme, themeStillSaving } from "../lib/theme";
import { ConfirmDialog } from "./confirm-dialog";
import { UpdateBanner } from "./update-banner";
import { InstallButton } from "./install-button";
import { PageLink } from "./page-link";
import type { Account, AccentColor, AppearanceMode, JournalEntry, Settings } from "../lib/types";
import { icons, brandMark, sectionIcon, type Section } from "./icons";
import { SearchPalette } from "./search-palette";
import { ShellSkeleton } from "./shell-skeleton";
import { useClientValue } from "./use-client-value";
import styles from "./app-shell.module.css";

export type NowmentContext = {
  userId: string;
  account: Account;
  updateAccount(account: Account): void;
  signOut(): Promise<void>;
  api: ApiClient;
  plainApi: ApiClient;
  vault: Vault;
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
  today: string;
  todayWritten: boolean | null;
  setTodayWritten(value: boolean): void;
  claimDay(date: string): () => void;
  openSearch(query?: string): void;
  pagesAhead: boolean;
  pages: Pick<ReturnType<typeof openPagesAhead>, "open" | "tap">;
  kept: KeptReads;
};

export const ShellContext = createContext<NowmentContext | null>(null);
const defaultSettings: Settings = { appearanceMode: "system", accentColor: "green", birthDate: null };
const appearanceModes: AppearanceMode[] = ["light", "dark", "system"];
const accentColors: AccentColor[] = ["green", "blue", "plum", "terracotta", "gold"];

const navigation: [string, string, Section][] = [
  ["Home", "/dashboard", "home"],
  ["Journal", "/journal", "journal"],
  ["Thoughts", "/thoughts", "thoughts"],
  ["Memories", "/memories", "memories"],
  ["Goals", "/wishlist", "wishlist"]
];
const themeChoices: [AppearanceMode, string, keyof typeof icons][] = [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["system", "System", "system"]];

export function useNowment(): NowmentContext {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useNowment must be used inside AppShell.");
  return value;
}

const todayHref = () => `/journal/${localDateString()}`;
const reloadPage = () => location.reload();

async function signedOutElsewhere(userId: string | null) {
  let id = userId;
  try { id ??= localStorage.getItem(OFFLINE_USER_KEY); } catch {}
  if (id && /^\d+$/.test(id)) await forgetDeviceKey(Number(id)).catch(() => {});
  redirectToSignIn();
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

export function useLocalToday(): string;
export function useLocalToday(initial: string): string;
export function useLocalToday(initial: null): string | null;
export function useLocalToday(initial: string | null = localDateString()): string | null {
  return useSyncExternalStore(subscribeLocalDay, localDateString, () => initial);
}
const subscribeLocalDay = (onChange: () => void) => watchLocalDay(() => onChange());

export function AppShell({ children, today: renderedToday }: { children: ReactNode; today?: string }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [isLoaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const isSignedIn = account !== null;
  const userId = account?.id ?? null;
  const pathname = usePathname();
  const router = useRouter();
  const identity = useMemo(() => createShellIdentity(), []);
  const accountMenu = useRef<HTMLDivElement>(null);
  const accountButton = useRef<HTMLButtonElement | null>(null);
  const [outdated, setOutdated] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsLocked, setSettingsLocked] = useState(false);
  const [settings, setSettings] = useState(defaultSettings);
  const [status, setStatusValue] = useState({ message: "", state: "default" as "default" | "success" | "error" });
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
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const today = useLocalToday(renderedToday ?? localDateString());
  const dayClaims = useRef(new Map<string, number>());
  const [journalKey, setJournalKey] = useState<CryptoKey | null | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    let leaving = false;
    readWithLimit(fetch, "/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) { leaving = true; await signedOutElsewhere(null); return; }
        if (!response.ok) throw new Error("Account unavailable.");
        const signedIn = await response.json() as Account;
        setAccount(signedIn);
        try { rememberOfflineUser(localStorage, signedIn.id); } catch {}
      })
      .catch((error: Error) => { if (error.name !== "AbortError") setLoadError(true); })
      .finally(() => { if (!controller.signal.aborted && !leaving) setLoaded(true); });
    return () => controller.abort();
  }, []);

  const setStatus = useCallback((message: string, state: "default" | "success" | "error" = "default") => {
    setStatusValue((previous) => previous.message === message && previous.state === state ? previous : { message, state });
  }, []);

  const hasUnsent = useCallback(() => {
    const id = identity.getUserId();
    try { return !!id && userDraftKeys(localStorage, id).length > 0; } catch { return false; }
  }, [identity]);
  const [ahead, setAhead] = useState<ReturnType<typeof openPagesAhead> | null>(null);
  const pagesAhead = ahead !== null;
  const pages = useMemo(() => ahead ?? { open: (href: string) => router.push(href), tap: () => false }, [ahead, router]);
  const arrivals = useMemo(() => createArrivals(() => {
    if (savesData((navigator as { connection?: Parameters<typeof savesData>[0] }).connection)) return;
    const start = () => {
      import("../lib/open-pages").then((code) => setAhead((now) => now ?? code.openPagesAhead({ writing: arrivals.writing, hasUnsent, push: router.push, load: fullPageLoad })), () => {});
    };
    if (document.readyState === "complete") start();
    else addEventListener("load", start, { once: true });
  }), [hasUnsent, router]);
  useEffect(() => {
    if (!ahead) return;
    arrivals.follow(ahead.wayOut);
    return ahead.watch();
  }, [ahead, arrivals]);
  useEffect(() => arrivals.show(pathname), [arrivals, pathname]);

  const keptReads = useMemo(() => createKeptReads({
    allowed: () => {
      const id = identity.getUserId();
      try { return !!id && localStorage.getItem(OFFLINE_USER_KEY) === id && userDraftKeys(localStorage, id).length === 0; } catch { return false; }
    }
  }), [identity]);
  const plainApi = useMemo(() => keptReads.watchWrites(watchReads(createApiClient({
    getUserId: identity.getUserId,
    onUnauthenticated: () => { keptReads.close(); return signedOutElsewhere(identity.getShellUserId()); },
    onOutdated: () => setOutdated(true)
  }), arrivals)), [arrivals, identity, keptReads]);
  const vault = useMemo(() => journalKey && userId ? createVault(journalKey, Number(userId)) : null, [journalKey, userId]);
  const api = useMemo(() => vault ? createSealedApi(plainApi, vault) : plainApi, [plainApi, vault]);
  const kept = useMemo(() => ({ api: keptReads.keepAnswers(api), peek: keptReads.peek, empty: keptReads.empty }), [api, keptReads]);
  useEffect(() => () => keptReads.empty(), [keptReads, vault]);
  const readJournalKey = useCallback(() => {
    if (!userId) return;
    loadDeviceKey(Number(userId)).then(setJournalKey, () => setJournalKey(null));
  }, [userId]);
  useEffect(() => { readJournalKey(); }, [readJournalKey]);

  const signOutNow = useCallback(async () => {
    await thoughtDeletes.flush();
    await signOutDevice(fetch, localStorage, userId!);
    keptReads.close();
    await forgetDeviceKey(Number(userId)).catch(() => {});
    await forgetThisDevice("serviceWorker" in navigator ? navigator.serviceWorker : undefined);
    identity.sync(null);
    fullPageLoad("/sign-in");
  }, [identity, keptReads, userId]);

  const signOut =useCallback(async () => {
    try {
      if (userDraftKeys(localStorage, userId!).length > 0) { setConfirmSignOut(true); return; }
      await signOutNow();
    } catch (e) { setStatus((e as Error).message, "error"); }
  }, [setStatus, signOutNow, userId]);

  useEffect(() => flushOnLeave(window, document, thoughtDeletes.flush), []);

  const draftList = useClientValue(() => {
    try {
      return JSON.stringify(userId ? pendingDraftLinks(userDraftKeys(localStorage, userId), userId, today).filter((l) => l.href !== pathname && !((pathname === "/journal" || pathname === "/dashboard") && l.href === `/journal/${today}`)) : []);
    } catch { return "[]"; }
  }, "[]");
  const drafts = useMemo(() => JSON.parse(draftList) as { href: string; label: string }[], [draftList]);

  const applySettings = useCallback((value: Settings, savingSince: number | null = null) => {
    const next = validSettings(value);
    setSettings(next);
    document.documentElement.dataset.theme = next.appearanceMode;
    applyThemeColor(next.appearanceMode);
    const userId = identity.getUserId();
    try { rememberTheme(localStorage, next.appearanceMode, userId && savingSince !== null ? { userId, at: savingSince } : undefined); } catch {}
  }, [identity]);

  const settingsWriter = useMemo(() => createSettingsSaver({
    initial: defaultSettings,
    save: (next, appearanceOnly) => plainApi<Settings>("/api/settings", {
      method: "PUT", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(appearanceOnly ? appearanceBody(next) : next)
    }),
    apply: (next, savingSince) => { if (identity.getUserId()) applySettings(next, savingSince); },
    onError: (error) => { if (identity.getUserId()) setStatus(error.message, "error"); },
    stillSaving: () => {
      const id = identity.getUserId();
      try { return id ? themeStillSaving(localStorage, id) : null; } catch { return null; }
    }
  }), [applySettings, identity, plainApi, setStatus]);
  useEffect(() => flushOnLeave(window, document, settingsWriter.flush), [settingsWriter]);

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
    plainApi<Settings>("/api/settings", { signal: controller.signal })
      .then((value) => {
        if (identity.getUserId() === userId) acceptSettings(value, version);
      })
      .catch((error: Error) => {
        if (identity.getUserId() === userId && settingsWriter.version() === version && error.name !== "AbortError") setStatus("Unable to load appearance. Using system defaults.", "error");
      });
    return () => controller.abort();
  }, [acceptSettings, identity, identityValid, isSignedIn, plainApi, setStatus, settingsWriter, userId]);

  const claimDay = useCallback((date: string) => {
    const claims = dayClaims.current;
    claims.set(date, (claims.get(date) ?? 0) + 1);
    return () => {
      const left = (claims.get(date) ?? 1) - 1;
      if (left > 0) claims.set(date, left);
      else claims.delete(date);
    };
  }, []);

  useEffect(() => {
    if (!identityValid || !userId || !vault || account?.encryption !== "on" || dayClaims.current.has(today)) return;
    const controller = new AbortController();
    api<JournalEntry>(`/api/journal/${today}`, { signal: controller.signal })
      .then((entry) => setTodayWrittenValue(!isBlankEntry(entry.content)))
      .catch(() => {});
    return () => controller.abort();
  }, [account?.encryption, api, identityValid, pathname, today, userId, vault]);

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!accountMenu.current?.contains(target) && !target.closest?.("[data-account-toggle]")) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuOpen]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (searchOpen) {
        setSearchOpen(false);
      } else if (menuOpen) {
        setMenuOpen(false);
        accountButton.current?.focus();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [menuOpen, searchOpen]);

  const setTodayWritten = useCallback((value: boolean) => setTodayWrittenValue(value), []);
  const openSearch = useCallback((query = "") => { setInitialQuery(query); setSearchOpen(true); }, []);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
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
    showCollapsed(document.documentElement, next);
    try { writeCollapsed(localStorage, next); } catch {}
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
          method: "PUT", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(choice.body)
        });
        if (identity.getUserId() === userId) setStatus("Appearance saved.", "success");
        return saved;
      });
    } finally {
      setSavingTheme(false);
    }
  };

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

  const ready = isLoaded && !invalidated && identityValid && isSignedIn && !!userId && !!account;
  const signedIn = ready ? account : null;
  const name = signedIn ? signedIn.name.split(/\s+/)[0] || "there" : "";
  const email = signedIn?.email ?? "";
  const initial = name.slice(0, 1).toUpperCase();
  const visibleDark = ready && (settings.appearanceMode === "dark" || (settings.appearanceMode === "system" && matchMedia("(prefers-color-scheme: dark)").matches));
  const encryption = signedIn?.encryption;
  const unlocked = !!vault && encryption === "on";
  const context = signedIn && userId && vault ? { userId, account: signedIn, updateAccount: setAccount, signOut, api, plainApi, vault, settings, applySettings, settingsWriter, settingsLocked, acceptSettings, lockSettings, unlockSettings, suspendSettings, resumeSettings, setStatus, today, todayWritten, setTodayWritten, claimDay, openSearch, pagesAhead, pages, kept } : null;

  const unwritten = ready && todayWritten === false;
  const toggleMenu = (button: HTMLButtonElement) => { accountButton.current = button; setMenuOpen(!menuOpen); };
  const isCurrent = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const page = (active: boolean) => active ? "page" as const : undefined;
  const yearHref = `/year/${today.slice(0, 4)}`;
  const shortcut = isMac ? "⌘ K" : "Ctrl K";
  const navLinks = (kind: "side" | "tab") => navigation.map(([label, href, section]) => (
    <li key={href}>
      <PageLink atOnce className={kind === "side" ? styles.navLink : styles.tab} href={section === "journal" && pagesAhead ? todayHref() : href} hrefNow={section === "journal" && pagesAhead ? todayHref : undefined} aria-current={page(isCurrent(href))}>
        {sectionIcon(section)}
        <span className={styles.navLabel}>{label}</span>
        {section === "journal" && unwritten && <><span className="visually-hidden">, today not written yet</span><i className={styles.dot} aria-hidden="true" /></>}
      </PageLink>
    </li>
  ));
  const reviewLinks = (close?: () => void) => <ul className={styles.navList}>
    <li><Link className={styles.navLink} href="/week" aria-current={page(pathname === "/week")} onClick={close}>{icons.calendar}<span className={styles.navLabel}>This week</span></Link></li>
    <li><Link className={styles.navLink} href={yearHref} aria-current={page(pathname.startsWith("/year/"))} onClick={close}>{icons.year}<span className={styles.navLabel}>This year</span></Link></li>
    <li><Link className={styles.navLink} href="/life" aria-current={page(pathname === "/life")} onClick={close}>{icons.life}<span className={styles.navLabel}>Life in weeks</span></Link></li>
  </ul>;
  const accountToggle = (className: string, children: ReactNode, label?: string) => signedIn ? (
    <button className={className} type="button" data-account-toggle="" aria-expanded={menuOpen} aria-controls="account-menu" aria-label={label} onClick={(event) => toggleMenu(event.currentTarget)}>
      {children}
    </button>
  ) : <button className={`${className} ${styles.waiting}`} type="button" disabled aria-hidden="true" tabIndex={-1}>{children}</button>;
  const avatar = <span className={styles.avatar} data-initial={initial} aria-hidden="true" />;
  const closeMenu = () => setMenuOpen(false);

  return (
    <ShellContext.Provider value={context}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className={`app-shell ${styles.shell}`}>
        <header className={styles.topBar}>
          <PageLink className={styles.brand} href="/dashboard" aria-label="Nowment home">{brandMark}<span className={styles.brandName}>Nowment</span></PageLink>
          <div className={styles.topActions}>
            <button type="button" className={styles.iconButton} aria-label="Search your journal" onClick={() => openSearch()}>{icons.search}</button>
            {accountToggle(styles.iconButton, avatar, `Account menu for ${name}`)}
          </div>
        </header>
        <aside className={styles.sidebar} id="app-sidebar" aria-label="Sidebar">
          <div className={styles.sideTop}>
            <PageLink className={styles.brand} href="/dashboard" aria-label="Nowment home">{brandMark}<span className={styles.brandName}>Nowment</span></PageLink>
            <button type="button" className={styles.collapse} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} aria-controls="app-sidebar" onClick={toggleCollapsed}>{icons.panel}</button>
          </div>
          <button type="button" className={styles.searchButton} aria-label="Search your journal" aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"} onClick={() => openSearch()}>
            {icons.search}<span className={styles.searchLabel}>Search</span><kbd className={styles.kbd} data-keys={shortcut} aria-hidden="true" />
          </button>
          <nav aria-label="Primary navigation"><ul className={styles.navList}>{navLinks("side")}</ul></nav>
          <nav className={styles.group} aria-labelledby="shell-reviews">
            <p className={styles.groupTitle} id="shell-reviews">Reviews</p>
            {reviewLinks()}
          </nav>
          <div className={styles.foot}>
            <Link className={styles.navLink} href="/settings" aria-current={page(isCurrent("/settings"))}>{icons.settings}<span className={styles.navLabel}>Settings</span></Link>
            {accountToggle(styles.accountButton, <>
              {avatar}
              <span className={styles.accountName}><span className="visually-hidden">Account menu for </span><strong>{name || "\u00a0"}</strong><span className="visually-hidden">, </span><small>{email || "\u00a0"}</small></span>
              <span className={styles.chevron} aria-hidden="true">{icons.right}</span>
            </>)}
          </div>
        </aside>
        <div className={styles.content}>
          {outdated && <div className={styles.banner}><UpdateBanner /></div>}
          <main id="main-content" tabIndex={-1} aria-busy={ready ? undefined : true}>
            {loadError
              ? <div className="configuration-error" role="alert"><p>Unable to load your account.</p><button type="button" className="secondary" onClick={() => location.reload()}>Retry</button></div>
              : ready && encryption === "none"
                ? <RecoveryKeySetup email={signedIn!.email} userId={Number(userId)} onDone={() => location.reload()} />
                : ready && journalKey === null
                  ? <UnlockJournal email={signedIn!.email} userId={Number(userId)} onUnlocked={readJournalKey} onSignOut={signOut} />
                  : ready && vault && encryption === "migrating"
                    ? <EncryptingJournal api={plainApi} vault={vault} onDone={reloadPage} />
                    : ready && unlocked
                      ? <>
                        {drafts.length > 0 && <p role="status" className={`note ${styles.drafts}`}>Unsaved writing on this device: {drafts.map((l, i) => <Fragment key={l.href}>{i ? ", " : ""}<Link href={l.href}>{l.label}</Link></Fragment>)}</p>}
                        {children}
                      </>
                      : <ShellSkeleton pathname={pathname} />}
          </main>
        </div>
        <nav className={styles.tabBar} aria-label="Primary navigation"><ul className={styles.tabList}>{navLinks("tab")}</ul></nav>
      </div>
      {signedIn && menuOpen && (
        <div className={styles.menu} id="account-menu" ref={accountMenu} role="region" aria-label="Account">
          <p className={styles.menuHead}><strong>{signedIn.name}</strong><small>{email}</small></p>
          <p className={styles.menuTitle} id="appearance-label">Appearance</p>
          <div ref={themeGroup} role="radiogroup" aria-labelledby="appearance-label" onKeyDown={moveTheme}>
            {themeChoices.map(([mode, label, icon], index) => (
              <button key={mode} type="button" role="radio" tabIndex={index === Math.max(themeChoices.findIndex(([m]) => m === settings.appearanceMode), 0) ? 0 : -1} aria-checked={settings.appearanceMode === mode} disabled={themeDisabled} onClick={() => chooseTheme(mode)}>
                {icons[icon]}{label}{settings.appearanceMode === mode && <span className={styles.check}>{icons.check}</span>}
              </button>
            ))}
          </div>
          <div className={styles.menuReviews}>
            <hr />
            <p className={styles.menuTitle} id="menu-reviews">Reviews</p>
            <nav aria-labelledby="menu-reviews">{reviewLinks(closeMenu)}</nav>
          </div>
          <hr />
          <Link href="/settings" onClick={closeMenu}>Settings</Link>
          <Link href="/help" onClick={closeMenu}>Help</Link>
          <InstallButton />
          <button type="button" onClick={signOut}>Sign out</button>
        </div>
      )}
      {signedIn && confirmSignOut && <ConfirmDialog title="Sign out and lose unsaved writing?" description="This device has unsaved writing. Signing out deletes it from this device." confirmLabel="Sign out and delete unsaved writing" onClose={() => setConfirmSignOut(false)} onConfirm={signOutNow} />}
      {signedIn && userId && vault && <SearchPalette open={searchOpen} initialQuery={initialQuery} dark={visibleDark} onClose={() => setSearchOpen(false)} onToggleTheme={() => chooseTheme(visibleDark ? "light" : "dark")} />}
      <div id="status" role="status" aria-live="polite" data-state={status.state}>{status.message}</div>
    </ShellContext.Provider>
  );
}
