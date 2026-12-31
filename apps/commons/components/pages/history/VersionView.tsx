"use client";

import type { JSONContent } from "@tiptap/core";
import { CalendarDays, FileText, Gavel, MessagesSquare, Paperclip } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { isAllowedLink } from "@/lib/pages/schema/extensions";

// A version of a page, read-only (knowledge FRD, F10, FR-41). The version's
// ProseMirror JSON is drawn node by node with React, never as HTML, so it can
// only show what the page schema allows (TDD, Security: rendering). Chips and
// embeds keep ids only, so they read as what they point to and link there.
// Headings start at h3: the dialog's title is the h2.

type Json = JSONContent;

const attr = (node: Json, name: string): string | null => {
  const value = node.attrs?.[name];
  return typeof value === "string" && value ? value : null;
};

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function formatDay(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? value : dayFormat.format(date);
}

const chip = "inline-flex items-baseline gap-1 rounded-md border border-border-subtle bg-surface-subtle px-1.5 text-[0.9em] text-text-primary";
const chipLink = `${chip} underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring`;

function Marks({ node, children }: { node: Json; children: ReactNode }) {
  let content = children;
  for (const mark of node.marks ?? []) {
    if (mark.type === "bold") content = <strong>{content}</strong>;
    else if (mark.type === "italic") content = <em>{content}</em>;
    else if (mark.type === "strike") content = <s>{content}</s>;
    else if (mark.type === "code") content = <code className="rounded bg-surface-active px-1 py-0.5 font-mono text-[0.875em]">{content}</code>;
    else if (mark.type === "highlight") content = <mark className="rounded-sm bg-attention-soft px-0.5 text-text-primary">{content}</mark>;
    else if (mark.type === "link") {
      const href = typeof mark.attrs?.href === "string" ? mark.attrs.href : "";
      if (isAllowedLink(href)) content = <a href={href} rel="noopener noreferrer nofollow" target={href.startsWith("/") || href.startsWith("#") ? undefined : "_blank"} className="text-brand-link underline underline-offset-2">{content}</a>;
    }
  }
  return <>{content}</>;
}

function Inline({ node, base }: { node: Json; base: string }): ReactNode {
  switch (node.type) {
    case "text": return <Marks node={node}>{node.text ?? ""}</Marks>;
    case "hardBreak": return <br />;
    case "mention": return <span className="font-medium text-brand-link">@{attr(node, "label") ?? "member"}</span>;
    case "dateChip": {
      const date = attr(node, "date");
      return <span className={chip}><CalendarDays size={12} aria-hidden="true" className="self-center" />{date ? formatDay(date) : "Date"}</span>;
    }
    case "pageLink": {
      const pageId = attr(node, "pageId");
      return pageId ? <Link href={`${base}/pages/${pageId}`} className={chipLink}><FileText size={12} aria-hidden="true" className="self-center" />Linked page</Link> : <span className={chip}>Page unavailable</span>;
    }
    case "decisionChip": {
      const decisionId = attr(node, "decisionId");
      return decisionId ? <Link href={`${base}/decisions/${decisionId}`} className={chipLink}><Gavel size={12} aria-hidden="true" className="self-center" />Linked decision</Link> : <span className={chip}>Decision</span>;
    }
    case "discussionChip": {
      const discussionId = attr(node, "discussionId");
      return discussionId ? <Link href={`${base}/discussions/${discussionId}`} className={chipLink}><MessagesSquare size={12} aria-hidden="true" className="self-center" />Linked discussion</Link> : <span className={chip}>Discussion</span>;
    }
    default: return <Children node={node} base={base} />;
  }
}

function Children({ node, base }: { node: Json; base: string }) {
  return <>{(node.content ?? []).map((child, index) => <Node key={child.attrs?.blockId ?? index} node={child} base={base} />)}</>;
}

