"use client";

import { useState } from "react";

import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { trpc } from "@/lib/trpc/api-client";
import { wordDiff, type DiffPart } from "@/lib/word-diff";

// "(edited)" on a message and the history it opens (real time FRD, FR-18):
// every version newest first, each older one showing what the next edit
// changed, like the discussion edit history.

const fullDate = (value: Date | string) =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));

export function EditedMessageButton({ workspaceId, messageId }: { workspaceId: string; messageId: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="rounded-sm text-xs text-text-muted underline decoration-dotted underline-offset-[3px] hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
      (edited)<span className="sr-only">, show edit history</span>
    </button>
    {open ? <MessageHistoryDialog workspaceId={workspaceId} messageId={messageId} onClose={() => setOpen(false)} /> : null}
  </>;
}

export function MessageHistoryDialog({ workspaceId, messageId, onClose }: { workspaceId: string; messageId: string; onClose: () => void }) {
  const history = trpc.message.history.useQuery({ workspaceId, messageId }, { retry: false });
  const versions = history.data ?? [];
  const edits = Math.max(0, versions.length - 1);
  return <Modal title="Message history" description={history.data ? `${edits} ${edits === 1 ? "edit" : "edits"}, newest first. Each older version shows what the next edit changed.` : undefined} onClose={onClose}>
    <div className="space-y-3">
      {history.isLoading ? <LoadingState label="Loading the history..." /> : null}
      {history.error ? <ErrorState title="Could not load the history" description="Please try again in a moment." onRetry={() => void history.refetch()} retrying={history.isFetching} /> : null}
      {history.data && !versions.length ? <p className="text-sm text-text-secondary">This message was deleted, with its history.</p> : null}
      {versions.length ? <ol className="m-0 list-none space-y-3 p-0" aria-label="Versions">
        {versions.map((version, index) => {
          const next = index > 0 ? versions[index - 1] : undefined;
          const name = index === 0 ? "Current version" : index === versions.length - 1 ? "Original" : `Version ${versions.length - index}`;
          return <li key={version.id} className={`rounded-xl border px-4 py-3.5 ${index === 0 ? "border-border bg-surface" : "border-border-subtle bg-surface-subtle"}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <h3 className="m-0 text-sm font-semibold text-text-primary">{name}</h3>
              <p className="m-0 text-xs text-text-muted">{index === versions.length - 1 ? "Written" : "Edited"} by {version.editorLabel} · <time dateTime={new Date(version.createdAt).toISOString()}>{fullDate(version.createdAt)}</time></p>
            </div>
            <p className="mb-0 mt-1.5 whitespace-pre-wrap text-sm leading-6 text-text-secondary wrap-anywhere">
              {next ? <Diff parts={wordDiff(version.body, next.body)} /> : version.body || <span className="italic text-text-muted">No text</span>}
            </p>
          </li>;
        })}
      </ol> : null}
    </div>
  </Modal>;
}

function Diff({ parts }: { parts: DiffPart[] }) {
  return <>{parts.map((part, index) =>
    part.kind === "same" ? <span key={index}>{part.text}</span>
      : part.kind === "removed" ? <del key={index} className="history-removed"><span className="sr-only">removed: </span>{part.text}</del>
      : <ins key={index} className="history-added"><span className="sr-only">added: </span>{part.text}</ins>,
  )}</>;
}
