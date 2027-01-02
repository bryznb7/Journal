"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, startTransition, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { useNowment } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { Markdown } from "../../components/markdown";
import { PageHeading } from "../../components/page-heading";
import { useResetOn } from "../../components/use-reset-on";
import { loadMarkdownDocument } from "../../lib/backup";
import { listMedia, openMedia, openMeta } from "../../lib/media";
import { dateSpan, fullDay } from "../../lib/dates";
import { placeLine } from "../../lib/place";
import { emptyRangeText, parsePrintRange, printBook, PRINT_BATCH, PRINT_FIRST, type PrintBook, type PrintDay, type PrintProblem } from "../../lib/print";
import type { BackupDocument } from "../../lib/types";
import styles from "./print-page.module.css";

type Param = string | string[] | undefined;

const problems: Record<PrintProblem, string> = {
  missing: "This print link needs a first and a last day.",
  invalid: "This print link has a date that doesn't exist.",
  order: "This print link's first day comes after its last day."
};

export type PrintPhotos = Record<string, { url: string; alt: string; caption?: string; width: number; height: number }[]>;

export const counted = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

export function PrintPage({ from, to }: { from?: Param; to?: Param }) {
  const parsed = parsePrintRange(from, to);
  if ("problem" in parsed) return <PrintProblemView problem={parsed.problem} />;
  return <PrintView from={parsed.range.from} to={parsed.range.to} />;
}

export function PrintProblemView({ problem }: { problem: PrintProblem }) {
  return <div className={styles.page}>
    <section className={`leaf ${styles.sheet}`}>
      <PageHeading className={styles.title}>Print or save as PDF</PageHeading>
      <p className={styles.problem}>{problems[problem]}</p>
      <Link className="button-link primary" href="/settings#print">Choose the days</Link>
    </section>
  </div>;
}

