"use client";

import { useMemo } from "react";

import type { DeliveryChip } from "@repo/validators/task";
import { DELIVERY_CHIPS_MAX } from "@repo/validators/task";
import { trpc } from "@/lib/trpc/api-client";

// Decision delivery (work FRD, F5 to F7; FR-17 to FR-28). This tab refreshes
// at once after its own change; other tabs and members follow through
// lib/live/rules.ts: task.changed (with x) refreshes delivery.forDecision and
// delivery.chips, DECISION_DELIVERED arrives as decision.edited, and a
// converted action item's chip and tick reach the page through page.content.

export function useDeliveryView(workspaceId: string, decisionId: string, enabled = true) {
  return trpc.delivery.forDecision.useQuery({ workspaceId, decisionId }, { enabled: enabled && Boolean(workspaceId && decisionId), retry: false });
}

export function useFollowUpCandidates(workspaceId: string, decisionId: string, enabled = true) {
  return trpc.delivery.followUpCandidates.useQuery({ workspaceId, decisionId }, { enabled: enabled && Boolean(workspaceId && decisionId), retry: false });
}

// One delivery.chips query for a page of decisions (FR-22); ids past the
// limit are left out rather than failing the list.
export function useDeliveryChips(workspaceId: string, decisionIds: readonly string[]): Map<string, DeliveryChip> {
  const ids = useMemo(() => [...new Set(decisionIds)].sort().slice(0, DELIVERY_CHIPS_MAX), [decisionIds]);
  const chips = trpc.delivery.chips.useQuery({ workspaceId, decisionIds: ids }, { enabled: Boolean(workspaceId) && ids.length > 0, retry: false, placeholderData: (previous) => previous });
  return useMemo(() => new Map((chips.data ?? []).map((chip) => [chip.decisionId, chip])), [chips.data]);
}

// Chips for decisions from several workspaces (Home's "Decided this week"):
// one query per workspace.
export function useDeliveryChipsAcross(items: readonly { workspaceId: string; decisionId: string }[]): Map<string, DeliveryChip> {
  const groups = useMemo(() => {
    const byWorkspace = new Map<string, string[]>();
    for (const item of items) byWorkspace.set(item.workspaceId, [...(byWorkspace.get(item.workspaceId) ?? []), item.decisionId]);
    return [...byWorkspace].map(([workspaceId, ids]) => ({ workspaceId, decisionIds: [...new Set(ids)].sort().slice(0, DELIVERY_CHIPS_MAX) }));
  }, [items]);
  const results = trpc.useQueries((t) => groups.map((group) => t.delivery.chips(group, { retry: false })));
  return new Map(results.flatMap((result) => result.data ?? []).map((chip) => [chip.decisionId, chip]));
}

function useRefresh() {
  const utils = trpc.useUtils();
  return (decisionId?: string) => {
    void utils.delivery.forDecision.invalidate(decisionId ? { decisionId } : undefined);
    void utils.delivery.followUpCandidates.invalidate(decisionId ? { decisionId } : undefined);
    void utils.delivery.chips.invalidate();
    void utils.task.invalidate();
  };
}

export function useDeliveryActions() {
  const refresh = useRefresh();
  const utils = trpc.useUtils();
  return {
    createFromFollowUps: trpc.delivery.createFromFollowUps.useMutation({ onSuccess: (_tasks, input) => refresh(input.decisionId) }),
    dismissSuggestion: trpc.delivery.dismissSuggestion.useMutation({ onSuccess: (_result, input) => refresh(input.decisionId) }),
    moveToReplacement: trpc.delivery.moveToReplacement.useMutation({
      onSuccess: () => {
        refresh();
        void utils.decision.invalidate();
      },
    }),
    convertActionItems: trpc.delivery.convertActionItems.useMutation({
      onSuccess: (_result, input) => {
        refresh();
        void utils.meeting.items.invalidate({ pageId: input.pageId });
        void utils.pageTask.invalidate();
        void utils.home.needsYou.invalidate();
      },
    }),
  };
}

type TrpcLikeError = { message?: string; data?: { code?: string } | null } | null | undefined;

// A sentence for a failed call; input checks answer with a list of issues,
// not a sentence, so they get the fallback.
export function deliveryError(error: TrpcLikeError, fallback: string): string | null {
  if (!error) return null;
  const code = error.data?.code;
  if (code === "TOO_MANY_REQUESTS") return "Too many changes. Wait a minute and try again.";
  const sentence = error.message && !/^[[{]/.test(error.message.trim()) ? error.message : null;
  if (code === "CONFLICT" || code === "FORBIDDEN" || code === "BAD_REQUEST" || code === "NOT_FOUND") return sentence ?? fallback;
  if (code === "SERVICE_UNAVAILABLE") return "Tasks aren't available here yet.";
  return fallback;
}
