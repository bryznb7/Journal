"use client";

import { useEffect, useRef, useState } from "react";
import { useNowment } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { useClientValue } from "../../components/use-client-value";
import { localDateString } from "../../lib/dates";
import { classify, importBody, journalDays, previewImport, writeBatches, type ImportCounts, type ImportRoom, type ImportWrite } from "../../lib/import-plan";
import {
  checkingText, conflictLine, foundText, importQuestion, importResultText, leftOutLines, LIST_LIMIT, planLines,
  progressText, readImportFiles, sourceLines, stoppedText, storageText, writtenDays, type ImportReading
} from "../../lib/journal-import";
import { loadJournal } from "../../lib/snapshot";
import type { ImportPolicy, ImportPreview, ImportResult } from "../../lib/types";
import { PickError } from "../../lib/zip";
import { Pane, Row, frameStyles } from "./settings-frame";
import styles from "./import-pane.module.css";

const policies: { value: ImportPolicy; label: string; note: string }[] = [
  { value: "skip", label: "Skip them", note: "Keep what you wrote, and leave those days as they are." },
  { value: "merge", label: "Add below", note: "The imported text goes under what you wrote." },
  { value: "replace", label: "Replace", note: "The imported text takes the place of yours, and yours stays in each day's version history." }
];

type Phase =
  | { step: "idle" }
  | { step: "reading" }
  | { step: "checking"; part: number }
  | { step: "failed"; message: string; part: number | null }
  | { step: "preview" }
  | { step: "importing"; part: number }
  | { step: "stopped"; part: number; message: string }
  | { step: "done"; result: ImportResult };

const unreachable = "Nowment could not be reached. Check your connection and try again.";

function requestFailure(cause: unknown): string {
  return cause instanceof Error && "status" in cause && cause.message ? cause.message : unreachable;
}

function readFailure(cause: unknown): string {
  return cause instanceof PickError ? cause.message : "Nowment could not read these files. Choose them again.";
}

const request = (body: string): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body });

function Lines({ lines }: { lines: string[] }) {
  return <>
    <ul>{lines.slice(0, LIST_LIMIT).map((line, index) => <li key={index}>{line}</li>)}</ul>
    {lines.length > LIST_LIMIT && <p>and {lines.length - LIST_LIMIT} more</p>}
  </>;
}

