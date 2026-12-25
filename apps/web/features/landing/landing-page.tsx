import Link from "next/link";
import { icons } from "../../components/icons";
import { InstallButton } from "../../components/install-button";
import styles from "./landing-page.module.css";
import { HeroLeaf, HomeMockup } from "./mockups";
import { PublicShell } from "./public-shell";

const INVITATION = "/help#invitation";

const TRUST = ["Free to use", "No ads or tracking", "On your phone and computer"];

const FEATURES = [
  { title: "One page a day", body: "Answer the day’s question or write freely. Every page saves as you type, and today’s page works offline.", icon: icons.journal },
  { title: "On this day", body: "Read what you wrote on the same date in earlier years.", icon: icons.memories },
  { title: "Thoughts and goals", body: "Keep ideas and goals beside your days, with your own types and tags.", icon: icons.thoughts },
  { title: "Photos, audio and places", body: "Add a picture, an audio clip or where you were to any day or thought.", icon: icons.photo },
  { title: "Your week and year", body: "See which days you wrote and how much, as totals. No streaks to keep.", icon: icons.year },
  { title: "Bring your old journal", body: "Import past writing from Day One, Journey, Markdown or text files.", icon: icons.upload }
];

const PRIVACY = [
  { title: "End-to-end encrypted", body: "Your writing, places, photos and audio are encrypted in your browser before they are sent, so the operator cannot read them. Dates and word counts are not encrypted.", icon: icons.lock },
  { title: "No tracking", body: "No analytics, ads or tracking. Nothing is sold or used for advertising.", icon: icons.eyeOff },
  { title: "Yours to take or delete", body: "Export a backup or Markdown whenever you like. Deleting your account deletes your data, and backup copies are gone within about 3 months.", icon: icons.download }
];

function Actions() {
  return <div className={styles.cta}>
    <div className={styles.actions}>
      <Link className="button-link primary" href={INVITATION}>Ask for an invitation</Link>
      <Link className="button-link secondary" href="/sign-in">Sign in</Link>
    </div>
    <Link className={`plain ${styles.inviteLink}`} href="/sign-up">Invited already? Create your account{icons.right}</Link>
  </div>;
}

export function LandingPage() {
  return (
    <PublicShell>
      <section className={styles.hero} aria-labelledby="landing-title">
        <div className={styles.heroText}>
          <p className={styles.eyebrow}>{icons.lock}End-to-end encrypted</p>
          <h1 className={styles.h1} id="landing-title">A private daily journal, one page a day.</h1>
          <p className={styles.lede}>Write a few lines each day, add photos, audio and places, and read what you wrote on this date in earlier years.</p>
          <Actions />
          <ul className={styles.trust}>
            {TRUST.map((item) => <li key={item}>{icons.check}{item}</li>)}
          </ul>
        </div>
        <HeroLeaf />
      </section>

      <section className={styles.section} aria-labelledby="landing-home">
        <div className={styles.intro}>
          <h2 id="landing-home" className={styles.h2}>Today’s page, and the days around it.</h2>
          <p className={styles.body}>Home opens on today’s page, beside your last seven days, what you wrote a year ago and the days before.</p>
        </div>
        <HomeMockup />
      </section>

      <section className={styles.section} aria-labelledby="landing-features">
        <div className={styles.intro}>
          <h2 id="landing-features" className={styles.h2}>Everything a journal needs, nothing it doesn’t.</h2>
        </div>
        <ul className={styles.features}>
          {FEATURES.map(({ title, body, icon }) => (
            <li key={title} className={styles.feature}>
              <span className={styles.icon}>{icon}</span>
              <h3 className={styles.h3}>{title}</h3>
              <p className={styles.featureBody}>{body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.band} aria-labelledby="landing-privacy">
        <div className={styles.bandHead}>
          <h2 id="landing-privacy" className={styles.h2}>Private by design.</h2>
          <p className={styles.bandNote}>Free to use. For ages 13 and up. Run by an individual, not a company.</p>
          <Link className="button-link" href="/privacy">Read the Privacy Policy{icons.right}</Link>
        </div>
        <ul className={styles.points}>
          {PRIVACY.map(({ title, body, icon }) => (
            <li key={title} className={styles.point}>
              <span className={styles.bandIcon}>{icon}</span>
              <h3 className={styles.h3}>{title}</h3>
              <p className={styles.pointBody}>{body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.closing} aria-labelledby="landing-close">
        <h2 id="landing-close" className={styles.h2}>Start your first page.</h2>
        <p className={styles.body}>Nowment is by invitation. Ask the person who runs it to add your email address, then create your account with it.</p>
        <Actions />
        <InstallButton className="secondary" />
      </section>
    </PublicShell>
  );
}
