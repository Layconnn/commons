"use client";

import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";

import type { ConversationDetail } from "@repo/validators/conversation";
import { ChannelHeader } from "@/components/channel/ChannelHeader";
import { ChannelJoinBar } from "@/components/channel/ChannelJoinBar";
import { ConversationMentions } from "@/components/guests/ConversationMentions";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Composer } from "@/components/conversation/Composer";
import { ConversationView, JumpToLatest } from "@/components/conversation/ConversationView";
import { PromoteSelectionBar } from "@/components/conversation/MessagePromotion";
import { PromoteMessageDialog } from "@/components/conversation/PromoteMessageDialog";
import { TypingIndicator } from "@/components/presence/TypingIndicator";
import { DirectHeader } from "@/components/direct/DirectHeader";
import { useAuth } from "@/hooks/useAuth";
import { ConversationContext, useConversation } from "@/hooks/useConversation";
import { trpc } from "@/lib/trpc/api-client";

// A conversation (real time FRD, F2 to F7; TDD, Client): a channel, a direct
// or a group message. The header, the message log and the footer each hold
// the rows' slots. Full content width with the composer pinned to the bottom
// (docs/DESIGN_SYSTEM.md); on phones the conversation is full screen and the
// composer rides above the keyboard (visual viewport, NFR-5).

const NOT_FOUND = "This conversation doesn't exist, or it's private and you're not in it.";

// How far the on-screen keyboard covers the layout viewport, so the pinned
// composer stays above it on phones.
function useKeyboardInset() {
  const target = useRef<HTMLElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      if (target.current) target.current.style.bottom = inset > 40 ? `${inset}px` : "0px";
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return target;
}

function Conversation({ workspaceId, data, focusMessageId }: { workspaceId: string; data: ConversationDetail; focusMessageId: string | null }) {
  const { user } = useAuth();
  const guest = useViewerIsGuest();
  const store = useConversation(workspaceId, data, user?.id);
  const conversationId = data.id;
  const footer = useKeyboardInset();

  return <ConversationContext.Provider value={store}>
    <div className="flex min-h-[calc(100dvh-221px)] min-[801px]:min-h-[calc(100dvh-161px)] w-full min-w-0 flex-col">
      <header className="min-w-0 border-b border-border-subtle pb-3">
        {/* H3 slots (conversation header): real-time rows replace their own placeholder with one line. */}
        {data.kind === "PUBLIC_CHANNEL" || data.kind === "PRIVATE_CHANNEL" ? <ChannelHeader workspaceId={workspaceId} conversation={data} /> : null}
        {data.kind === "DIRECT" || data.kind === "GROUP" ? <DirectHeader workspaceId={workspaceId} conversation={data} /> : null}
        {/* /H3 slots */}
        <h1 className="sr-only">{data.label}</h1>
      </header>
      <div className="min-h-0 min-w-0 flex-1">
        <ConversationView workspaceId={workspaceId} conversation={data} focusMessageId={focusMessageId} />
      </div>
      <footer ref={footer} className="sticky bottom-0 z-20 min-w-0 bg-canvas pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2">
        <div className="relative">
          <JumpToLatest store={store} />
        </div>
        {/* H3 slots (conversation footer): real-time rows replace their own placeholder with one line. */}
        <TypingIndicator workspaceId={workspaceId} conversationId={conversationId} viewerId={user?.id ?? ""} />
        <ChannelJoinBar workspaceId={workspaceId} conversation={data} />
        {/* /H3 slots */}
        {data.can.post ? <ConversationMentions workspaceId={workspaceId} conversationId={conversationId} kind={data.kind}>
          <Composer workspaceId={workspaceId} conversationId={conversationId} kind={data.kind} label={data.label} />
        </ConversationMentions> : null}
      </footer>
    </div>
    {guest ? null : <>
      <PromoteSelectionBar workspaceId={workspaceId} conversationId={conversationId} />
      <PromoteMessageDialog workspaceId={workspaceId} conversation={data} />
    </>}
  </ConversationContext.Provider>;
}

function ConversationPage() {
  const { workspaceId, conversationId } = useParams<{ workspaceId: string; conversationId: string }>();
  const params = useSearchParams();
  const focusMessageId = params?.get("m") ?? null;
  const conversation = trpc.conversation.get.useQuery({ workspaceId, conversationId }, { retry: false });

  const guest = useViewerIsGuest();
  const code = conversation.error?.data?.code;
  // Unshared while open (H7 FR-22): close it, whatever is still cached.
  if (guest && conversation.data && (code === "NOT_FOUND" || code === "FORBIDDEN")) {
    return <div className="w-full min-w-0 py-6"><EmptyState title="This was unshared with you." description="Ask the person who invited you if you still need it." /></div>;
  }

  if (!conversation.data) {
    return <div className="w-full min-w-0 py-6">{conversation.error
      ? code === "NOT_FOUND" || code === "FORBIDDEN"
        ? <EmptyState title="Conversation not found" description={NOT_FOUND} />
        : <ErrorState title="Could not load this conversation" description="Please try again in a moment." onRetry={() => void conversation.refetch()} retrying={conversation.isFetching} />
      : <LoadingState label="Loading conversation…" />}</div>;
  }

  // A new conversation starts with a fresh store.
  return <Conversation key={conversation.data.id} workspaceId={workspaceId} data={conversation.data} focusMessageId={focusMessageId} />;
}

export default function ConversationRoute() {
  return <Suspense fallback={<div className="w-full min-w-0 py-6"><LoadingState label="Loading conversation…" /></div>}>
    <ConversationPage />
  </Suspense>;
}
