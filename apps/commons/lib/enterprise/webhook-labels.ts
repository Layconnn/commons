import type { AuditLogAreaKey, WebhookCatalogEntry, WebhookDeliveryView, WebhookEndpointView, WebhookEventType } from "@repo/validators/enterprise";

import { AUDIT_LOG_AREAS } from "./audit-labels";
import { WEBHOOK_TIMEOUT_MS } from "./limits";
import { WEBHOOK_CATALOG } from "./webhook-events";

// Words for the Webhooks pages (H7 FRD, FR-47, FR-48).

// The host names an endpoint; the whole address can carry a key.
export function endpointHost(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

export const ENDPOINT_STATUS: Record<WebhookEndpointView["status"], string> = { active: "Active", failing: "Failing", off: "Off" };

export function eventsSummary(events: readonly WebhookEventType[]): string {
  if (!events.length) return "All events";
  return events.length === 1 ? "1 event" : `${events.length} events`;
}

type DeliveryState = Pick<WebhookDeliveryView, "status" | "attempts">;

export function deliveryStatus(delivery: DeliveryState): string {
  if (delivery.status === "DELIVERED") return "Delivered";
  if (delivery.status === "FAILED") return "Failed";
  return delivery.attempts === 0 ? "Sending" : "Retrying";
}

const ERRORS: Record<string, string> = {
  timeout: `No answer within ${WEBHOOK_TIMEOUT_MS / 1000} seconds`,
  refused_address: "This address can't receive webhooks",
  redirect: "Redirected; redirects aren't followed",
  tls: "The secure connection failed",
  network: "Couldn't connect",
  endpoint_off: "The endpoint was turned off",
  interrupted: "The last attempt didn't finish",
  secret_unavailable: "The signing secret can't be read; rotate it",
};

// What the receiver answered, or why there is no answer.
export function deliveryResult(delivery: Pick<WebhookDeliveryView, "status" | "attempts" | "lastStatusCode" | "lastError">): string {
  const reason = delivery.lastError && delivery.lastError !== "http" ? ERRORS[delivery.lastError] ?? "The attempt failed" : null;
  const answer = delivery.lastStatusCode ? `HTTP ${delivery.lastStatusCode}` : null;
  if (reason) return answer ? `${answer} · ${reason}` : reason;
  return answer ?? "No answer yet";
}

export function durationText(ms: number | null): string {
  if (ms === null) return "—";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

// The catalog by area, for the endpoint form and the developers page.
export const CATALOG_BY_AREA: ReadonlyArray<{ area: AuditLogAreaKey; label: string; entries: WebhookCatalogEntry[] }> = AUDIT_LOG_AREAS
  .map(({ key, label }) => ({ area: key, label, entries: WEBHOOK_CATALOG.filter((entry) => entry.area === key) }))
  .filter((group) => group.entries.length > 0);
