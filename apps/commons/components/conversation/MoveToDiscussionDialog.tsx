"use client";

import { TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";

import { MOVE_FOLLOWING_MAX, type MessageItem } from "@repo/validators/message";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { ERROR_COPY } from "@/lib/realtime/labels";
import { trpc } from "@/lib/trpc/api-client";
import { firstLine } from "./timeline";

// Move to a discussion (real time FRD, F7, FR-27): a title prefilled from the
// message's first line, and up to 20 following messages from the same
// conversation to quote with it. The conversation gets a system line linking
// to the new discussion.

const TITLE_MIN = 3;
const TITLE_MAX = 120;

const time = (value: Date | string) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));

export function MoveToDiscussionDialog({ workspaceId, message, following, isPrivate, onClose }: {
  workspaceId: string;
  message: MessageItem;
  // Messages after it in the view, oldest first.
  following: MessageItem[];
  isPrivate: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const titleId = useId();
  const workspace = useWorkspaceDetail(workspaceId);
  const move = trpc.message.moveToDiscussion.useMutation();
  const [title, setTitle] = useState(() => firstLine(message.body, TITLE_MAX) || `Discussion from ${message.author.label}`);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const candidates = following.filter((item) => item.kind !== "SYSTEM" && !item.deletedAt).slice(0, MOVE_FOLLOWING_MAX);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (trimmed.length < TITLE_MIN || trimmed.length > TITLE_MAX) {
      setProblem(`Use a title of ${TITLE_MIN} to ${TITLE_MAX} characters.`);
      return;
    }
    setProblem(null);
    const followingIds = candidates.filter((item) => chosen.has(item.id)).map((item) => item.id);
    move.mutate({ workspaceId, messageId: message.id, title: trimmed, followingIds }, {
      onSuccess: (result) => router.push(`/workspace/${workspaceId}/discussions/${result.discussionId}`),
    });
  };

  const toggle = (id: string) => setChosen((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return <Modal title="Move to a discussion" description="Start a discussion that quotes this message, with its author, time and a link back." onClose={onClose} busy={move.isPending}>
    <form onSubmit={submit} noValidate className="space-y-4">
      {isPrivate ? <p role="note" className="flex items-start gap-2 rounded-[10px] border-l-2 border-attention bg-attention-soft px-3.5 py-2.5 text-sm leading-6 text-text-primary">
        <TriangleAlert size={16} aria-hidden="true" className="mt-1 shrink-0 text-attention-text" />
        {ERROR_COPY.privatePromote(workspace.data?.name ?? "this workspace").replace("This decision and the quote", "The discussion and its quotes")}
      </p> : null}
      <div>
        <label htmlFor={titleId} className="block text-sm font-medium text-text-primary">Discussion title</label>
        <input
          id={titleId}
          name="title"
          value={title}
          maxLength={TITLE_MAX}
          onChange={(event) => setTitle(event.target.value)}
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? `${titleId}-error` : undefined}
          className="mt-2 min-h-10 w-full rounded-[10px] border border-control-border bg-surface px-3 text-sm text-text-primary !outline-none focus-visible:border-brand-link focus-visible:ring-2 focus-visible:ring-focus-ring"
        />
        {problem ? <p id={`${titleId}-error`} role="alert" className="mt-1 text-sm text-danger">{problem}</p> : null}
      </div>
      {candidates.length ? <fieldset className="min-w-0">
        <legend className="text-sm font-medium text-text-primary">Include following messages</legend>
        <p className="mt-0.5 text-xs text-text-muted">Up to {MOVE_FOLLOWING_MAX}, from this conversation.</p>
        <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto rounded-[10px] border border-border-subtle p-1">
          {candidates.map((item) => <li key={item.id}>
            <label className="flex min-h-10 cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-surface-hover">
              <input type="checkbox" checked={chosen.has(item.id)} onChange={() => toggle(item.id)} className="mt-1 size-4 shrink-0 accent-[var(--color-brand-link)]" />
              <span className="min-w-0 text-sm leading-5">
                <span className="font-semibold text-text-primary">{item.author.label}</span> <span className="text-xs text-text-muted">{time(item.createdAt)}</span>
                <span className="block truncate text-text-secondary">{item.body || "Files"}</span>
              </span>
            </label>
          </li>)}
        </ul>
      </fieldset> : null}
      {move.error ? <p role="alert" className="text-sm text-danger">{move.error.data?.code === "BAD_REQUEST" || move.error.data?.code === "FORBIDDEN" ? move.error.message : "Could not start the discussion. Please try again."}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={move.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={move.isPending}>{move.isPending ? "Starting..." : "Start discussion"}</Button>
      </div>
    </form>
  </Modal>;
}
