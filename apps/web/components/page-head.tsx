import type { ReactNode } from "react";
import { PageHeading } from "./page-heading";
import { sectionIcon, type Section } from "./icons";

export function PageHead({ section, title, sub, children }: { section: Section; title: string; sub: string; children?: ReactNode }) {
  return (
    <div className={`page-bar s-${section}`}>
      <span className="badge">{sectionIcon(section)}</span>
      <div className="page-title"><PageHeading>{title}</PageHeading><p className="sub">{sub}</p></div>
      {children}
    </div>
  );
}
