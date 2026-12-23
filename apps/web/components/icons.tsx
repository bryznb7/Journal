import type { ReactNode } from "react";

export type Section = "home" | "journal" | "memories" | "thoughts" | "wishlist";

const svg = (paths: ReactNode) => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon">{paths}</svg>;

export const icons = {
  home: svg(<><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></>),
  journal: svg(<path d="m5 19 3.5-.8L19 7.7a2.1 2.1 0 0 0-3-3L5.5 15.2zM14.5 6.2l3.3 3.3M4 21h16" />),
  memories: svg(<><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v14H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 6.5v14M8 8h8M8 12h6" /></>),
  thoughts: svg(<path d="M9 18h6M10 21h4M8.5 15.5C6.3 14.2 5 12 5 9.5a7 7 0 1 1 14 0c0 2.5-1.3 4.7-3.5 6" />),
  wishlist: svg(<path d="M20.8 4.6a5.2 5.2 0 0 0-7.4 0L12 6l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 20.8l8.8-8.8a5.2 5.2 0 0 0 0-7.4Z" />),
  search: svg(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>),
  sun: svg(<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></>),
  moon: svg(<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />),
  system: svg(<><rect x="3" y="4.5" width="18" height="12" rx="2" /><path d="M8.5 20h7M12 16.5V20" /></>),
  calendar: svg(<><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
  left: svg(<path d="m14.5 6-6 6 6 6" />),
  right: svg(<path d="m9.5 6 6 6-6 6" />),
  plus: svg(<path d="M12 5v14M5 12h14" />),
  flame: svg(<path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.3 2.4-5.4 3.6-8.3.4 1.9 1.4 3 2.5 3.6C12 7 13 4.6 15 3c-.2 3 3.5 5.6 3.5 10.6 0 4.6-2.8 7.4-6.5 7.4Z" />),
  menu: svg(<path d="M4 7h16M4 12h16M4 17h16" />),
  check: svg(<path d="m5 12.5 4.5 4.5L19 7.5" />),
  panel: svg(<><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M9.5 4.5v15" /></>),
  alert: svg(<><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.5M12 17.2v.1" /></>),
  close: svg(<path d="m6 6 12 12M18 6 6 18" />),
  life: svg(<path d="M5 5h2v2H5zM11 5h2v2h-2zM17 5h2v2h-2zM5 11h2v2H5zM11 11h2v2h-2zM17 11h2v2h-2zM5 17h2v2H5zM11 17h2v2h-2z" />),
  year: svg(<><rect x="3.5" y="4" width="17" height="16" rx="2.5" /><path d="M7.5 9h2M11 9h2M14.5 9h2M7.5 12.5h2M11 12.5h2M14.5 12.5h2M7.5 16h2M11 16h2" /></>),
  print: svg(<><path d="M7 8.5V4h10v4.5" /><rect x="3.5" y="8.5" width="17" height="8" rx="2" /><path d="M7 14h10v6H7z" /></>),
  photo: svg(<><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m20.5 16-5-5-8 8" /></>),
  lock: svg(<><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>),
  eyeOff: svg(<><path d="m3 3 18 18" /><path d="M10.6 5.1Q11.3 5 12 5c5 0 8.5 4.5 9.5 7a13 13 0 0 1-2.6 3.8M6.6 6.6C4.6 8 3.2 10 2.5 12c1 2.5 4.5 7 9.5 7 1.8 0 3.4-.6 4.8-1.4" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>),
  upload: svg(<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 20h14" />),
  download: svg(<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" />),
  settings: svg(<><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" /></>)
} satisfies Record<string, ReactNode>;

export const sectionIcon = (section: Section): ReactNode => icons[section];

export const brandMark = (
  <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" className="logo-mark">
    <path d="M9 10A2 2 0 0 1 11 8H15.5A2 2 0 0 1 17.2 9L31 30.5V22A2 2 0 0 1 33 20H37A2 2 0 0 1 39 22V38A2 2 0 0 1 37 40H32.5A2 2 0 0 1 30.8 39L17 17.5V38A2 2 0 0 1 15 40H11A2 2 0 0 1 9 38Z" />
    <path className="logo-mark-dot" d="M30.5 11.5A4.5 4.5 0 1 0 39.5 11.5A4.5 4.5 0 1 0 30.5 11.5Z" />
  </svg>
);
