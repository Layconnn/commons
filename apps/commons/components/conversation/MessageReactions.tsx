"use client";

import { SmilePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { REACTION_EMOJI } from "@repo/validators/discussion";
import type { MessageReaction } from "@repo/validators/message";
import { reactedBy } from "@/components/common/ReactionBar";
import { trpc } from "@/lib/trpc/api-client";

// Reactions on a message (real time FRD, FR-20): the same eight emoji as
// discussions, counts with who reacted in the tooltip and accessible name,
// the viewer's own highlighted, and a small picker. Participants of an open
// conversation react; everyone who can read it sees them.

export const REACTION_NAMES: Record<string, string> = { "👍": "thumbs up", "❤️": "heart", "🎉": "party", "😄": "smile", "🤔": "thinking", "👀": "eyes", "🚀": "rocket", "✅": "check" };

type Emoji = (typeof REACTION_EMOJI)[number];

export function useReactToMessage(onDone?: (reactions: MessageReaction[]) => void) {
  return trpc.message.react.useMutation({ onSuccess: (result) => onDone?.(result.reactions) });
}

export function ReactionPicker({ reactions, onPick, onClose, className = "" }: { reactions: MessageReaction[]; onPick: (emoji: Emoji) => void; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);
  return <div
    ref={ref}
    role="menu"
    aria-label="Choose a reaction"
    onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const buttons = Array.from(ref.current?.querySelectorAll("button") ?? []);
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(index + (event.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
      }
    }}
    className={`z-30 flex gap-0.5 rounded-sm border border-control-border bg-surface p-1 shadow-float ${className}`}
  >
    {REACTION_EMOJI.map((emoji) => {
      const mine = reactions.some((item) => item.emoji === emoji && item.mine);
      return <button key={emoji} type="button" role="menuitemcheckbox" aria-checked={mine} aria-label={`React with ${REACTION_NAMES[emoji]}`} onClick={() => onPick(emoji)} className={`grid size-9 place-items-center rounded-sm text-lg hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring ${mine ? "bg-surface-active" : ""}`}>{emoji}</button>;
    })}
  </div>;
}

export function MessageReactions({ workspaceId, messageId, reactions, canReact, onChange }: {
  workspaceId: string;
  messageId: string;
  reactions: MessageReaction[];
  canReact: boolean;
  onChange?: (reactions: MessageReaction[]) => void;
}) {
  const react = useReactToMessage(onChange);
  const [picking, setPicking] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  if (!reactions.length && !picking) return null;
  const toggle = (emoji: Emoji) => { if (canReact) react.mutate({ workspaceId, messageId, emoji }); };

  return <div className="relative mt-1.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="Reactions">
    {reactions.map((item) => {
      const who = reactedBy(item);
      return <button
        key={item.emoji}
        type="button"
        onClick={() => toggle(item.emoji)}
        disabled={!canReact || react.isPending}
        aria-pressed={item.mine}
        aria-label={`${REACTION_NAMES[item.emoji] ?? item.emoji} ${item.count}${item.mine ? ", you reacted" : ""}. ${who}`}
        title={who}
        className={`inline-flex min-h-8 items-center gap-1 rounded-sm border px-2 pointer-coarse:min-h-11 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-default motion-reduce:transition-none ${item.mine ? "border-brand-link bg-surface-active text-brand-link" : "border-control-border text-text-secondary hover:bg-surface-hover"}`}
      ><span aria-hidden="true" className="text-sm leading-none">{item.emoji}</span>{item.count}</button>;
    })}
    {canReact && reactions.length ? <button
      ref={triggerRef}
      type="button"
      onClick={() => setPicking((open) => !open)}
      aria-expanded={picking}
      aria-label="Add reaction"
      title="Add reaction"
      className="inline-flex size-8 items-center justify-center rounded-sm pointer-coarse:size-11 text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
    ><SmilePlus size={15} aria-hidden="true" /></button> : null}
    {picking ? <ReactionPicker className="absolute bottom-full left-0 mb-1" reactions={reactions} onPick={(emoji) => { toggle(emoji); setPicking(false); triggerRef.current?.focus(); }} onClose={() => setPicking(false)} /> : null}
  </div>;
}
