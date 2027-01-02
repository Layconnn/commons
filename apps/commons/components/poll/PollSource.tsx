"use client";

import Link from "next/link";

import { recordHeading } from "@/components/decision/recordStyles";
import { PollCard } from "./PollCard";

// "From a poll" on the decision record (FRD F10 step 4, FR-39): where the
// poll was, linked only for people who can read its conversation ("From a
// poll in a private conversation" otherwise), and the poll's final result.
// A discussion poll's discussion link is the record's existing source line.

export type PollSourceValue = { pollId: string } | null | undefined;
export type PollConversationSource = { visible: boolean; conversationId: string | null; title: string } | null | undefined;

export function PollSource({ workspaceId, source, conversation }: { workspaceId: string; source: PollSourceValue; conversation: PollConversationSource }) {
  if (!source) return null;
  const hidden = conversation && !conversation.visible;
  return <section aria-labelledby="poll-source-heading" className="min-w-0">
    <h2 id="poll-source-heading" className={recordHeading}>From a poll</h2>
    {conversation ? <p className="mt-2 text-sm text-text-secondary">
      {conversation.visible && conversation.conversationId
        ? <>Asked in <Link href={`/workspace/${workspaceId}/c/${conversation.conversationId}`} className="font-semibold text-brand-link hover:text-brand-link-hover hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{conversation.title}</Link></>
        : "Asked in a private conversation."}
    </p> : null}
    {/* The result itself only where the poll can be read. */}
    {hidden ? null : <PollCard workspaceId={workspaceId} pollId={source.pollId} />}
  </section>;
}
