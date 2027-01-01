import type { WebhookDeliveryView, WebhookEndpointView } from "@repo/validators/enterprise";

import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { deliveryStatus, ENDPOINT_STATUS } from "@/lib/enterprise/webhook-labels";

// Statuses in words; the colour only repeats them.
const ENDPOINT_TONES: Record<WebhookEndpointView["status"], StatusTone> = { active: "decided", failing: "attention", off: "neutral" };

export function EndpointStatusPill({ status }: { status: WebhookEndpointView["status"] }) {
  return <StatusPill tone={ENDPOINT_TONES[status]}>{ENDPOINT_STATUS[status]}</StatusPill>;
}

export function DeliveryStatusPill({ delivery }: { delivery: Pick<WebhookDeliveryView, "status" | "attempts"> }) {
  const tone: StatusTone = delivery.status === "DELIVERED" ? "decided" : delivery.status === "FAILED" ? "attention" : "proposal";
  return <StatusPill tone={tone}>{deliveryStatus(delivery)}</StatusPill>;
}
