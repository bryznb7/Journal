"use client";

import { useEffect, useRef, useState } from "react";
import { icons } from "../../components/icons";
import type { ThoughtType } from "../../lib/types";
import { TypeDot } from "./type-dot";
import styles from "./thought-filters.module.css";

const filterIcon = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon"><path d="M4 7h16M7 12h10M10 17h4" /></svg>;
const chevron = <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="w-icon"><path d="m6 9 6 6 6-6" /></svg>;

export function ThoughtFilterMenu({ types, counts, total, typeId, tag, onType, onTag }: {
  types: ThoughtType[];
  counts: { types: Map<number | null, number>; tags: { tag: string; count: number }[] };
  total: number;
  typeId: string;
  tag: string;
  onType(typeId: string): void;
  onTag(tag: string): void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const active = types.find((type) => String(type.id) === typeId);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);

  const choose = (apply: () => void) => { setOpen(false); apply(); button.current?.focus(); };

  return <div className={styles.bar} ref={root}>
    <button ref={button} type="button" className={styles.button} aria-expanded={open} aria-controls="thought-filters" onClick={() => setOpen((value) => !value)}>
      {filterIcon}<span>Filters</span>
      {active && <span className={styles.summary}><span className="visually-hidden">, showing </span>{active.name} · {counts.types.get(active.id) ?? 0}</span>}
      {chevron}
    </button>
    {tag && <button type="button" className={styles.clearTag} aria-label={`Stop filtering by #${tag}`} onClick={() => onTag("")}>#{tag}{icons.close}</button>}
    {open && <div className={styles.scrim} aria-hidden="true" onClick={() => setOpen(false)} />}
    <div id="thought-filters" className={styles.popover} hidden={!open}>
      <div className={styles.group} role="group" aria-labelledby="thought-filter-types">
        <h3 id="thought-filter-types" className={styles.title}>Type</h3>
        <ul className={styles.typeList}>
          <li><button type="button" className={styles.option} aria-pressed={typeId === ""} onClick={() => choose(() => onType(""))}>
            <TypeDot types={[]} typeId={null} /><span className={styles.name}>All thoughts</span><span className={styles.count}>{total}</span>
          </button></li>
          {types.map((type) => {
            const count = counts.types.get(type.id) ?? 0;
            return <li key={type.id}><button type="button" className={`${styles.option} ${count === 0 ? styles.zero : ""}`} aria-pressed={typeId === String(type.id)} onClick={() => choose(() => onType(String(type.id)))}>
              <TypeDot types={types} typeId={type.id} /><span className={styles.name}>{type.name}</span><span className={styles.count}>{count}</span>
            </button></li>;
          })}
        </ul>
      </div>
      {counts.tags.length > 0 && <div className={styles.group} role="group" aria-labelledby="thought-filter-tags">
        <h3 id="thought-filter-tags" className={styles.title}>Tags</h3>
        <ul className={styles.tagList}>
          {counts.tags.map((item) => <li key={item.tag}><button type="button" className={styles.tag} aria-pressed={tag === item.tag} onClick={() => choose(() => onTag(tag === item.tag ? "" : item.tag))}>
            #{item.tag}<span className={styles.count}>{item.count}</span>
          </button></li>)}
        </ul>
      </div>}
    </div>
  </div>;
}