function PrintView({ from, to }: { from: string; to: string }) {
  const { api, plainApi, vault } = useNowment();
  const router = useRouter();
  const sheet = useRef<HTMLElement>(null);
  const [doc, setDoc] = useState<BackupDocument | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [newPages, setNewPages] = useState(false);
  const [shown, setShown] = useState(PRINT_FIRST);
  const [photos, setPhotos] = useState<PrintPhotos | null>(null);

  useResetOn([api, attempt, from, to], () => { setDoc(null); setError(""); });
  useEffect(() => {
    const controller = new AbortController();
    void loadMarkdownDocument(api, controller.signal, { from, to }).then((result) => {
      if (controller.signal.aborted) return;
      if ("doc" in result) setDoc(result.doc);
      else setError(result.error);
    });
    return () => controller.abort();
  }, [api, attempt, from, to]);

  const book = useMemo(() => (doc ? printBook(doc, { from, to }) : null), [doc, from, to]);

  useEffect(() => {
    if (!book) return;
    const controller = new AbortController();
    const urls: string[] = [];
    const days = new Set(book.days.map((day) => day.date));
    void (async () => {
      const found: PrintPhotos = {};
      try {
        const list = await listMedia(plainApi, { from, to }, controller.signal);
        for (const item of list.items) {
          if (item.kind !== "photo" || !item.date || !days.has(item.date)) continue;
          try {
            const meta = await openMeta(vault, item);
            const url = URL.createObjectURL(await openMedia(vault, item, meta, false, undefined, controller.signal));
            urls.push(url);
            (found[item.date] ??= []).push({ url, alt: meta.caption || `Photo from ${fullDay(item.date)}`, caption: meta.caption, width: meta.width ?? 2048, height: meta.height ?? 1536 });
          } catch {
            if (controller.signal.aborted) return;
          }
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      if (!controller.signal.aborted) setPhotos(found);
    })();
    return () => {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [book, from, to, plainApi, vault]);
  const total = book ? book.days.length : 0;
  useResetOn([book], () => { setShown(PRINT_FIRST); setPhotos(null); });

  useEffect(() => {
    if (shown >= total) return;
    const timer = setTimeout(() => startTransition(() => setShown((value) => value + PRINT_BATCH)), 0);
    return () => clearTimeout(timer);
  }, [shown, total]);

  useEffect(() => {
    const everything = () => flushSync(() => setShown(Infinity));
    window.addEventListener("beforeprint", everything);
    return () => window.removeEventListener("beforeprint", everything);
  }, []);

  const print = () => {
    flushSync(() => setShown(Infinity));
    window.print();
  };
  const back = () => {
    if (window.history.length > 1) router.back();
    else router.push("/settings#print");
  };
  const retry = () => {
    sheet.current?.querySelector<HTMLElement>("h1")?.focus();
    setAttempt((value) => value + 1);
  };

  const state = error
    ? <div className={`${styles.state} ${styles.failed}`} role="alert"><p>{error}</p><button type="button" className="secondary" onClick={retry}>Retry</button></div>
    : !book
      ? <p className={styles.state} role="status">Gathering your pages…</p>
      : total === 0
        ? <div className={styles.state}><p>{emptyRangeText({ from, to })}</p><Link className="button-link secondary" href="/settings#print">Choose other days</Link></div>
        : null;

  return <div className={styles.page}>
    <section className={styles.toolbar} aria-label="Print options">
      <button type="button" className={`plain ${styles.back}`} onClick={back}>{icons.left}Back</button>
      <p className={styles.range}>{dateSpan(from, to)}</p>
      {total > 0 && <>
        <label className={styles.toggle}>
          <input type="checkbox" checked={newPages} onChange={(event) => setNewPages(event.currentTarget.checked)} />
          Start each day on a new page
        </label>
        <p className={styles.progress} role="status">{shown >= total && photos ? "Ready to print." : `Preparing ${counted(total, "day", "days")}…`}</p>
        <button type="button" className={`primary ${styles.print}`} onClick={print}>{icons.print}Print or save as PDF</button>
      </>}
    </section>
    <PrintDocument from={from} to={to} book={book} shown={shown} newPages={newPages} photos={photos ?? undefined} sheetRef={sheet}>{state}</PrintDocument>
  </div>;
}

const PrintedDay = memo(function PrintedDay({ day, photos }: { day: PrintDay; photos?: PrintPhotos[string] }) {
  return <section className={styles.day}>
    <h2 className={styles.dayTitle}>{fullDay(day.date)}</h2>
    {day.place && <p className={styles.place}>{placeLine(day.place)}</p>}
    <Markdown text={day.content} className={styles.text} linkAddresses />
    {photos?.length ? <div className={styles.photos}>
      {photos.map((photo) => <figure key={photo.url} className={styles.figure}>
        <Image src={photo.url} alt={photo.caption ? "" : photo.alt} width={photo.width} height={photo.height} unoptimized className={styles.photo} />
        {photo.caption && <figcaption className={styles.caption}>{photo.caption}</figcaption>}
      </figure>)}
    </div> : null}
  </section>;
});

export function PrintDocument({ from, to, book, shown, newPages, photos, sheetRef, children }: {
  from: string;
  to: string;
  book: PrintBook | null;
  shown: number;
  newPages: boolean;
  photos?: PrintPhotos;
  sheetRef?: Ref<HTMLElement>;
  children?: ReactNode;
}) {
  const days = book ? book.days.slice(0, shown) : [];
  return <article ref={sheetRef} className={`leaf ${styles.sheet} ${newPages ? styles.newPages : ""}`}>
    <header className={styles.titlePage}>
      <PageHeading className={styles.title}>Nowment journal</PageHeading>
      <p className={styles.span}>{dateSpan(from, to)}</p>
      {book && book.days.length > 0 && <p className={styles.totals}>{counted(book.days.length, "day", "days")} · {counted(book.words, "word", "words")}</p>}
    </header>
    {children}
    {days.map((day) => <PrintedDay key={day.date} day={day} photos={photos?.[day.date]} />)}
  </article>;
}
