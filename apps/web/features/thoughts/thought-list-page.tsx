"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { PageHeading } from "../../components/page-heading";
import { thoughtLabel } from "../../lib/search";
import type { Thought, ThoughtType } from "../../lib/types";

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
  const { api } = useDaybook();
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

  useEffect(() => { setSearch(query); }, [query]);
  useEffect(() => () => filters.cancel(), [filters]);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (typeId) params.set("typeId", typeId);
    setError("");
    setThoughts(null);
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
    <PageHeading>Thoughts</PageHeading>
    <p className="page-intro">A place for the ideas that deserve a little room.</p>
    <form className="thought-toolbar" onSubmit={submit} role="search">
      <div><label htmlFor="thought-search">Search thoughts</label><input id="thought-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} onBlur={() => filters.blurSearch(search, typeId, query)} /></div>
      <div><label htmlFor="thought-type-filter">Thought type</label><select id="thought-type-filter" value={typeId} onChange={(event) => filters.apply(search, event.target.value)}>
        <option value="">All types</option>
        {types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
      </select></div>
      <Link className="button-link primary" href="/thoughts/new" {...linkGuard}>New thought</Link>
    </form>
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => setRevision((value) => value + 1)}>Retry thoughts</button></div>}
    {!thoughts && !error && <p role="status">Loading thoughts…</p>}
    {thoughts && <ul className="thought-list">
      {thoughts.map((thought) => <li className="thought-card" key={thought.id}>
        <span className="thought-badge">{thought.typeName}</span>
        <h3><Link href={`/thoughts/${thought.id}`} {...linkGuard}>{thoughtLabel(thought)}</Link></h3>
        <p className="thought-excerpt">{thought.content}</p>
        <div className="thought-card-actions">
          <time dateTime={thought.updatedAt}>Updated {new Date(thought.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time>
          <button type="button" className="danger" aria-label={`Delete ${thoughtLabel(thought)}`} onClick={() => setDeleting(thought)}>Delete</button>
        </div>
      </li>)}
      {!thoughts.length && <li className="thought-empty"><p>{query || typeId ? "No thoughts match these filters." : "A little room for your next idea."}</p><Link className="button-link" href="/thoughts/new" {...linkGuard}>New thought</Link></li>}
    </ul>}
    {deleting && <ConfirmDialog title="Please confirm" description="Delete this thought? This cannot be undone." confirmLabel="Delete thought" onClose={() => setDeleting(null)} onConfirm={async () => {
      await api<null>(`/api/thoughts/${deleting.id}`, { method: "DELETE" });
      setRevision((value) => value + 1);
    }} />}
  </>;
}
