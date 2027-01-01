"use client";

import { FileText, X } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/Button";
import { trpc } from "@/lib/trpc/api-client";

import { CHOICE, FIELD } from "./fields";

export type Destination = { id: string; title: string } | null;

// Where an import's pages go (H7 FRD, F8.1): the top level, or under a page
// found by its title. The server checks that the person can edit it.
export function DestinationField({ workspaceId, value, onChange }: { workspaceId: string; value: Destination; onChange: (value: Destination) => void }) {
  const ids = { scope: useId(), search: useId(), results: useId() };
  const [under, setUnder] = useState(value !== null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim().slice(0, 200)), 180);
    return () => window.clearTimeout(timer);
  }, [query]);
  const searching = under && !value;
  const targets = trpc.pageLink.pickTargets.useQuery({ workspaceId, query: debounced, kinds: ["page"], take: 8 }, { enabled: searching, staleTime: 10_000, retry: false });
  const pages = targets.data ?? [];
  const status = targets.isError ? "Pages could not be loaded." : targets.isLoading ? "Searching…" : !pages.length ? "No page matches." : null;

  return <fieldset className="m-0 min-w-0 border-0 p-0">
    <legend className="p-0 text-sm font-semibold text-text-primary">Where to put the pages</legend>
    <div className="mt-1 flex flex-wrap gap-x-6">
      <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm pointer-coarse:min-h-11"><input type="radio" name={ids.scope} className={CHOICE} checked={!under} onChange={() => { setUnder(false); onChange(null); }} /> Top level</label>
      <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm pointer-coarse:min-h-11"><input type="radio" name={ids.scope} className={CHOICE} checked={under} onChange={() => setUnder(true)} /> Under a page</label>
    </div>
    {under && value ? <div className="mt-1 flex items-center gap-2 rounded-sm border border-border bg-surface-subtle px-3 py-1">
      <FileText size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
      <span className="min-w-0 flex-1 truncate text-sm">{value.title}</span>
      <Button variant="ghost" size="sm" icon={<X size={14} aria-hidden="true" />} onClick={() => onChange(null)}>Change</Button>
    </div> : null}
    {searching ? <div className="mt-1">
      <label htmlFor={ids.search} className="sr-only">Find a page</label>
      <input id={ids.search} type="search" autoComplete="off" value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} placeholder="Find a page" className={FIELD} />
      {status ? <p role="status" className="m-0 mt-2 text-xs text-text-muted">{status}</p> : null}
      {pages.length ? <ul aria-label="Pages" className="m-0 mt-2 max-h-52 list-none divide-y divide-border-subtle overflow-y-auto rounded-sm border border-border-subtle p-0">
        {pages.map((page) => <li key={page.id}>
          <button type="button" onClick={() => onChange({ id: page.id, title: page.title })} className="flex min-h-10 w-full items-center gap-2 px-3 text-left text-sm hover:bg-surface-hover pointer-coarse:min-h-11">
            <FileText size={15} aria-hidden="true" className="shrink-0 text-text-muted" /><span className="min-w-0 truncate">{page.title}</span>
          </button>
        </li>)}
      </ul> : null}
    </div> : null}
  </fieldset>;
}
