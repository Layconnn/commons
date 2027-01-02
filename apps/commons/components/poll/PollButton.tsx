"use client";

import { ChartColumnBig } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { PollDialog } from "./PollDialog";

// The composer's Poll button (F10, FR-35): opens the poll dialog for a
// conversation, or for a discussion reply (FR-40).
export type PollButtonProps = {
  workspaceId: string;
  conversationId?: string;
  discussionId?: string;
  parentCommentId?: string | null;
  disabled?: boolean;
  // Prefill from /poll (FR-50).
  initial?: { question: string; options: string[] };
};

export function PollButton({ workspaceId, conversationId, discussionId, parentCommentId, disabled, initial }: PollButtonProps) {
  const [open, setOpen] = useState(Boolean(initial));
  const button = useRef<HTMLButtonElement>(null);
  // A polite confirmation for screen readers, cleared after a moment.
  const [posted, setPosted] = useState(false);
  useEffect(() => {
    if (!posted) return;
    const timer = setTimeout(() => setPosted(false), 4000);
    return () => clearTimeout(timer);
  }, [posted]);
  const place = conversationId ? { conversationId } : discussionId ? { discussionId, parentCommentId } : null;
  if (!place) return null;
  return <>
    <button ref={button} type="button" onClick={() => setOpen(true)} disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2.5 text-sm font-medium pointer-coarse:min-h-11 text-text-secondary transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:pointer-events-none disabled:opacity-55 max-[380px]:w-full max-[380px]:justify-center">
      <ChartColumnBig size={16} aria-hidden="true" /> Poll
    </button>
    {/* In a portal: the button sits inside the reply form, and forms cannot nest. */}
    {open ? createPortal(<PollDialog workspaceId={workspaceId} place={place} initial={initial} returnFocus={button} onClose={() => setOpen(false)} onPosted={() => setPosted(true)} />, document.body) : null}
    <span aria-live="polite" className="sr-only">{posted ? "Poll posted." : ""}</span>
  </>;
}
