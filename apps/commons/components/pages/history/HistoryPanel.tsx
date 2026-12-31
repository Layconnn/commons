"use client";

import { History, RotateCcw, Save } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import type { PageMeta } from "@repo/validators/page";
import { VERSION_NAME_MAX, type VersionItem } from "@repo/validators/page-history";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { SidePanelFrame } from "@/components/pages/SidePanel";
import { StatusPill } from "@/components/ui/Canopy";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { usePageHistoryActions, usePageVersion, usePageVersionDiff, usePageVersions } from "@/hooks/usePageHistory";
import { KIND_BADGES, versionAuthors, versionHeading, versionTime } from "@/lib/pages/history";
import { EMPTY_COPY, pageTitleOrUntitled } from "@/lib/pages/labels";

import { VersionDiff } from "./VersionDiff";
import { VersionView } from "./VersionView";

// The history panel (knowledge FRD, F10; FR-39 to FR-42): versions newest
// first with their time and authors, named and "Before restore" versions
// labelled; editors save a named version of the current state. Choosing a
// version opens it read-only, with Compare with current and, for editors,
// Restore this version. Docked on the right at 1280 px and wider, a bottom
// sheet below (SidePanelFrame). Live: page.versions refreshes the list in
// every open tab; a restore reaches open editors on the page channel.
export type HistoryPanelProps = { page: PageMeta; open: boolean; onClose: () => void };

const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : "Something went wrong. Please try again.");

export function HistoryPanel({ page, open, onClose }: HistoryPanelProps) {
  if (!open) return null;
  return <SidePanelFrame title="History" onClose={onClose}>
    <HistoryBody page={page} />
  </SidePanelFrame>;
}

function HistoryBody({ page }: { page: PageMeta }) {
  const versions = usePageVersions(page.id, true);
  const [selected, setSelected] = useState<VersionItem | null>(null);
  const [notice, setNotice] = useState("");
  const items = versions.data?.pages.flatMap((result) => result.items) ?? [];
  const canEdit = page.viewer.canEdit;

  return <div className="flex min-w-0 flex-col gap-4">
    {canEdit ? <SaveVersion pageId={page.id} onSaved={(name) => setNotice(`Saved the version “${name}”.`)} /> : null}
    <p role="status" className={notice ? "m-0 rounded-lg bg-surface-subtle px-3 py-2 text-xs text-text-secondary" : "sr-only"}>{notice}</p>
    {versions.isLoading ? <LoadingState label="Loading the history…" /> : null}
    {versions.error && !versions.data ? <ErrorState title="Could not load the history" description="Please try again in a moment." onRetry={() => void versions.refetch()} retrying={versions.isFetching} /> : null}
    {versions.data && !items.length ? <div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
      <History size={20} aria-hidden="true" className="text-text-muted" />
      <p className="m-0 text-sm text-text-secondary">{EMPTY_COPY.history}</p>
    </div> : null}
    {items.length ? <ol aria-label="Versions" className="m-0 flex list-none flex-col gap-1 p-0">
      {items.map((version) => <li key={version.id}>
        <VersionRow version={version} onOpen={() => { setNotice(""); setSelected(version); }} />
      </li>)}
    </ol> : null}
    {versions.hasNextPage ? <Button size="sm" variant="ghost" className="self-start" disabled={versions.isFetchingNextPage} onClick={() => void versions.fetchNextPage()}>
      {versions.isFetchingNextPage ? "Loading…" : "Show older versions"}
    </Button> : null}
    {selected ? <VersionDialog
      page={page}
      version={selected}
      onClose={() => setSelected(null)}
      onRestored={() => {
        setSelected(null);
        setNotice("Restored. The page as it was is kept as “Before restore”.");
      }}
    /> : null}
  </div>;
}

function VersionRow({ version, onOpen }: { version: VersionItem; onOpen: () => void }) {
  const badge = KIND_BADGES[version.kind];
  const time = <time dateTime={new Date(version.createdAt).toISOString()}>{versionTime(version.createdAt)}</time>;
  return <button
    type="button"
    aria-haspopup="dialog"
    onClick={onOpen}
    className="flex w-full min-w-0 flex-col gap-0.5 rounded-lg px-3 py-2.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"
  >
    <span className="flex min-w-0 items-center gap-2">
      <span className={`min-w-0 truncate text-sm text-text-primary ${version.kind === "NAMED" ? "font-semibold" : "font-medium"}`}>
        {version.kind === "NAMED" ? versionHeading(version) : time}
      </span>
      {badge ? <StatusPill tone="neutral" className="!px-1.5 text-[0.6875rem]">{badge}</StatusPill> : null}
    </span>
    {version.kind === "NAMED" ? <span className="text-xs text-text-muted">{time}</span> : null}
    <span className="min-w-0 truncate text-xs text-text-secondary">{versionAuthors(version)}</span>
  </button>;
}

