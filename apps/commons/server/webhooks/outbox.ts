import type { Prisma } from "../../app/generated/prisma/client";

// The webhook outbox (H7 TDD, Webhooks; FRD FR-42, FR-43, NFR-13).
// recordActivity calls this in the same transaction as the activity event
// it just wrote. Row 1 ships a no-op; row 7 fills it: skip fast when the
// workspace has no endpoints (cached flag), map the kind to an event type,
// build the content-free payload, write the event and its deliveries.

export type OutboxDb = Pick<Prisma.TransactionClient, "webhookEndpoint" | "webhookEvent" | "webhookDelivery">;

export type OutboxActivity = {
  id: string;
  workspaceId: string;
  actorUserId: string | null;
  actorLabel: string;
  kind: string;
  subjectType: string;
  subjectId: string;
  summary: Prisma.JsonValue | null;
  via: string | null;
  viaLabel: string | null;
  createdAt: Date;
};

export async function enqueueWebhookEvents(db: OutboxDb, activity: OutboxActivity): Promise<void> {
  void db; void activity;
}
