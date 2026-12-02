import type { ReactNode } from "react";

const svg = (paths: ReactNode) => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon">{paths}</svg>;

export const leafIcons = {
  refresh: svg(<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v4h-4" />),
  chevronDown: svg(<path d="m6 9.5 6 6 6-6" />),
  history: svg(<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4h4M12 8v4.5l3 2" />),
  format: svg(<path d="M4 7V5h10v2M9 5v12M7 17h4M14 12h6M14 16h6M14 20h6" />),
  expand: svg(<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />)
};
