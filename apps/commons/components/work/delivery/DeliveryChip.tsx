"use client";

import type { DeliveryChip as DeliveryChipData } from "@repo/validators/task";

// The delivery chip (work FRD, FR-22): "No tasks", "2/5 tasks" or
// "Delivered" (lib/work/labels.ts deliveryChipLabel). Lists pass the chip
// from one delivery.chips query for the page of decisions; without it the
// chip asks for its own decision.
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it renders nothing.
export type DeliveryChipProps = { workspaceId: string; decisionId: string; chip?: DeliveryChipData | null };

export function DeliveryChip({ workspaceId, decisionId, chip }: DeliveryChipProps) {
  void workspaceId;
  void decisionId;
  void chip;
  return null;
}
