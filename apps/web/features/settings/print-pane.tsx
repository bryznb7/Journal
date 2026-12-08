"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useDaybook } from "../../components/app-shell";
import { printChoiceRange, printHref, type PrintChoice, type PrintField } from "../../lib/print";
import { Pane, frameStyles } from "./settings-frame";
import { monthNames, partsDate, type DateParts } from "./settings-model";
import pageStyles from "./settings-page.module.css";
import styles from "./print-pane.module.css";

const blankDate: DateParts = { day: "", month: "", year: "" };
const firstField: Record<PrintField, string> = { year: "print-year", from: "print-from-day", to: "print-to-day" };

export function PrintPane() {
  const { today } = useDaybook();
  const router = useRouter();
  const [choice, setChoice] = useState<PrintChoice>("this-year");
  const [year, setYear] = useState("");
  const [from, setFrom] = useState<DateParts>(blankDate);
  const [to, setTo] = useState<DateParts>(blankDate);
  const [errors, setErrors] = useState<Partial<Record<PrintField, string>>>({});
  const thisYear = Number(today.slice(0, 4));
  const options: { value: PrintChoice; label: string; hint?: string }[] = [
    { value: "this-year", label: "This year", hint: String(thisYear) },
    { value: "last-year", label: "Last year", hint: String(thisYear - 1) },
    { value: "year", label: "Another year" },
    { value: "dates", label: "Choose dates" }
  ];

  const clear = (field: PrintField) => setErrors((current) => ({ ...current, [field]: undefined }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = printChoiceRange(choice, { year, from: partsDate(from, today), to: partsDate(to, today) }, today);
    if ("errors" in result) {
      setErrors(result.errors);
      const field = (["year", "from", "to"] as const).find((key) => result.errors[key]);
      if (field) document.getElementById(firstField[field])?.focus();
      return;
    }
    router.push(printHref(result.range));
  };

  return <Pane id="print-heading" title="Print or save as PDF" text="Your journal laid out for paper, one day after another. Your browser's Print can also save it as a PDF on this device.">
    <form className={styles.form} noValidate onSubmit={submit}>
      <fieldset className={styles.choices}>
        <legend className={styles.legend}>Which days</legend>
        {options.map(({ value, label, hint }) => <div key={value} className={styles.choice}>
          <label className={styles.option}>
            <input type="radio" name="print-range" value={value} className={styles.radio} checked={choice === value} onChange={() => { setChoice(value); setErrors({}); }} />
            <span className={styles.optionText}>
              <span className={styles.optionLabel}>{label}</span>
              {hint && <span className={styles.hint}>{hint}</span>}
            </span>
          </label>
          {value === "year" && choice === "year" && <div className={styles.reveal}>
            <div className={`field ${pageStyles.yearField}`}>
              <label htmlFor="print-year">Year</label>
              <input id="print-year" inputMode="numeric" maxLength={4} value={year} aria-invalid={errors.year ? true : undefined} aria-describedby={errors.year ? "print-year-error" : undefined} onChange={(event) => { setYear(event.currentTarget.value); clear("year"); }} />
            </div>
            {errors.year && <p id="print-year-error" className="field-error" role="alert">{errors.year}</p>}
          </div>}
          {value === "dates" && choice === "dates" && <div className={styles.reveal}>
            <DateFields id="print-from" legend="From" parts={from} error={errors.from} change={(parts) => { setFrom(parts); clear("from"); }} />
            <DateFields id="print-to" legend="To" parts={to} error={errors.to} change={(parts) => { setTo(parts); clear("to"); }} />
          </div>}
        </div>)}
      </fieldset>
      <div className={frameStyles.actions}>
        <button className="primary" type="submit">Open print view</button>
      </div>
    </form>
  </Pane>;
}

function DateFields({ id, legend, parts, error, change }: { id: string; legend: string; parts: DateParts; error?: string; change(parts: DateParts): void }) {
  const invalid = error ? true : undefined;
  const described = error ? `${id}-error` : undefined;
  return <fieldset className={styles.dates}>
    <legend className={styles.legend}>{legend}</legend>
    <div className={pageStyles.dateRow}>
      <div className={`field ${pageStyles.dayField}`}>
        <label htmlFor={`${id}-day`}>Day</label>
        <input id={`${id}-day`} inputMode="numeric" maxLength={2} value={parts.day} aria-invalid={invalid} aria-describedby={described} onChange={(event) => change({ ...parts, day: event.currentTarget.value })} />
      </div>
      <div className={`field ${pageStyles.monthField}`}>
        <label htmlFor={`${id}-month`}>Month</label>
        <select id={`${id}-month`} value={parts.month} aria-invalid={invalid} aria-describedby={described} onChange={(event) => change({ ...parts, month: event.currentTarget.value })}>
          <option value="">Month</option>
          {monthNames.map((name, index) => <option key={name} value={String(index + 1)}>{name}</option>)}
        </select>
      </div>
      <div className={`field ${pageStyles.yearField}`}>
        <label htmlFor={`${id}-year`}>Year</label>
        <input id={`${id}-year`} inputMode="numeric" maxLength={4} value={parts.year} aria-invalid={invalid} aria-describedby={described} onChange={(event) => change({ ...parts, year: event.currentTarget.value })} />
      </div>
    </div>
    {error && <p id={`${id}-error`} className="field-error" role="alert">{error}</p>}
  </fieldset>;
}
