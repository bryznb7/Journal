"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode, type Ref } from "react";
import { useDaybook } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { PageHead } from "../../components/page-head";
import type { DeviceSession, DeviceSessions } from "../../lib/sessions";
import type { TwoFactorStatus } from "../../lib/two-factor";
import type { Reminder } from "../../lib/types";
import {
  appearanceValue, categoryFromHash, categoryHref, defaultCategory, devicesValue, pageOf, reminderValue, twoFactorValue,
  type CategoryKey, type SettingsPageName
} from "./settings-model";
import styles from "./settings-frame.module.css";

const glyph = (paths: ReactNode) => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{paths}</svg>;

export const glyphs = {
  appearance: glyph(<><circle cx="12" cy="12" r="8" /><path d="M12 4v16M12 7.5h4M12 11h5.5M12 14.5h5M12 18h3" /></>),
  reminder: glyph(<><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>),
  life: glyph(<><circle cx="6.5" cy="6.5" r="1.2" /><circle cx="12" cy="6.5" r="1.2" /><circle cx="17.5" cy="6.5" r="1.2" /><circle cx="6.5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="17.5" cy="12" r="1.2" /><circle cx="6.5" cy="17.5" r="1.2" /><circle cx="12" cy="17.5" r="1.2" /></>),
  backup: glyph(<><rect x="3.5" y="4.5" width="17" height="5" rx="1.5" /><path d="M5 9.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9.5M10 13.5h4" /></>),
  import: glyph(<><path d="M12 3.5v10M8 9.5l4 4 4-4" /><path d="M4.5 14v3.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V14" /></>),
  markdown: glyph(<><path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-10z" /><path d="M14 3.5v5h5M12 11.5v6M9.5 15l2.5 2.5 2.5-2.5" /></>),
  print: glyph(<><path d="M7 8.5V4h10v4.5" /><rect x="3.5" y="8.5" width="17" height="8" rx="2" /><path d="M7 14h10v6H7z" /></>),
  security: glyph(<><path d="M12 3.5 5 6v5.5c0 4.3 3 7.6 7 9 4-1.4 7-4.7 7-9V6z" /><path d="m9 12 2.2 2.2 4.3-4.2" /></>),
  devices: glyph(<><rect x="2.5" y="5" width="13" height="9" rx="1.5" /><path d="M1.5 17.5h15" /><rect x="17.5" y="8.5" width="5" height="10.5" rx="1.2" /></>),
  password: glyph(<><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16 7l2.5 2.5" /></>),
  laptop: glyph(<><rect x="4.5" y="5" width="15" height="10" rx="1.5" /><path d="M2.5 18.5h19" /></>),
  phone: glyph(<><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 17.5h2" /></>),
  signOut: glyph(<><path d="M14 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H14" /><path d="M10 12h10M16.5 8.5 20 12l-3.5 3.5" /></>)
};

type Summary = {
  twoFactor: TwoFactorStatus | null;
  twoFactorError: string;
  setTwoFactor(status: TwoFactorStatus): void;
  sessions: DeviceSession[] | null;
  sessionsError: string;
  sessionsAt: Date;
  setSessions(update: (sessions: DeviceSession[] | null) => DeviceSession[] | null): void;
  reportReminder(reminder: Reminder): void;
};

const SummaryContext = createContext<Summary | null>(null);

export function useSettingsSummary(): Summary {
  const value = useContext(SummaryContext);
  if (!value) throw new Error("useSettingsSummary must be used inside SettingsFrame.");
  return value;
}

const hashListeners = new Set<() => void>();
function subscribeHash(listener: () => void) {
  hashListeners.add(listener);
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => {
    hashListeners.delete(listener);
    window.removeEventListener("hashchange", listener);
    window.removeEventListener("popstate", listener);
  };
}
const readHash = () => window.location.hash;
const serverHash = () => "";

function showHash(key: CategoryKey | null) {
  window.history.pushState(null, "", key ? `#${key}` : window.location.pathname + window.location.search);
  for (const listener of hashListeners) listener();
}

const wideQuery = "(min-width: 768px)";
function subscribeWide(listener: () => void) {
  const query = window.matchMedia(wideQuery);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
const readWide = () => window.matchMedia(wideQuery).matches;
const serverWide = () => true;

const writingRows: { key: CategoryKey; label: string }[] = [
  { key: "appearance", label: "Appearance" },
  { key: "reminder", label: "Daily reminder" },
  { key: "life", label: "Life in weeks" },
  { key: "backup", label: "Backup and restore" },
  { key: "import", label: "Import" },
  { key: "markdown", label: "Export as Markdown" },
  { key: "print", label: "Print or save as PDF" }
];
const accountRows: { key: CategoryKey; label: string }[] = [
  { key: "security", label: "Security" },
  { key: "devices", label: "Signed-in devices" }
];

const titles: Record<SettingsPageName, { title: string; sub: string }> = {
  settings: { title: "Settings", sub: "Set up your writing space and keep it safely backed up." },
  account: { title: "Account", sub: "Your name, how you sign in, and where you are signed in." }
};

const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function SettingsFrame({ page, children }: { page: SettingsPageName; children(open: CategoryKey): ReactNode }) {
  const { api, account, settings, signOut } = useDaybook();
  const hash = useSyncExternalStore(subscribeHash, readHash, serverHash);
  const wide = useSyncExternalStore(subscribeWide, readWide, serverWide);
  const chosen = categoryFromHash(page, hash);
  const open = chosen ?? (wide ? defaultCategory[page] : null);
  const list = useRef<HTMLElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const moved = useRef<{ to: CategoryKey | null; from: CategoryKey | null } | null>(null);

  const [twoFactor, setTwoFactor] = useState<TwoFactorStatus | null>(null);
  const [twoFactorError, setTwoFactorError] = useState("");
  const [sessions, setSessionList] = useState<DeviceSession[] | null>(null);
  const [sessionsError, setSessionsError] = useState("");
  const [sessionsAt, setSessionsAt] = useState(() => new Date());
  const [reminder, setReminder] = useState<Reminder | null>(null);
  const reminderReported = useRef(false);

  useEffect(() => {
    let active = true;
    api<TwoFactorStatus>("/api/account/two-factor", { cache: "no-store" })
      .then((body) => { if (active) setTwoFactor(body); })
      .catch((reason: Error) => { if (active) setTwoFactorError(reason.message); });
    api<DeviceSessions>("/api/account/sessions", { cache: "no-store" })
      .then((body) => { if (active) { setSessionList(body.sessions); setSessionsAt(new Date()); } })
      .catch((reason: Error) => { if (active) setSessionsError(reason.message); });
    api<Reminder>("/api/reminder")
      .then((body) => { if (active && !reminderReported.current) setReminder(body); })
      .catch(() => {});
    return () => { active = false; };
  }, [api]);

  const reportReminder = useCallback((value: Reminder) => { reminderReported.current = true; setReminder(value); }, []);
  const setSessions = useCallback((update: (value: DeviceSession[] | null) => DeviceSession[] | null) => setSessionList(update), []);
  const summary: Summary = { twoFactor, twoFactorError, setTwoFactor, sessions, sessionsError, sessionsAt, setSessions, reportReminder };

  useEffect(() => {
    const move = moved.current;
    moved.current = null;
    if (!move || wide) return;
    if (move.to) {
      window.scrollTo(0, 0);
      detail.current?.querySelector<HTMLElement>("h2")?.focus();
    } else if (move.from) {
      list.current?.querySelector<HTMLElement>(`[data-key="${move.from}"]`)?.focus();
    }
  });

  const select = (event: MouseEvent, key: CategoryKey | null) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    moved.current = { to: key, from: open };
    showHash(key);
  };

  const values: Partial<Record<CategoryKey, string | null>> = {
    appearance: appearanceValue(settings.appearanceMode),
    reminder: reminderValue(reminder),
    security: twoFactorValue(twoFactor ? twoFactor.enabled : null),
    devices: devicesValue(sessions ? sessions.length : null)
  };

  const target = (key: CategoryKey, className: string, content: ReactNode) => {
    const current = key === open ? "page" as const : undefined;
    return pageOf(key) === page
      ? <a href={`#${key}`} className={className} data-key={key} aria-current={current} onClick={(event) => select(event, key)}>{content}</a>
      : <Link href={categoryHref(key)} className={className} data-key={key} aria-current={current}>{content}</Link>;
  };

  const row = ({ key, label }: { key: CategoryKey; label: string }) => {
    const value = values[key];
    return <li key={key}>{target(key, styles.row, <>
      <span className={styles.rowIcon}>{glyphs[key as keyof typeof glyphs]}</span>
      <span className={styles.rowLabel}>{label}</span>
      {value && <span className={styles.rowValue}><span className="visually-hidden">, </span>{value}</span>}
      <span className={styles.chev}>{icons.right}</span>
    </>)}</li>;
  };

  const { title, sub } = titles[page];

  return <SummaryContext.Provider value={summary}>
    <div className={`${styles.page} ${chosen ? styles.detailOpen : ""}`}>
      <div className={styles.header}><PageHead title={title} sub={sub} /></div>

      <nav ref={list} className={`leaf ${styles.list}`} aria-label="Settings categories">
        {target("profile", styles.profile, <>
          <span className={styles.avatar} aria-hidden="true">{account.name.slice(0, 1).toUpperCase()}</span>
          <span className={styles.profileText}>
            <span className={styles.profileName}>{account.name}</span>
            <span className={styles.profileEmail}>{account.email}</span>
          </span>
          <span className={styles.chev}>{icons.right}</span>
        </>)}
        <div className={styles.group}>
          <p id="settings-group-writing" className={styles.groupTitle}>Writing space</p>
          <ul className={styles.rows} aria-labelledby="settings-group-writing">{writingRows.map(row)}</ul>
        </div>
        <div className={styles.group}>
          <p id="settings-group-account" className={styles.groupTitle}>Account</p>
          <ul className={styles.rows} aria-labelledby="settings-group-account">{accountRows.map(row)}</ul>
        </div>
        <div className={styles.group}>
          <button type="button" className={styles.row} onClick={signOut}>
            <span className={styles.rowIcon}>{glyphs.signOut}</span>
            <span className={styles.rowLabel}>Sign out</span>
          </button>
        </div>
      </nav>

      {open && <div ref={detail} className={styles.detail}>
        <a href={page === "settings" ? "/settings" : "/account"} className={styles.back} onClick={(event) => select(event, null)}>
          {icons.left}<span>{title}</span>
        </a>
        {children(open)}
      </div>}
    </div>
  </SummaryContext.Provider>;
}

export function Pane({ id, title, text, headingRef, children }: { id: string; title: string; text: ReactNode; headingRef?: Ref<HTMLHeadingElement>; children: ReactNode }) {
  return <section className={`leaf ${styles.pane}`} aria-labelledby={id}>
    <PaneHead id={id} title={title} text={text} headingRef={headingRef} />
    {children}
  </section>;
}

function PaneHead({ id, title, text, headingRef }: { id: string; title: string; text: ReactNode; headingRef?: Ref<HTMLHeadingElement> }) {
  return <div className={styles.paneHead}>
    <h2 id={id} ref={headingRef} tabIndex={-1} className={styles.paneTitle}>{title}</h2>
    <p className={styles.paneText}>{text}</p>
  </div>;
}

export function Row({ label, help, htmlFor, children, wide }: { label: string; help?: ReactNode; htmlFor?: string; children?: ReactNode; wide?: boolean }) {
  return <div className={`${styles.setting} ${wide ? styles.settingWide : ""}`}>
    <div className={styles.settingText}>
      {htmlFor ? <label htmlFor={htmlFor} className={styles.settingLabel}>{label}</label> : <p className={styles.settingLabel}>{label}</p>}
      {help && <p className={styles.settingHelp}>{help}</p>}
    </div>
    {children && <div className={styles.control}>{children}</div>}
  </div>;
}

export type SaveState = "saving" | "saved" | null;

export function SaveNote({ state, id }: { state: SaveState; id?: string }) {
  return <p id={id} className={styles.saveNote} role="status">
    {state === "saving" && "Saving…"}
    {state === "saved" && <>{icons.check}Saved</>}
  </p>;
}

export const frameStyles = styles;
