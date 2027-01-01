"use client";

import { trpc } from "@/lib/trpc/api-client";

// Webhooks (H7 FRD, F7; FR-41 to FR-48). webhook.changed refreshes these in
// every tab (lib/live/rules.ts); here a change refreshes this tab at once.

export function useWebhooks(workspaceId: string) {
  return trpc.webhook.list.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) });
}

export function useWebhook(endpointId: string) {
  return trpc.webhook.get.useQuery({ endpointId }, { enabled: Boolean(endpointId) });
}

// A first attempt usually answers within a second or two. Where live updates
// are not set up, the log asks again until it has.
const SENDING_REFETCH_MS = 3_000;

export function useWebhookDeliveries(endpointId: string) {
  return trpc.webhook.deliveries.useInfiniteQuery({ endpointId }, {
    enabled: Boolean(endpointId),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: (query) => query.state.data?.pages[0]?.deliveries.some((delivery) => delivery.status === "PENDING" && delivery.attempts === 0) ? SENDING_REFETCH_MS : false,
  });
}

export function useWebhookDelivery(deliveryId: string) {
  return trpc.webhook.delivery.useQuery({ deliveryId });
}

export function useWebhookActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    utils.webhook.list.invalidate({ workspaceId }),
    utils.webhook.get.invalidate(),
    utils.webhook.deliveries.invalidate(),
  ]);
  return {
    create: trpc.webhook.create.useMutation({ onSuccess: () => { void refresh(); } }),
    update: trpc.webhook.update.useMutation({ onSuccess: () => { void refresh(); } }),
    setEnabled: trpc.webhook.setEnabled.useMutation({ onSuccess: () => { void refresh(); } }),
    rotateSecret: trpc.webhook.rotateSecret.useMutation({ onSuccess: () => { void refresh(); } }),
    // The page it was deleted from is about to close; only the list matters.
    remove: trpc.webhook.remove.useMutation({ onSuccess: () => utils.webhook.list.invalidate({ workspaceId }) }),
    test: trpc.webhook.test.useMutation({ onSuccess: () => { void refresh(); } }),
    redeliver: trpc.webhook.redeliver.useMutation({ onSuccess: () => { void refresh(); } }),
  };
}

// A plain sentence for a webhook mutation's error.
export function webhookError(error: { data?: { code?: string } | null; message?: string } | null | undefined, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Please wait a moment and try again.";
  if (code === "FORBIDDEN") return "You don't have access to this page.";
  // Input checks answer with a list of problems, not a sentence.
  if ((code === "BAD_REQUEST" || code === "CONFLICT" || code === "NOT_FOUND" || code === "PRECONDITION_FAILED") && error.message && !error.message.startsWith("[")) return error.message;
  return fallback;
}