function SaveVersion({ pageId, onSaved }: { pageId: string; onSaved: (name: string) => void }) {
  const { name: save } = usePageHistoryActions(pageId);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const fieldId = useId();
  const errorId = useId();

  if (!editing) {
    return <Button size="sm" variant="secondary" className="self-start" icon={<Save size={14} aria-hidden="true" />} onClick={() => { setEditing(true); setError(""); }}>
      Save version
    </Button>;
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (!value) { setError("Name the version."); return; }
    setError("");
    save.mutate({ pageId, name: value }, {
      onSuccess: (version) => {
        setEditing(false);
        setName("");
        onSaved(version.name ?? value);
      },
      onError: (failure) => setError(errorText(failure)),
    });
  };

  return <form onSubmit={submit} noValidate className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-subtle p-3" aria-label="Save version">
    <label htmlFor={fieldId} className="text-xs font-medium text-text-secondary">Version name</label>
    <input
      id={fieldId}
      autoFocus
      value={name}
      maxLength={VERSION_NAME_MAX}
      onChange={(event) => setName(event.target.value)}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setEditing(false); } }}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      placeholder="Sent for review"
      className="min-h-9 w-full rounded-lg border border-control-border bg-surface px-3 text-sm text-text-primary !outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-focus-ring"
    />
    {error ? <p id={errorId} role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
    <div className="flex items-center gap-2">
      <Button type="submit" size="sm" variant="primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button>
      <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={save.isPending}>Cancel</Button>
    </div>
  </form>;
}

type DialogTab = "view" | "compare";

function VersionDialog({ page, version, onClose, onRestored }: { page: PageMeta; version: VersionItem; onClose: () => void; onRestored: () => void }) {
  const [tab, setTab] = useState<DialogTab>("view");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const content = usePageVersion(page.id, version.id);
  const diff = usePageVersionDiff(page.id, version.id, tab === "compare");
  const { restore } = usePageHistoryActions(page.id);
  const canEdit = page.viewer.canEdit;

  const doRestore = () => {
    setError("");
    restore.mutate({ pageId: page.id, versionId: version.id }, {
      onSuccess: onRestored,
      onError: (failure) => setError(errorText(failure)),
    });
  };

  // Rendered at the document's root so the panel's sticky, animated frame
  // cannot clip it; Escape closes the dialog without also closing the panel.
  return createPortal(<div onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}><Modal
    title={versionHeading(version)}
    description={<span><time dateTime={new Date(version.createdAt).toISOString()}>{versionTime(version.createdAt)}</time> · {versionAuthors(version)}</span>}
    onClose={onClose}
    busy={restore.isPending}
    size="wide"
    initialFocus="[aria-pressed=true]"
  >
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<DialogTab>
          label="Show"
          value={tab}
          onChange={setTab}
          options={[{ value: "view", label: "This version" }, { value: "compare", label: "Compare with current" }]}
        />
        {canEdit && !confirming ? <Button size="sm" variant="secondary" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={() => setConfirming(true)}>Restore this version</Button> : null}
      </div>
      {confirming ? <div role="group" aria-label="Restore this version" className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle p-4">
        <p className="m-0 text-sm leading-6 text-text-primary">
          The page will show this version’s content for everyone, including anyone editing it now. The current page is kept as a “Before restore” version first, so this can be undone.
        </p>
        {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" disabled={restore.isPending} onClick={doRestore}>{restore.isPending ? "Restoring…" : "Restore"}</Button>
          <Button size="sm" variant="ghost" disabled={restore.isPending} onClick={() => { setConfirming(false); setError(""); }}>Cancel</Button>
        </div>
      </div> : null}
      <div className="min-h-40 rounded-xl border border-border-subtle bg-canvas px-4 py-3 sm:px-6 sm:py-5">
        {tab === "view" ? <>
          {content.isLoading ? <LoadingState label="Loading this version…" /> : null}
          {content.error ? <ErrorState title="Could not load this version" description={errorText(content.error)} onRetry={() => void content.refetch()} retrying={content.isFetching} /> : null}
          {content.data ? <>
            <p className="m-0 text-[1.375rem] font-semibold leading-tight text-text-primary wrap-anywhere">{pageTitleOrUntitled(content.data.title)}</p>
            <VersionView content={content.data.content} workspaceId={page.workspaceId} title={pageTitleOrUntitled(content.data.title)} />
          </> : null}
        </> : <>
          {diff.isLoading ? <LoadingState label="Comparing with the current page…" /> : null}
          {diff.error ? <ErrorState title="Could not compare" description={errorText(diff.error)} onRetry={() => void diff.refetch()} retrying={diff.isFetching} /> : null}
          {diff.data ? <VersionDiff diff={diff.data} versionTitle={version.title} currentTitle={page.title} /> : null}
        </>}
      </div>
    </div>
  </Modal></div>, document.body);
}
