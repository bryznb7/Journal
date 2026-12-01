import { icons } from "../../components/icons";
import Link from "next/link";
import { InstallButton } from "../../components/install-button";
import { HomeMockup, JournalMockup, MemoriesMockup, ThoughtsMockup, WishlistMockup } from "./mockups";
import { PublicShell } from "./public-shell";

const STOPS = [
  { key: "thoughts", label: "Thoughts", verb: "Capture.", title: "Capture ideas and sort them by types you define.", body: "Jot a thought down when it arrives. Make your own types, then filter by them later.", Mockup: ThoughtsMockup },
  { key: "wishlist", label: "Wishlist", verb: "Plan.", title: "Keep the things you want, and tick them off when they’re done.", body: "List what you want to do or have, track your progress, and check items off as you finish them.", Mockup: WishlistMockup },
  { key: "memories", label: "Memories", verb: "Remember.", title: "See what you wrote on this day in past years.", body: "Each day, Dearo gathers what you wrote on the same date in earlier years into one timeline.", Mockup: MemoriesMockup },
  { key: "home", label: "Home", verb: "Look back.", title: "See your whole year at a glance.", body: "A heatmap of the days you wrote, bars for how much you wrote, and your current streak.", Mockup: HomeMockup }
] as const;

export function LandingPage() {
  return (
    <PublicShell>
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-hero-text">
          <h1 className="public-h1" id="landing-title">Write a better tomorrow.</h1>
          <div className="landing-hero-row">
            <p className="public-lede">A private daily journal that remembers your past years, keeps your thoughts in order and tracks what you want next.</p>
            <div className="landing-actions">
              <Link className="button-link primary" href="/sign-up">Create account</Link>
              <Link className="button-link" href="/sign-in">Sign in</Link>
              <InstallButton className="button-link" />
            </div>
          </div>
        </div>
        <div className="landing-hero-figure">
          <div className="landing-page-mock"><JournalMockup /></div>
          <p className="landing-caption">One page a day, saved as you type.</p>
        </div>
      </section>
      <div className="landing-spine">
        {STOPS.map(({ key, label, verb, title, body, Mockup }) => (
          <section key={key} className="landing-stop">
            <div className="landing-stop-text">
              <span className="landing-tag"><span className="mark">{icons[key]}</span>{label}</span>
              <h2 className="landing-verb">{verb}</h2>
              <p className="landing-stop-title">{title}</p>
              <p>{body}</p>
            </div>
            <div><Mockup /></div>
          </section>
        ))}
      </div>
      <section className="landing-data">
        <div className="landing-data-text">
          <h2>Your data stays yours.</h2>
          <p>Export everything you’ve written to a backup file, and restore it later. Restoring replaces what’s there.</p>
          <p>Delete your account with your current password, and everything you wrote goes with it.</p>
          <p>Free to use. For ages 13 and up. Run by an individual, not a company. Read the <a href="/privacy">Privacy Policy</a>.</p>
        </div>
        <div className="landing-cta">
          <h3>Start your journal.</h3>
          <Link className="button-link primary" href="/sign-up">Create account</Link>
          <p>We’ll email you a link to confirm your address.</p>
        </div>
      </section>
    </PublicShell>
  );
}
