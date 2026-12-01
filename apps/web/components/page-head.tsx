import type { ReactNode } from "react";
import type { Section } from "./icons";
import { PageHeading } from "./page-heading";

export function PageHead({ section, title, sub, children }: { section?: Section; title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="page-bar" data-section={section}>
      <div className="page-title"><PageHeading>{section && <span className="tab" aria-hidden="true" />}{title}</PageHeading><p className="sub">{sub}</p></div>
      {children}
    </div>
  );
}
