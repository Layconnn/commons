"use client";

import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { CalendarDays, FileText, MessagesSquare } from "lucide-react";
import Link from "next/link";

import { ERROR_COPY, formatDay, pageTitleOrUntitled } from "@/lib/pages/labels";
import { trpc } from "@/lib/trpc/api-client";
import { usePageEditor } from "./context";

// Inline chips (knowledge FRD, FR-18, FR-67): a link to a page or a
// discussion shows the target's current title, read through the same checked
// queries as opening it, so a renamed page reads right everywhere (page.changed
// refetches page.get) and a page the reader can't open shows "Page
// unavailable" (or "In the trash"). Dates read as days. Decision chips are
// row 5's (DecisionChipView).

const chipClasses = "page-chip inline-flex max-w-full items-baseline gap-1 rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-px align-baseline text-[0.92em] font-medium text-text-primary no-underline transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring";
const mutedChipClasses = "page-chip inline-flex items-baseline gap-1 rounded-md border border-dashed border-border px-1.5 py-px align-baseline text-[0.92em] text-text-muted";

type ErrorLike = { data?: { code?: string } | null } | null;
const unavailable = (error: ErrorLike) => error?.data?.code === "NOT_FOUND" || error?.data?.code === "FORBIDDEN";

export function PageLinkView(props: ReactNodeViewProps) {
  const { workspaceId } = usePageEditor();
  const pageId = (props.node.attrs.pageId as string | null) ?? "";
  const target = trpc.page.get.useQuery({ pageId }, { enabled: Boolean(pageId), retry: false, staleTime: 30_000 });
  let content;
  if (!pageId || unavailable(target.error as ErrorLike)) {
    content = <span className={mutedChipClasses}>{ERROR_COPY.pageUnavailable}</span>;
  } else if (target.data?.archivedAt) {
    content = <Link href={`/workspace/${workspaceId}/pages/${pageId}`} className={`${chipClasses} line-through decoration-text-muted`} aria-label={`${pageTitleOrUntitled(target.data.title)}, ${ERROR_COPY.inTrash}`}>
      <FileText size={12} aria-hidden="true" className="self-center" />{ERROR_COPY.inTrash}
    </Link>;
  } else {
    const title = target.data ? pageTitleOrUntitled(target.data.title) : "Page";
    content = <Link href={`/workspace/${workspaceId}/pages/${pageId}`} className={chipClasses}>
      {target.data?.icon ? <span aria-hidden="true">{target.data.icon}</span> : <FileText size={12} aria-hidden="true" className="self-center text-text-muted" />}
      <span className="truncate">{title}</span>
    </Link>;
  }
  return <NodeViewWrapper as="span" className="page-chip-wrap" data-type="page-link">{content}</NodeViewWrapper>;
}

export function DiscussionChipView(props: ReactNodeViewProps) {
  const { workspaceId } = usePageEditor();
  const discussionId = (props.node.attrs.discussionId as string | null) ?? "";
  const target = trpc.discussion.getById.useQuery({ discussionId }, { enabled: Boolean(discussionId), retry: false, staleTime: 30_000 });
  const content = !discussionId || target.error
    ? <span className={mutedChipClasses}>Discussion unavailable</span>
    : <Link href={`/workspace/${workspaceId}/discussions/${discussionId}`} className={chipClasses}>
      <MessagesSquare size={12} aria-hidden="true" className="self-center text-text-muted" />
      <span className="truncate">{target.data?.title ?? "Discussion"}</span>
    </Link>;
  return <NodeViewWrapper as="span" className="page-chip-wrap" data-type="discussion-chip">{content}</NodeViewWrapper>;
}

export function DateChipView(props: ReactNodeViewProps) {
  const date = (props.node.attrs.date as string | null) ?? null;
  const valid = Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date));
  return <NodeViewWrapper as="span" className="page-chip-wrap" data-type="date-chip">
    <span className={valid ? chipClasses.replace("hover:bg-surface-hover ", "") : mutedChipClasses}>
      <CalendarDays size={12} aria-hidden="true" className="self-center text-text-muted" />
      {valid ? <time dateTime={date!}>{formatDay(`${date}T00:00:00.000Z`)}</time> : "No date"}
    </span>
  </NodeViewWrapper>;
}