function Node({ node, base }: { node: Json; base: string }): ReactNode {
  const kids = <Children node={node} base={base} />;
  switch (node.type) {
    case "paragraph": return <p className="my-2 min-h-[1.5em] leading-7">{(node.content ?? []).map((child, index) => <Inline key={index} node={child} base={base} />)}</p>;
    case "heading": {
      const level = Number(node.attrs?.level ?? 1);
      const inline = (node.content ?? []).map((child, index) => <Inline key={index} node={child} base={base} />);
      if (level === 1) return <h3 className="mb-2 mt-6 text-[1.5rem] font-semibold leading-tight text-text-primary">{inline}</h3>;
      if (level === 2) return <h4 className="mb-2 mt-5 text-[1.25rem] font-semibold leading-snug text-text-primary">{inline}</h4>;
      return <h5 className="mb-1.5 mt-4 text-[1.0625rem] font-semibold text-text-primary">{inline}</h5>;
    }
    case "bulletList": return <ul className="my-2 list-disc pl-6">{kids}</ul>;
    case "orderedList": return <ol className="my-2 list-decimal pl-6" start={typeof node.attrs?.start === "number" ? node.attrs.start : undefined}>{kids}</ol>;
    case "listItem": return <li className="my-0.5 [&>p]:my-0.5">{kids}</li>;
    case "taskList": return <ul className="my-2 list-none space-y-1 pl-0">{kids}</ul>;
    case "taskItem": {
      const done = node.attrs?.checked === true;
      return <li className="flex items-start gap-2 [&>div>p]:my-0">
        <span aria-hidden="true" className={`mt-1.5 grid size-4 shrink-0 place-items-center rounded border text-[0.625rem] leading-none ${done ? "border-brand-action bg-brand-action text-on-brand-action" : "border-border bg-surface"}`}>{done ? "✓" : ""}</span>
        <span className="sr-only">{done ? "Done: " : "To do: "}</span>
        <div className={`min-w-0 flex-1 ${done ? "text-text-muted line-through" : ""}`}>{kids}</div>
      </li>;
    }
    case "blockquote": return <blockquote className="my-3 border-l-[3px] border-border pl-4 text-text-secondary">{kids}</blockquote>;
    case "codeBlock": return <pre className="my-3 overflow-x-auto rounded-lg bg-surface-active p-3 font-mono text-[0.8125rem] leading-6"><code>{(node.content ?? []).map((child) => child.text ?? "").join("")}</code></pre>;
    case "horizontalRule": return <hr className="my-6 border-border-subtle" />;
    case "table": return <div className="my-3 overflow-x-auto"><table className="w-full border-collapse text-sm"><tbody>{kids}</tbody></table></div>;
    case "tableRow": return <tr>{kids}</tr>;
    case "tableHeader": return <th scope="col" className="border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-left font-semibold [&>p]:my-0">{kids}</th>;
    case "tableCell": return <td className="border border-border-subtle px-2.5 py-1.5 align-top [&>p]:my-0">{kids}</td>;
    case "image": {
      const attachmentId = attr(node, "attachmentId");
      const caption = attr(node, "caption");
      const decorative = node.attrs?.decorative === true;
      return <figure className="my-4">
        {attachmentId
          // eslint-disable-next-line @next/next/no-img-element -- workspace files are served by the app with access checks
          ? <img src={`/api/files/${attachmentId}`} alt={decorative ? "" : attr(node, "alt") ?? ""} className="max-h-[28rem] max-w-full rounded-lg border border-border-subtle" loading="lazy" />
          : <span className="block rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-text-muted">File unavailable</span>}
        {caption ? <figcaption className="mt-1.5 text-center text-xs text-text-muted">{caption}</figcaption> : null}
      </figure>;
    }
    case "details": return <details open className="my-2 rounded-lg border border-border-subtle px-3 py-2">{kids}</details>;
    case "detailsSummary": return <summary className="cursor-pointer font-medium">{(node.content ?? []).map((child, index) => <Inline key={index} node={child} base={base} />)}</summary>;
    case "detailsContent": return <div className="mt-1">{kids}</div>;
    case "callout": return <div role="note" className="my-3 flex gap-3 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
      <span aria-hidden="true" className="text-lg leading-7">{attr(node, "emoji") ?? "💡"}</span>
      <div className="min-w-0 flex-1 [&>p]:my-0.5">{kids}</div>
    </div>;
    case "fileBlock": {
      const attachmentId = attr(node, "attachmentId");
      return <p className="my-3">
        {attachmentId
          ? <a href={`/api/files/${attachmentId}`} className="inline-flex items-center gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-sm text-text-primary hover:bg-surface-hover"><Paperclip size={14} aria-hidden="true" />Attached file</a>
          : <span className="text-sm text-text-muted">File unavailable</span>}
      </p>;
    }
    case "decisionEmbed": {
      const decisionId = attr(node, "decisionId");
      return <p className="my-3">
        {decisionId
          ? <Link href={`${base}/decisions/${decisionId}`} className="inline-flex items-center gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-sm font-medium text-text-primary hover:bg-surface-hover"><Gavel size={14} aria-hidden="true" />Embedded decision</Link>
          : <span className="text-sm text-text-muted">This decision was deleted</span>}
      </p>;
    }
    case "decisionDraft": return <div className="my-3 rounded-xl border border-dashed border-border px-4 py-3">
      <p className="m-0 text-xs font-semibold uppercase tracking-[0.06em] text-text-muted">Decision to record</p>
      <p className="mb-0 mt-1 leading-7">{(node.content ?? []).map((child, index) => <Inline key={index} node={child} base={base} />)}</p>
    </div>;
    default: return kids;
  }
}

export function VersionView({ content, workspaceId, title }: { content: unknown; workspaceId: string; title: string }) {
  const doc = (content && typeof content === "object" ? content : { type: "doc", content: [] }) as Json;
  const empty = !(doc.content ?? []).some((node) => node.type !== "paragraph" || (node.content ?? []).length > 0);
  return <section aria-label={`Content of this version of ${title}`} className="min-w-0 text-[0.9375rem] text-text-primary wrap-anywhere">
    {empty ? <p className="m-0 text-sm italic text-text-muted">This version is empty.</p> : <Children node={doc} base={`/workspace/${workspaceId}`} />}
  </section>;
}
