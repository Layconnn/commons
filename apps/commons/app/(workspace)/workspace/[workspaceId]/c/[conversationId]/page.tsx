"use client";

import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { ChannelHeader } from "@/components/channel/ChannelHeader";
import { ChannelJoinBar } from "@/components/channel/ChannelJoinBar";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Composer } from "@/components/conversation/Composer";
import { ConversationView } from "@/components/conversation/ConversationView";
import { trpc } from "@/lib/trpc/api-client";

// A conversation (real time FRD, F2 to F5; TDD, Client): a channel, a direct
// or a group message. The page shell from row 1: the header, the message log
// and the footer each hold the rows' slots; row 3 owns the page after this.
// Full content width with the composer pinned to the bottom (docs/DESIGN_SYSTEM.md);
// on phones the conversation is full screen.

const NOT_FOUND = "This conversation doesn't exist, or it's private and you're not in it.";

function ConversationPage() {
  const { workspaceId, conversationId } = useParams<{ workspaceId: string; conversationId: string }>();
  const params = useSearchParams();
  const focusMessageId = params?.get("m") ?? null;
  const conversation = trpc.conversation.get.useQuery({ workspaceId, conversationId }, { retry: false });

  if (!conversation.data) {
    const code = conversation.error?.data?.code;
    return <div className="w-full min-w-0 py-6">{conversation.error
      ? code === "NOT_FOUND" || code === "FORBIDDEN"
        ? <EmptyState title="Conversation not found" description={NOT_FOUND} />
        : code === "SERVICE_UNAVAILABLE"
          ? <EmptyState title="Conversations are on their way" description="Channels and direct messages aren't available in this workspace yet." />
          : <ErrorState title="Could not load this conversation" description="Please try again in a moment." onRetry={() => void conversation.refetch()} retrying={conversation.isFetching} />
      : <LoadingState label="Loading conversation…" />}</div>;
  }

  const data = conversation.data;
  return <div className="flex min-h-[calc(100dvh-4rem)] w-full min-w-0 flex-col">
    <header className="min-w-0 border-b border-border-subtle pb-3">
      {/* H3 slots (conversation header): real-time rows replace their own placeholder with one line. */}
      {data.kind === "PUBLIC_CHANNEL" || data.kind === "PRIVATE_CHANNEL" ? <ChannelHeader workspaceId={workspaceId} conversation={data} /> : null}
      {/* H3 row 4: {data.kind === "DIRECT" || data.kind === "GROUP" ? <DirectHeader workspaceId={workspaceId} conversation={data} /> : null} */}
      {/* /H3 slots */}
      <h1 className="sr-only">{data.label}</h1>
    </header>
    <div className="min-h-0 min-w-0 flex-1">
      <ConversationView workspaceId={workspaceId} conversation={data} focusMessageId={focusMessageId} />
    </div>
    <footer className="sticky bottom-0 min-w-0 bg-canvas pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2">
      {/* H3 slots (conversation footer): real-time rows replace their own placeholder with one line. */}
      {/* H3 row 5: <TypingIndicator workspaceId={workspaceId} conversationId={conversationId} viewerId={viewerId} /> */}
      <ChannelJoinBar workspaceId={workspaceId} conversation={data} />
      {/* /H3 slots */}
      {data.can.post ? <Composer workspaceId={workspaceId} conversationId={conversationId} kind={data.kind} label={data.label} /> : null}
    </footer>
  </div>;
}

export default function ConversationRoute() {
  return <Suspense fallback={<div className="w-full min-w-0 py-6"><LoadingState label="Loading conversation…" /></div>}>
    <ConversationPage />
  </Suspense>;
}
