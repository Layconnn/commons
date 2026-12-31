"use client";

import { useRouter } from "next/navigation";

import { trpc } from "@/lib/trpc/api-client";
import type { ConversationSummary } from "@repo/validators/conversation";

// Direct and group messages on the client (real time FRD, F4, FR-11 to FR-15).

export const conversationPath = (workspaceId: string, conversationId: string) => `/workspace/${workspaceId}/c/${conversationId}`;
// A conversation that does not exist yet: created by its first message (F4).
export const draftPath = (workspaceId: string, draftKey: string) => `/workspace/${workspaceId}/c/new?to=${encodeURIComponent(draftKey)}`;

export function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "data" in error
    ? (error as { data?: { code?: string } | null }).data?.code
    : undefined;
}

// The server's message when it is meant for people (validation, not found);
// otherwise the fallback.
export function directError(error: unknown, fallback: string): string | null {
  if (!error) return null;
  const code = errorCode(error);
  if (code === "SERVICE_UNAVAILABLE") return "Direct messages aren't available in this workspace yet.";
  if (code === "FORBIDDEN" || code === "UNAUTHORIZED") return "You no longer have access to this workspace.";
  if (code === "TOO_MANY_REQUESTS") return "Too many attempts. Please wait a moment and try again.";
  if ((code === "NOT_FOUND" || code === "BAD_REQUEST") && error instanceof Error && error.message && !error.message.startsWith("[")) return error.message;
  return fallback;
}

// Opens the conversation with these people (you are always in it), or its
// draft when it has no message yet. An empty list is "message yourself".
export function useOpenDirect(workspaceId: string, onOpened?: () => void) {
  const router = useRouter();
  const open = trpc.direct.open.useMutation({
    onSuccess: (result) => {
      onOpened?.();
      router.push(result.draftKey === null ? conversationPath(workspaceId, result.conversationId) : draftPath(workspaceId, result.draftKey));
    },
  });
  return {
    open: (userIds: string[]) => open.mutate({ workspaceId, userIds }),
    isPending: open.isPending,
    error: open.error,
    reset: open.reset,
  };
}

// The sidebar's Direct messages (FR-14): conversations with a message, newest first.
export function directConversations(items: ConversationSummary[] | undefined): ConversationSummary[] {
  return (items ?? [])
    .filter((item) => (item.kind === "DIRECT" || item.kind === "GROUP") && item.lastMessageAt)
    .sort((a, b) => new Date(b.lastMessageAt!).getTime() - new Date(a.lastMessageAt!).getTime() || a.label.localeCompare(b.label));
}

export const directFieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-focus-ring focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/25";
