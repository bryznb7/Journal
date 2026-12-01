import type { ReactNode } from "react";
import Link from "next/link";
import { logo } from "../../components/icons";
import { ThemeToggle } from "./theme-toggle";

// The landing page passes accountLinks={false}: its hero carries Create account and Sign in, so the header does not repeat them.
export function PublicShell({ children, accountLinks = true }: { children: ReactNode; accountLinks?: boolean }) {
  return <>
    <header className="public-nav">
      <div className="public-wrap">
        <Link className="brand" href="/"><span aria-hidden="true">{logo}</span><span className="brand-name">Dearo</span></Link>
        {accountLinks && <nav aria-label="Account" className="public-nav-links">
          <Link className="public-text-link" href="/sign-in">Sign in</Link>
          <Link className="button-link primary" href="/sign-up">Create account</Link>
        </nav>}
      </div>
    </header>
    <main className="public-wrap">{children}</main>
    <footer className="public-footer">
      <div className="public-wrap public-footer-inner">
        <div className="brand"><span aria-hidden="true">{logo}</span><span className="brand-name">Dearo</span></div>
        <p>A private daily journal.</p>
        <nav aria-label="Legal" className="public-footer-links"><a href="/help">Help</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
        <ThemeToggle />
        <p>© {new Date().getFullYear()} Dearo</p>
      </div>
    </footer>
  </>;
}
