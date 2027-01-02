"use client";

import { BookmarkPlus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useId, useRef, useState, type FormEvent } from "react";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { useSavedViewActions } from "@/hooks/useSavedViews";
import { parseFilters, serializeFilters } from "@/lib/decision-filters";
import type { SavedViewPage } from "@repo/validators/saved-view";

import { PAGE_LABELS, describeFilters, fieldClasses, nameProblem, savedViewError } from "./savedViewsUI";

// "Save view" on the decision list, timeline and discussions list (signature
// depth FRD, F13, FR-37): names the page and its current filters (as the
// filter codec writes them) and adds them to the sidebar's Views.
// summary: the page's own words for its state (the Tasks page, work FR-7).
function SaveViewButtonInner({ workspaceId, page, className = "", summary: pageSummary }: { workspaceId: string; page: SavedViewPage; className?: string; summary?: string | null }) {
  const searchParams = useSearchParams();
  const filters = parseFilters(searchParams?.toString() ?? "", page).filters;
  const query = serializeFilters(filters, page);
  const summary = pageSummary !== undefined ? pageSummary : describeFilters(filters);
  const { create } = useSavedViewActions(workspaceId);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  const close = () => { if (!create.isPending) setOpen(false); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    const found = nameProblem(name);
    if (found) { setProblem(found); inputRef.current?.focus(); return; }
    const trimmed = name.trim();
    create.mutate({ workspaceId, page, query, name: trimmed }, {
      onSuccess: () => { setOpen(false); setSaved(`Saved “${trimmed}” to Views.`); },
    });
  };
  const described = [`${id}-help`, problem ? `${id}-error` : ""].filter(Boolean).join(" ");
  const error = savedViewError(create.error, "Could not save the view. Please try again.");

  return <span className={`inline-flex items-center gap-2 ${className}`}>
    <Button
      variant="secondary"
      icon={<BookmarkPlus size={15} aria-hidden="true" />}
      onClick={() => { create.reset(); setName(""); setProblem(null); setSaved(null); setOpen(true); }}
    >
      Save view
    </Button>
    <span role="status" className="sr-only">{saved ?? ""}</span>
    {open ? <Modal
      title="Save view"
      description={<>Keeps <strong className="font-medium text-text-primary">{PAGE_LABELS[page]}</strong>{summary ? <> with {summary}</> : <> as it opens, with no filters</>} in your sidebar under Views. Only you can see it.</>}
      onClose={close}
      busy={create.isPending}
    >
      <form onSubmit={submit} aria-label="Save view" className="space-y-2">
        <label htmlFor={`${id}-name`} className="block text-sm font-medium text-text-primary">Name</label>
        <input
          id={`${id}-name`}
          ref={inputRef}
          value={name}
          maxLength={60}
          onChange={(event) => { setName(event.target.value); setProblem(null); }}
          aria-invalid={Boolean(problem)}
          aria-describedby={described}
          className={fieldClasses}
          autoComplete="off"
        />
        <p id={`${id}-help`} className="text-xs text-text-muted">1 to 60 characters.</p>
        {problem ? <p id={`${id}-error`} role="alert" className="text-xs text-danger">{problem}</p> : null}
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={close} disabled={create.isPending}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={create.isPending}>{create.isPending ? "Saving..." : "Save view"}</Button>
        </div>
      </form>
    </Modal> : null}
  </span>;
}

// useSearchParams needs a Suspense boundary on statically rendered pages.
export function SaveViewButton(props: Parameters<typeof SaveViewButtonInner>[0]) {
  return <Suspense fallback={null}><SaveViewButtonInner {...props} /></Suspense>;
}
