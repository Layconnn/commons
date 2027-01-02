"use client";

import { CircleCheck, ListTodo } from "lucide-react";

import type { DeliveryChip as DeliveryChipData } from "@repo/validators/task";
import { StatusPill } from "@/components/ui/Canopy";
import { deliveryChipLabel } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

// The delivery chip (work FRD, FR-22): "No tasks", "2/5 tasks" or
// "Delivered" (lib/work/labels.ts deliveryChipLabel). Lists pass the chip
// from one delivery.chips query for the page of decisions (null while it
// loads); without the prop the chip asks for its own decision. The words
// carry the meaning, never the colour alone (NFR-5).
export type DeliveryChipProps = { workspaceId: string; decisionId: string; chip?: DeliveryChipData | null; className?: string };

export function DeliveryChipView({ chip, className = "" }: { chip: Pick<DeliveryChipData, "total" | "done" | "delivered">; className?: string }) {
  const label = deliveryChipLabel(chip);
  if (chip.delivered) {
    return <StatusPill tone="decided" className={`!py-px ${className}`}>
      <CircleCheck size={12} aria-hidden="true" /><span className="sr-only">Delivery: </span>{label}
    </StatusPill>;
  }
  return <StatusPill tone="neutral" className={`!py-px ${className}`}>
    <ListTodo size={12} aria-hidden="true" /><span className="sr-only">Delivery: </span>{label}
  </StatusPill>;
}

function OwnChip({ workspaceId, decisionId, className }: { workspaceId: string; decisionId: string; className?: string }) {
  const chips = trpc.delivery.chips.useQuery({ workspaceId, decisionIds: [decisionId] }, { enabled: Boolean(workspaceId && decisionId), retry: false });
  const chip = chips.data?.find((item) => item.decisionId === decisionId);
  return chip ? <DeliveryChipView chip={chip} className={className} /> : null;
}

export function DeliveryChip({ workspaceId, decisionId, chip, className }: DeliveryChipProps) {
  if (chip === undefined) return <OwnChip workspaceId={workspaceId} decisionId={decisionId} className={className} />;
  return chip ? <DeliveryChipView chip={chip} className={className} /> : null;
}
