import type { ReactNode } from "react";
import { PageHeading } from "./page-heading";

export function PageHead({ icon, title, sub, children }: { icon: ReactNode; title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="page-bar">
      <span className="badge">{icon}</span>
      <div className="page-title"><PageHeading>{title}</PageHeading><p className="sub">{sub}</p></div>
      {children}
    </div>
  );
}
