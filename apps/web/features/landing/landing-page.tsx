import Link from "next/link";
import type { ReactNode } from "react";
import { icons } from "../../components/icons";
import { InstallButton } from "../../components/install-button";
import { legalValues } from "../../lib/legal";
import styles from "./landing-page.module.css";
import { TomorrowDate } from "./local-date";
import { HeroLeaf, HomeMockup, KeepCrop, LookBackCrop, RememberCrop, SettingsCrop, WriteCrop } from "./mockups";
import { PublicShell } from "./public-shell";

const INVITATION = "/help#invitation";

const PARTS = [
  { key: "write", title: "Write", mark: "markRed", lead: "One page a day, saved as you type.", body: "Start from the day’s question or ask for another. Each day keeps its earlier versions, and today’s page can be written without a connection.", Crop: WriteCrop },
  { key: "keep", title: "Keep", mark: "markBlue", lead: "Thoughts and a wishlist beside your days.", body: "Jot a thought down with a type you define and a few tags. List what you want to do or have, and track your progress.", Crop: KeepCrop },
  { key: "remember", title: "Remember", mark: "markAmber", lead: "This date, in the years before.", body: "Each day, Dearo gathers what you wrote on the same date in earlier years, so you can read it again.", Crop: RememberCrop },
  { key: "look-back", title: "Look back", mark: "markRed", lead: "Your week and your year, in plain sentences.", body: "See which days you wrote and how much, as totals. No streaks to keep.", Crop: LookBackCrop }
] as const;

const FACTS = [
  { title: "Who can read it", body: "Only you. Your writing, places, photos and audio are encrypted in your browser before they are sent, so the operator cannot read them. Dates and word counts are not encrypted." },
  { title: "No tracking", body: "No analytics, ads or tracking. Nothing is sold or used for advertising." },
  { title: "Yours to take or delete", body: "Export a backup or Markdown whenever you like. Deleting your account deletes your data, and backup copies expire within about 8 weeks." }
];

function Actions({ children }: { children?: ReactNode }) {
  return <>
    <div className={styles.actions}>
      <Link className="button-link primary" href={INVITATION}>Ask for an invitation</Link>
      <Link className="button-link secondary" href="/sign-in">Sign in</Link>
    </div>
    <Link className={`plain ${styles.inviteLink}`} href="/sign-up">Invited already? Create your account{icons.right}</Link>
    {children}
  </>;
}

const anyHost = "the person who runs this Dearo";

export function landingHost(env: { [name: string]: string | undefined }) {
  try {
    return legalValues(env).host ?? anyHost;
  } catch {
    return anyHost;
  }
}

export function LandingPage({ env = process.env }: { env?: { [name: string]: string | undefined } }) {
  const host = landingHost(env);
  return (
    <PublicShell accountLinks={false}>
      <section className={styles.hero} aria-labelledby="landing-title">
        <div className={styles.heroText}>
          <h1 className={styles.h1} id="landing-title">A private daily journal, one page a day.</h1>
          <p className={styles.lede}>Write a few lines under the day’s question, keep your thoughts and wishlist beside them, and read what you wrote on this date in earlier years.</p>
          <Actions>
            <p className={styles.note}>Accounts are by invitation: the person who runs this Dearo adds your email address.</p>
          </Actions>
        </div>
        <HeroLeaf />
      </section>

      <section className={styles.section} aria-labelledby="landing-home">
        <div className={styles.split}>
          <h2 id="landing-home" className={styles.h2}>Home is where today’s page opens.</h2>
          <p className={styles.body}>Write straight onto today’s page. Beside it: your last seven days, what you wrote a year ago and the days before this one.</p>
        </div>
        <HomeMockup />
      </section>

      <section className={styles.section} aria-labelledby="landing-parts">
        <h2 id="landing-parts" className={styles.h2}>Write, keep, remember, look back.</h2>
        <ul className={styles.parts}>
          {PARTS.map(({ key, title, mark, lead, body, Crop }) => (
            <li key={key} className={styles.part}>
              <div className={styles.partText}>
                <h3 className={`${styles.partTitle} ${styles[mark]}`}>{title}</h3>
                <p className={styles.partLead}>{lead}</p>
                <p className={styles.partBody}>{body}</p>
              </div>
              <Crop />
            </li>
          ))}
        </ul>
      </section>

      <section className={`${styles.section} ${styles.privacy}`} aria-labelledby="landing-privacy">
        <div className={styles.privacyText}>
          <h2 id="landing-privacy" className={styles.h2}>Run by an individual, not a company.</h2>
          <p className={styles.body}>Free to use. For ages 13 and up. Here is what happens to what you write.</p>
          <Link className="button-link secondary" href="/privacy">Read the Privacy Policy{icons.right}</Link>
        </div>
        <SettingsCrop />
        <ul className={styles.facts}>
          <li className={styles.fact}>
            <h3 className={styles.factTitle}>Where it is kept</h3>
            <p className={styles.factBody}>In a PostgreSQL database on a server run by {host}. Every page is served over HTTPS.</p>
          </li>
          {FACTS.map(({ title, body }) => (
            <li key={title} className={styles.fact}>
              <h3 className={styles.factTitle}>{title}</h3>
              <p className={styles.factBody}>{body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="landing-close">
        <div className={`leaf leaf-perforated ${styles.closing}`}>
          <div className={styles.closingMain}>
            <p className={styles.closingDate}><TomorrowDate /></p>
            <h2 id="landing-close" className={styles.h2}>A new page is waiting.</h2>
            <p className={styles.body}>Ask for an invitation. Once the person who runs this Dearo has added your email address, sign up with it and we will email you a link to confirm it.</p>
            <Actions />
          </div>
          <div className={styles.install}>
            <h3 className={styles.installTitle}>Put it on your phone or computer</h3>
            <ol className={styles.steps}>
              <li>Open Dearo in the browser on your phone or computer.</li>
              <li>Choose Install app where your browser offers it.</li>
              <li>In Settings, pick Light, Dark or System, and a reminder time if you would like one.</li>
            </ol>
            <InstallButton className="secondary" />
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
