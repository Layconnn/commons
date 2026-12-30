"use client";

import { Archive, Hash } from "lucide-react";

import type { ConversationDetail } from "@repo/validators/conversation";
import { Button } from "@/components/ui/Button";
import { useChannelActions } from "@/hooks/useChannels";
import { ERROR_COPY } from "@/lib/realtime/labels";

import { channelError } from "./channelUI";

// In place of the composer (real time FRD, F2, F3, FR-7): "Join channel" for
// a public channel you are reading without having joined, and the archived
// bar ("This channel is archived.") with Unarchive for stewards. Joining posts
// "Ada joined." and the composer appears once conversation.get says you can post.
export type ChannelJoinBarProps = {
  workspaceId: string;
  conversation: ConversationDetail;
};

const barClasses = "flex min-w-0 flex-col gap-3 rounded-2xl border border-border-subtle bg-surface-subtle px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between";

export function ChannelJoinBar({ workspaceId, conversation }: ChannelJoinBarProps) {
  const { join, unarchive } = useChannelActions(workspaceId);
  const isChannel = conversation.kind === "PUBLIC_CHANNEL" || conversation.kind === "PRIVATE_CHANNEL";
  if (!isChannel) return null;
  const ref = { workspaceId, conversationId: conversation.id };

  if (conversation.archivedAt) {
    const error = channelError(unarchive.error, "Could not unarchive the channel. Please try again.");
    return <div role="region" aria-label="Archived channel" className={barClasses}>
      <p className="m-0 flex items-center gap-2 text-sm text-text-secondary">
        <Archive size={16} aria-hidden="true" className="shrink-0" />
        {conversation.can.archive ? ERROR_COPY.archivedSteward : ERROR_COPY.archived}
      </p>
      {conversation.can.archive ? <div className="flex flex-col items-start gap-1 sm:items-end">
        <Button variant="secondary" disabled={unarchive.isPending} onClick={() => unarchive.mutate(ref)}>{unarchive.isPending ? "Unarchiving..." : "Unarchive"}</Button>
        {error ? <p role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
      </div> : null}
    </div>;
  }

  if (conversation.participant || !conversation.can.join) return null;
  const error = channelError(join.error, "Could not join the channel. Please try again.");
  return <div role="region" aria-label="Join channel" className={barClasses}>
    <p className="m-0 flex min-w-0 items-center gap-2 text-sm text-text-secondary">
      <Hash size={16} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 wrap-anywhere">You&rsquo;re reading <span className="font-medium text-text-primary">#{conversation.name}</span>. Join to post and get its unread counts.</span>
    </p>
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button variant="primary" disabled={join.isPending} onClick={() => join.mutate(ref)}>{join.isPending ? "Joining..." : "Join channel"}</Button>
      {error ? <p role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
    </div>
  </div>;
}
