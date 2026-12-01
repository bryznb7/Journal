"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { useResetOn } from "../../components/use-reset-on";
import { PageHead } from "../../components/page-head";
import { TagList } from "../../components/tag-list";
import { removeDraft } from "../../lib/drafts";
import { thoughtLabel } from "../../lib/search";
import { typeChipClass } from "../../lib/thoughts";
import type { Thought, ThoughtType } from "../../lib/types";
import { ThoughtTypesDialog } from "./thought-types-dialog";
import { markdownToPlain } from "../../lib/markdown";

export function createThoughtFilterNavigation(
  navigate: (query: string, typeId: string) => void,
  schedule: (callback: () => void) => number = (callback) => window.setTimeout(callback, 0),
  clear: (timer: number) => void = (timer) => window.clearTimeout(timer)
) {
  let pending: number | undefined;
  let openingLink = false;
  const cancel = () => { if (pending !== undefined) clear(pending); pending = undefined; };
  return {
    blurSearch(query: string, typeId: string, currentQuery: string) {
      if (openingLink || query === currentQuery) return;
      cancel();
      pending = schedule(() => { pending = undefined; navigate(query, typeId); });
    },
    apply(query: string, typeId: string) { cancel(); navigate(query, typeId); },
    prepareLink() { openingLink = true; cancel(); setTimeout(() => { openingLink = false; }, 0); },
    activateLink() { openingLink = false; cancel(); },
    cancel
  };
}

export function ThoughtListPage() {
  const { api, userId } = useDaybook();
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = searchParams.get("q") ?? "";
  const typeId = searchParams.get("typeId") ?? "";
  const [search, setSearch] = useState(query);
  const [types, setTypes] = useState<ThoughtType[]>([]);
  const [thoughts, setThoughts] = useState<Thought[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [deleting, setDeleting] = useState<Thought | null>(null);
  const filters = useMemo(() => createThoughtFilterNavigation((nextQuery, nextType) => {
    const params = new URLSearchParams();
    if (nextQuery) params.set("q", nextQuery);
    if (nextType) params.set("typeId", nextType);
    const href = `/thoughts${params.size ? `?${params}` : ""}`;
    if (`${window.location.pathname}${window.location.search}` !== href) router.replace(href, { scroll: false });
  }), [router]);
  const linkGuard = { onPointerDown: filters.prepareLink, onPointerUp: filters.activateLink, onPointerCancel: filters.activateLink, onClick: filters.activateLink };

  // The box follows the URL query when it changes from outside, such as Back or a tag link.
  useResetOn([query], () => setSearch(query));
  useEffect(() => () => filters.cancel(), [filters]);
  useResetOn([api, query, typeId, revision], () => { setError(""); setThoughts(null); });
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (typeId) params.set("typeId", typeId);
    Promise.all([
      api<ThoughtType[]>("/api/thought-types", { signal: controller.signal }),
      api<Thought[]>(`/api/thoughts?${params}`, { signal: controller.signal })
    ]).then(([loadedTypes, loadedThoughts]) => {
      if (!controller.signal.aborted) { setTypes(loadedTypes); setThoughts(loadedThoughts); }
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Unable to load thoughts.");
    });
    return () => controller.abort();
  }, [api, query, typeId, revision]);

  const submit = (event: FormEvent) => { event.preventDefault(); filters.apply(search, typeId); };

  return <>
    <PageHead section="thoughts" title="Thoughts" sub="Ideas, questions and things you are grateful for">
      <span className="page-actions">
        <ThoughtTypesDialog types={types} onTypesChange={setTypes} onClosed={() => setRevision((value) => value + 1)} />
        <Link className="button-link primary" href="/thoughts/new" {...linkGuard}>New thought</Link>
      </span>
    </PageHead>
    <form className="thought-toolbar" onSubmit={submit} role="search">
      <label className="visually-hidden" htmlFor="thought-search">Search thoughts</label>
      <input id="thought-search" type="search" placeholder="Search thoughts" value={search} onChange={(event) => setSearch(event.target.value)} onBlur={() => filters.blurSearch(search, typeId, query)} />
    </form>
    <div className="filters" role="group" aria-label="Filter by type">
      <button type="button" aria-pressed={typeId === ""} onClick={() => filters.apply(search, "")}>All</button>
      {types.map((type) => <button key={type.id} type="button" aria-pressed={typeId === String(type.id)} onClick={() => filters.apply(search, String(type.id))}>
        <i className={`swatch ${typeChipClass(types, type.id)}`} />{type.name}
      </button>)}
    </div>
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => setRevision((value) => value + 1)}>Retry thoughts</button></div>}
    {!thoughts && !error && <p role="status">Loading thoughts…</p>}
    {thoughts && <ul className="sheet thought-list">
      {thoughts.map((thought) => <li className="thought-row" key={thought.id}>
        <div className="thought-main">
          <h3><Link href={`/thoughts/${thought.id}`} {...linkGuard}>{thoughtLabel(thought)}</Link></h3>
          {/* An untitled thought is labelled by its own first line, so the excerpt would only repeat it. */}
          {thought.title && <p className="thought-excerpt">{markdownToPlain(thought.content)}</p>}
          <TagList text={`${thought.title ?? ""} ${thought.content}`} />
        </div>
        <div className="thought-meta">
          <span className={`chip ${typeChipClass(types, thought.typeId)}`}>{thought.typeName}</span>
          <time className="note" dateTime={thought.updatedAt}>{new Date(thought.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time>
          <button type="button" className="danger thought-delete" aria-label={`Delete ${thoughtLabel(thought)}`} onClick={() => setDeleting(thought)}>Delete</button>
        </div>
      </li>)}
      {!thoughts.length && <li className="thought-empty"><p>{query || typeId ? "No thoughts match these filters." : "A little room for your next idea."}</p><Link className="button-link" href="/thoughts/new" {...linkGuard}>New thought</Link></li>}
    </ul>}
    {deleting && <ConfirmDialog title="Please confirm" description="Delete this thought? This cannot be undone." confirmLabel="Delete thought" onClose={() => setDeleting(null)} onConfirm={async () => {
      await api<null>(`/api/thoughts/${deleting.id}`, { method: "DELETE" });
      try { removeDraft(localStorage, `daybook:${userId}:thought:${deleting.id}`); } catch {}
      setRevision((value) => value + 1);
    }} />}
  </>;
}