export function ImportPane({ restoring }: { restoring: boolean }) {
  const { plainApi, vault, setStatus, setTodayWritten, today } = useNowment();
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement | null>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const progress = useRef<HTMLDivElement>(null);
  const stopped = useRef<HTMLDivElement>(null);
  const finished = useRef<HTMLParagraphElement>(null);
  const confirmed = useRef(false);
  const pick = useRef(0);
  const folders = useClientValue(() => "webkitdirectory" in document.createElement("input"), false);
  const [phase, setPhase] = useState<Phase>({ step: "idle" });
  const [reading, setReading] = useState<ImportReading | null>(null);
  const [stored, setStored] = useState<Map<string, string>>(new Map());
  const [summary, setSummary] = useState<ImportPreview | null>(null);
  const [batches, setBatches] = useState<ImportWrite[][]>([]);
  const [results, setResults] = useState<ImportCounts[]>([]);
  const [policy, setPolicy] = useState<ImportPolicy>("skip");
  const [confirming, setConfirming] = useState(false);

  useEffect(() => () => { pick.current++; }, []);

  useEffect(() => {
    if (phase.step === "importing") progress.current?.focus();
    if (phase.step === "stopped") stopped.current?.focus();
    if (phase.step === "done") finished.current?.focus();
  }, [phase.step]);

  const check = async (version: number, found: ImportReading) => {
    setPhase({ step: "checking", part: 0 });
    try {
      const journal = await loadJournal(vault);
      const sample = found.days.find((day) => day.content.trim() !== "") ?? found.days[0];
      const room = await plainApi<ImportRoom>("/api/import", request(await importBody(vault, [{ date: sample.date, action: "create", content: sample.content }], true)));
      if (version !== pick.current) return;
      const days = journalDays(journal.dailyEntries);
      setStored(days);
      setSummary(previewImport(days, found.days, room));
      setPhase({ step: "preview" });
    } catch (cause) {
      if (version !== pick.current) return;
      setPhase({ step: "failed", message: requestFailure(cause), part: 0 });
    }
  };

  const choose = async (input: HTMLInputElement) => {
    const version = ++pick.current;
    const files = Array.from(input.files ?? [], (file) => ({ path: file.webkitRelativePath || file.name, blob: file }));
    input.value = "";
    setReading(null);
    setSummary(null);
    setBatches([]);
    setResults([]);
    setPolicy("skip");
    if (files.length === 0) { setPhase({ step: "idle" }); return; }
    setPhase({ step: "reading" });
    let found: ImportReading;
    try {
      found = await readImportFiles(files, { today: localDateString() });
    } catch (cause) {
      if (version === pick.current) setPhase({ step: "failed", message: readFailure(cause), part: null });
      return;
    }
    if (version !== pick.current) return;
    setReading(found);
    if (found.days.length === 0) { setPhase({ step: "preview" }); return; }
    await check(version, found);
  };

  const commit = async (from: number, done: ImportCounts[]) => {
    const version = pick.current;
    const planned = reading ? classify(stored, reading.days, policy) : null;
    if (!planned) return;
    const parts = from === 0 ? writeBatches(planned.writes) : batches;
    setBatches(parts);
    const answers = done.slice(0, from);
    for (let part = from; part < parts.length; part++) {
      setPhase({ step: "importing", part });
      try {
        answers.push(await plainApi<ImportCounts>("/api/import", request(await importBody(vault, parts[part], false))));
      } catch (cause) {
        if (version !== pick.current) { setStatus(`${stoppedText(part, parts.length)} ${requestFailure(cause)}`, "error"); return; }
        setResults(answers);
        setPhase({ step: "stopped", part, message: requestFailure(cause) });
        return;
      }
      const day = localDateString();
      if (parts[part].some((entry) => entry.date === day)) setTodayWritten(true);
    }
    const result = planned.result;
    setStatus(importResultText(result), "success");
    if (version !== pick.current) return;
    setResults(answers);
    setPhase({ step: "done", result });
  };

  const reset = () => {
    pick.current++;
    setReading(null);
    setSummary(null);
    setBatches([]);
    setResults([]);
    setPolicy("skip");
    setPhase({ step: "idle" });
    chooseButton.current?.focus();
  };

  const working = phase.step === "reading" || phase.step === "checking" || phase.step === "importing";
  const plan = summary ? summary[policy] : null;
  const days = plan ? writtenDays(plan) : 0;
  const storage = summary ? storageText(summary, policy) : null;
  const sources = reading ? sourceLines(reading.sources) : [];
  const leftOut = reading ? leftOutLines(reading, today) : [];
  const settled = phase.step === "importing" || phase.step === "stopped" || phase.step === "done";

  return <Pane id="import-heading" title="Import" text="Bring past writing into Nowment from Day One, Journey, Markdown or text files, or a Nowment backup. The files are read on this device, and only the dated text is sent.">
    <Row label="Choose what to import" help="A Day One export (JSON or zip), a Journey export zip, Markdown or text files named by date such as 2024-01-05.md, a folder of them, or a Nowment backup. You see what Nowment found before anything changes." wide>
      <div className={styles.stack}>
        <div className={frameStyles.actions}>
          <button ref={chooseButton} className="secondary" type="button" disabled={working || restoring} onClick={() => filesInput.current?.click()}>Choose files</button>
          {folders && <button className="secondary" type="button" disabled={working || restoring} onClick={() => folderInput.current?.click()}>Choose a folder</button>}
        </div>
        <input ref={filesInput} type="file" multiple accept=".json,.zip,.md,.markdown,.txt" hidden onChange={(event) => { void choose(event.currentTarget); }} />
        <input ref={(element) => { folderInput.current = element; element?.setAttribute("webkitdirectory", ""); }} type="file" hidden onChange={(event) => { void choose(event.currentTarget); }} />
        {phase.step === "reading" && <p className={frameStyles.saveNote} role="status">Reading the files on this device…</p>}
        {phase.step === "checking" && <p className={frameStyles.saveNote} role="status">{checkingText(0, 1)}</p>}
        {phase.step === "failed" && <div role="alert" className={styles.alert}>
          <p>{phase.message}</p>
          {phase.part !== null && reading && <button className="secondary" type="button" disabled={restoring} onClick={() => { void check(pick.current, reading); }}>Try again</button>}
        </div>}
      </div>
    </Row>

    {reading && <Row label="What Nowment found" wide>
      <div className={styles.stack}>
        {sources.length > 0 && <ul className={styles.lines}>{sources.map((line) => <li key={line}>{line}</li>)}</ul>}
        <p className={styles.found} role="status">{foundText(reading)}</p>
        {leftOut.length > 0 && <details className={styles.details}>
          <summary>What was left out</summary>
          <Lines lines={leftOut} />
        </details>}
      </div>
    </Row>}

    {summary && plan && <Row label="What happens" wide>
      <div className={styles.stack}>
        <ul className={styles.lines}>{planLines(summary, policy).map((line) => <li key={line}>{line}</li>)}</ul>
        {summary.conflicts.length > 0 && <fieldset className={styles.policies} disabled={settled || restoring}>
          <legend className={styles.legend}>Days you have already written</legend>
          {policies.map(({ value, label, note }) => <label key={value} className={styles.policy}>
            <input type="radio" name="import-policy" value={value} checked={policy === value} aria-describedby={`import-policy-${value}`} onChange={() => setPolicy(value)} />
            <span className={styles.policyText}>
              <span className={styles.policyName}>{label}</span>
              <span id={`import-policy-${value}`} className={styles.policyNote}>{note}</span>
            </span>
          </label>)}
        </fieldset>}
        {summary.conflicts.length > 0 && <details className={styles.details}>
          <summary>{`Days you have already written (${summary.conflicts.length})`}</summary>
          <Lines lines={summary.conflicts.map((conflict) => conflictLine(conflict, today))} />
        </details>}
        {storage && phase.step === "preview" && <p className={styles.notice}>{storage}</p>}
        {phase.step === "preview" && (days > 0
          ? <div className={frameStyles.actions}><button className="primary" type="button" disabled={Boolean(storage) || restoring} onClick={() => setConfirming(true)}>{days === 1 ? "Import 1 day" : `Import ${days} days`}</button></div>
          : <p className={styles.result}>Nothing new to import.</p>)}
        {phase.step === "importing" && <div ref={progress} tabIndex={-1} role="status" className={styles.progress}>
          <p>{progressText(phase.part, batches)}</p>
          <progress max={batches.length} value={batches.length > 1 ? phase.part : undefined} aria-label="Import progress" />
        </div>}
        {phase.step === "stopped" && <div ref={stopped} tabIndex={-1} role="alert" className={styles.alert}>
          <p>{stoppedText(phase.part, batches.length)} {phase.message}</p>
          <button className="secondary" type="button" disabled={restoring} onClick={() => { void commit(phase.part, results); }}>Continue import</button>
        </div>}
        {phase.step === "done" && <>
          <p ref={finished} tabIndex={-1} className={styles.result}>{importResultText(phase.result)}</p>
          <div className={frameStyles.actions}><button className="secondary" type="button" onClick={reset}>Import more</button></div>
        </>}
      </div>
    </Row>}

    {confirming && plan && <ConfirmDialog title="Import these days?" description={importQuestion(plan)} confirmLabel="Import" tone="neutral" onClose={() => {
      setConfirming(false);
      if (confirmed.current) { confirmed.current = false; setTimeout(() => progress.current?.focus(), 0); }
    }} onConfirm={async () => {
      confirmed.current = true;
      void commit(0, []);
    }} />}
  </Pane>;
}
