"use client";

import { CornerUpLeft, X } from "lucide-react";

import type { MessageItem } from "@repo/validators/message";

// A quote reply (real time FRD, FR-22): the original's author and first 200
// characters, linking to it; "Original message deleted" once it is gone.
export function QuoteBlock({ quote, onOpen }: { quote: NonNullable<MessageItem["replyTo"]>; onOpen?: (messageId: string) => void }) {
  const text = quote.deleted ? "Original message deleted" : quote.preview || "Files";
  const inner = <>
    <CornerUpLeft size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-text-muted" />
    <span className="min-w-0">
      {quote.deleted ? null : <span className="mr-1.5 font-semibold text-text-primary">{quote.authorLabel}</span>}
      <span className={quote.deleted ? "italic text-text-muted" : "text-text-secondary"}>{text}</span>
    </span>
  </>;
  const classes = "mb-1 flex max-w-[72ch] min-w-0 items-start gap-1.5 rounded-sm border-l-2 border-border bg-surface-subtle px-2.5 py-1.5 text-left text-sm leading-5 wrap-anywhere";
  if (quote.deleted || !onOpen) return <div className={classes}>{inner}</div>;
  return <button type="button" onClick={() => onOpen(quote.id)} aria-label={`Replying to ${quote.authorLabel}: ${text}. Show the original message`} className={`${classes} hover:border-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring`}>{inner}</button>;
}

// Above the composer while replying: what the reply will quote, with Cancel.
export function ReplyingTo({ message, onCancel }: { message: MessageItem; onCancel: () => void }) {
  const preview = message.body.replace(/\s+/g, " ").trim().slice(0, 200) || "Files";
  return <div className="mb-2 flex min-w-0 items-start gap-2 rounded-sm border-l-2 border-brand-link bg-surface-subtle px-3 py-2 text-sm leading-5" role="status">
    <CornerUpLeft size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-link" />
    <p className="m-0 min-w-0 flex-1 wrap-anywhere text-text-secondary">Replying to <strong className="font-semibold text-text-primary">{message.author.label}</strong>: {preview}</p>
    <button type="button" onClick={onCancel} aria-label="Cancel reply" className="grid size-8 pointer-coarse:size-11 shrink-0 place-items-center rounded-sm text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"><X size={14} aria-hidden="true" /></button>
  </div>;
}
