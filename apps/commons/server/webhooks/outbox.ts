import type { Prisma } from "../../app/generated/prisma/client";

import { webhookEventFor } from "../../lib/enterprise/webhook-events";
import { emitLive } from "../live/publish";
import { knownToHaveNone, rememberNone } from "./endpoint-flag";
import { kickDeliveries } from "./kick";
import { newEventId, subjectUrl, webhookData, type WebhookPayload } from "./payload";

// The webhook outbox (H7 TDD, Webhooks; FRD FR-42, FR-43, NFR-13).
// recordActivity calls this in the same transaction as the activity event
// it just wrote, so a committed change always has its deliveries and a
// rolled-back one never does. Private pages, private channels and direct
// messages record no activity, so nothing here can name them.

export type OutboxDb = Pick<Prisma.TransactionClient, "webhookEndpoint" | "webhookEvent" | "webhookDelivery" | "workspace" | "workspaceMember">;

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

const isPrivate = (summary: Prisma.JsonValue | null) =>
  Boolean(summary && typeof summary === "object" && !Array.isArray(summary) && summary.private === true);

export async function enqueueWebhookEvents(db: OutboxDb, activity: OutboxActivity): Promise<void> {
  const type = webhookEventFor(activity.kind);
  if (!type || isPrivate(activity.summary)) return;
  if (await knownToHaveNone(activity.workspaceId)) return;

  const endpoints = await db.webhookEndpoint.findMany({ where: { workspaceId: activity.workspaceId, enabled: true }, select: { id: true, events: true } });
  if (!endpoints.length) {
    await rememberNone(activity.workspaceId);
    return;
  }
  // No events chosen means all of them.
  const subscribed = endpoints.filter((endpoint) => endpoint.events.length === 0 || endpoint.events.includes(type));
  if (!subscribed.length) return;

  const [workspace, member] = await Promise.all([
    db.workspace.findUnique({ where: { id: activity.workspaceId }, select: { name: true } }),
    activity.actorUserId
      // membership: guest-aware (the actor's role, a guest's included)
      ? db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: activity.workspaceId, userId: activity.actorUserId } }, select: { role: true } })
      : null,
  ]);
  const data = webhookData(activity.summary);
  // Someone who just left has no membership any more; the event says what they were.
  const role = member?.role ?? (data.left === true && typeof data.previousRole === "string" ? data.previousRole : null);
  const id = newEventId();
  const payload: WebhookPayload = {
    id, type, createdAt: activity.createdAt.toISOString(),
    workspace: { id: activity.workspaceId, name: workspace?.name ?? "" },
    actor: { id: activity.actorUserId, name: activity.actorLabel, role, via: activity.via ?? "APP", guest: role === "GUEST" },
    subject: { type: activity.subjectType.toLowerCase(), id: activity.subjectId, url: subjectUrl(activity, data) },
    data,
  };
  await createEvent(db, { id, workspaceId: activity.workspaceId, type, payload, activityEventId: activity.id, endpointIds: subscribed.map((endpoint) => endpoint.id) });
}

// One event with a delivery per endpoint, due now, and its first attempt
// after the response. Also used for test events.
export async function createEvent(
  db: Pick<OutboxDb, "webhookEvent">,
  event: { id: string; workspaceId: string; type: string; payload: WebhookPayload; activityEventId?: string; endpointIds: string[] },
): Promise<string[]> {
  const created = await db.webhookEvent.create({
    data: {
      id: event.id, workspaceId: event.workspaceId, type: event.type, payload: event.payload, activityEventId: event.activityEventId,
      deliveries: { create: event.endpointIds.map((endpointId) => ({ endpointId, nextAttemptAt: new Date() })) },
    },
    select: { deliveries: { select: { id: true, endpointId: true } } },
  });
  for (const delivery of created.deliveries) emitLive({ k: "webhook.changed", w: event.workspaceId, x: delivery.endpointId });
  const ids = created.deliveries.map((delivery) => delivery.id);
  kickDeliveries(ids);
  return ids;
}
