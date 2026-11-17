import type { ReactNode } from "react";
import { logo } from "../../components/icons";
import { ThemeToggle } from "./theme-toggle";

export function PublicShell({ children }: { children: ReactNode }) {
  return <>
    <header className="public-nav">
      <div className="public-wrap">
        <a className="brand" href="/"><span aria-hidden="true">{logo}</span><span className="brand-name">Dearo</span></a>
        <ThemeToggle />
        <nav aria-label="Account" className="public-nav-links">
          <a className="button-link" href="/sign-in">Sign in</a>
          <a className="button-link primary" href="/sign-up">Create account</a>
        </nav>
      </div>
    </header>
    <main className="public-wrap">{children}</main>
    <footer className="public-footer">
      <div className="public-wrap public-footer-inner">
        <div className="brand"><span aria-hidden="true">{logo}</span><span className="brand-name">Dearo</span></div>
        <p>A private daily journal.</p>
        <nav aria-label="Legal" className="public-footer-links"><a href="/help">Help</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
        <p>© {new Date().getFullYear()} Dearo</p>
      </div>
    </footer>
  </>;
}
