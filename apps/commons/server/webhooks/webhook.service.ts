import type {
  CreateWebhookInput,
  UpdateWebhookInput,
  WebhookDeliveryView,
  WebhookEndpointView,
  WebhookEventType,
  WebhookSecretResult,
} from "@repo/validators/enterprise";

import type { Prisma } from "../../app/generated/prisma/client";
import { DNS_TIMEOUT_MS, ENDPOINTS_PER_WORKSPACE, WEBHOOK_DELIVERIES_PAGE, WEBHOOK_LOG_DAYS, WEBHOOK_SECRET_OVERLAP_MS } from "../../lib/enterprise/limits";
import { prisma, prismaTx } from "../db/prisma";
import { recordAudit, type RecordAuditInput } from "../enterprise/audit";
import { requireCapability } from "../enterprise/capabilities";
import { fullMemberRole } from "../enterprise/membership";
import { checkPublicUrl, NetError, resolvePublic } from "../enterprise/net";
import { seal } from "../enterprise/seal";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { activityActorLabel } from "../services/activity.service";
import { closePending, endpointLabel, PING, requestHeaders } from "./deliver";
import { markHasEndpoints } from "./endpoint-flag";
import { createEvent } from "./outbox";
import { appOrigin, newEventId, webhookBody, type WebhookPayload } from "./payload";
import { kickDeliveries } from "./kick";
import { mintWebhookSecret } from "./signature";

// Webhook endpoints and their delivery log (H7 TDD, Webhooks; FRD FR-41,
// FR-44, FR-46 to FR-48). Everything takes MANAGE_INTEGRATIONS. The signing
// secret leaves the server twice only: when the endpoint is created and when
// the secret is rotated.

export type WebhookContext = { requestId: string; client?: RecordAuditInput["client"] };

const ENDPOINT = {
  id: true, workspaceId: true, url: true, description: true, events: true, enabled: true, disabledReason: true, failingSince: true,
  consecutiveFailures: true, previousSecretUntil: true, createdById: true, createdByLabel: true, createdAt: true, updatedAt: true,
} satisfies Prisma.WebhookEndpointSelect;
type EndpointRow = Prisma.WebhookEndpointGetPayload<{ select: typeof ENDPOINT }>;

const DELIVERY = {
  id: true, eventId: true, status: true, attempts: true, nextAttemptAt: true, lastStatusCode: true, lastDurationMs: true, lastError: true,
  createdAt: true, deliveredAt: true, event: { select: { type: true } },
} satisfies Prisma.WebhookDeliverySelect;
type DeliveryRow = Prisma.WebhookDeliveryGetPayload<{ select: typeof DELIVERY }>;

function endpointView(row: EndpointRow): WebhookEndpointView {
  return {
    id: row.id, workspaceId: row.workspaceId, url: row.url, description: row.description, events: row.events as WebhookEventType[],
    status: !row.enabled ? "off" : row.failingSince ? "failing" : "active",
    enabled: row.enabled,
    disabledReason: row.enabled ? null : row.disabledReason === "failing" ? "failing" : "manual",
    failingSince: row.failingSince, consecutiveFailures: row.consecutiveFailures,
    previousSecretUntil: row.previousSecretUntil && row.previousSecretUntil > new Date() ? row.previousSecretUntil : null,
    createdBy: { id: row.createdById, label: row.createdByLabel }, createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}

function deliveryView(row: DeliveryRow): WebhookDeliveryView {
  return {
    id: row.id, eventId: row.eventId, eventType: row.event.type as WebhookEventType, status: row.status, attempts: row.attempts, nextAttemptAt: row.nextAttemptAt,
    lastStatusCode: row.lastStatusCode, lastDurationMs: row.lastDurationMs, lastError: row.lastError, createdAt: row.createdAt, deliveredAt: row.deliveredAt,
  };
}

// The endpoint, for someone who manages integrations where it lives. Its id
// alone tells a stranger nothing.
async function requireEndpoint(userId: string, endpointId: string, requestId: string, missing = "Endpoint not found."): Promise<EndpointRow> {
  const endpoint = await prisma.webhookEndpoint.findUnique({ where: { id: endpointId }, select: ENDPOINT });
  if (!endpoint || !(await fullMemberRole(prismaTx, endpoint.workspaceId, userId))) throw new AppError("NOT_FOUND", missing);
  await requireCapability(endpoint.workspaceId, userId, "MANAGE_INTEGRATIONS", requestId);
  return endpoint;
}

const REFUSED = "This address can't receive webhooks.";

// The URL rules (FR-46), checked again at every attempt: a name can point elsewhere by then.
async function assertReceivable(raw: string): Promise<void> {
  const checked = checkPublicUrl(raw);
  if (!checked.ok) {
    if (checked.reason === "scheme") throw new AppError("BAD_REQUEST", "Use an address that starts with https://.");
    if (checked.reason === "credentials") throw new AppError("BAD_REQUEST", "Leave the user name and password out of the address. Deliveries are signed instead.");
    if (checked.reason === "port") throw new AppError("BAD_REQUEST", "Use port 443, or a port from 1024 to 65535.");
    throw new AppError("BAD_REQUEST", REFUSED);
  }
  if (checked.test) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      resolvePublic(checked.url.hostname.replace(/^\[|\]$/g, "")),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new NetError("timeout", "The lookup timed out.")), DNS_TIMEOUT_MS); }),
    ]);
  } catch (error) {
    if (error instanceof NetError && error.code === "refused_address") throw new AppError("BAD_REQUEST", REFUSED);
    throw new AppError("BAD_REQUEST", "We couldn't find that address. Check the host name and try again.");
  } finally {
    clearTimeout(timer);
  }
}

const target = (endpoint: { id: string; url: string; description: string | null }) => ({ type: "WEBHOOK", id: endpoint.id, label: endpointLabel(endpoint) });
const changed = (endpoint: { id: string; workspaceId: string }, by: string) => emitLive({ k: "webhook.changed", w: endpoint.workspaceId, x: endpoint.id, by });
const actorOf = (userId: string) => ({ type: "USER" as const, userId });

export const webhookService = {
  async list(userId: string, workspaceId: string, requestId: string): Promise<WebhookEndpointView[]> {
    await requireCapability(workspaceId, userId, "MANAGE_INTEGRATIONS", requestId);
    const rows = await prisma.webhookEndpoint.findMany({ where: { workspaceId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: ENDPOINT });
    return rows.map(endpointView);
  },

  async get(userId: string, endpointId: string, requestId: string): Promise<WebhookEndpointView> {
    return endpointView(await requireEndpoint(userId, endpointId, requestId));
  },

  async create(userId: string, input: CreateWebhookInput, context: WebhookContext): Promise<WebhookSecretResult> {
    await requireCapability(input.workspaceId, userId, "MANAGE_INTEGRATIONS", context.requestId);
    await assertReceivable(input.url);
    const secret = mintWebhookSecret();
    await markHasEndpoints(input.workspaceId);
    const row = await prisma.$transaction(async (tx) => {
      // One at a time per workspace, so the limit holds.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`webhooks:${input.workspaceId}`}))`;
      if ((await tx.webhookEndpoint.count({ where: { workspaceId: input.workspaceId } })) >= ENDPOINTS_PER_WORKSPACE) {
        throw new AppError("CONFLICT", `A workspace can have ${ENDPOINTS_PER_WORKSPACE} endpoints. Delete one to add another.`);
      }
      const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
      const created = await tx.webhookEndpoint.create({
        data: {
          workspaceId: input.workspaceId, url: input.url, description: input.description || null, events: [...new Set(input.events)],
          secretSealed: seal(secret, "webhook-secret"), createdById: userId, createdByLabel: user ? activityActorLabel(user) : "Unknown member",
        },
        select: ENDPOINT,
      });
      await recordAudit(tx, {
        workspaceId: created.workspaceId, actor: actorOf(userId), action: "WEBHOOK_CREATED", target: target(created),
        details: { events: created.events.length ? created.events : "all" }, client: context.client,
      });
      return created;
    });
    changed(row, userId);
    return { endpoint: endpointView(row), secret };
  },

  async update(userId: string, input: UpdateWebhookInput, context: WebhookContext): Promise<WebhookEndpointView> {
    const before = await requireEndpoint(userId, input.endpointId, context.requestId);
    const moved = input.url !== undefined && input.url !== before.url;
    if (moved) await assertReceivable(input.url!);
    const events = input.events ? [...new Set(input.events)] : undefined;
    const description = input.description === undefined ? undefined : input.description || null;
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { id: before.id },
        data: {
          url: input.url, description, events,
          // A new address starts with a clean record.
          ...(moved ? { failingSince: null, consecutiveFailures: 0 } : {}),
        },
        select: ENDPOINT,
      });
      await recordAudit(tx, {
        workspaceId: updated.workspaceId, actor: actorOf(userId), action: "WEBHOOK_UPDATED", target: target(updated),
        details: {
          // Hosts only: an address can carry a key.
          ...(moved ? { address: { from: new URL(before.url).host, to: new URL(updated.url).host } } : {}),
          ...(description !== undefined && description !== before.description ? { description: { from: before.description, to: description } } : {}),
          ...(events ? { events: { from: before.events.length ? before.events : "all", to: events.length ? events : "all" } } : {}),
        },
        client: context.client,
      });
      return updated;
    });
    changed(row, userId);
    return endpointView(row);
  },

  async setEnabled(userId: string, input: { endpointId: string; enabled: boolean }, context: WebhookContext): Promise<WebhookEndpointView> {
    const before = await requireEndpoint(userId, input.endpointId, context.requestId);
    if (before.enabled === input.enabled) return endpointView(before);
    if (input.enabled) await markHasEndpoints(before.workspaceId);
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { id: before.id },
        data: input.enabled
          ? { enabled: true, disabledAt: null, disabledReason: null, failingSince: null, consecutiveFailures: 0 }
          : { enabled: false, disabledAt: new Date(), disabledReason: "manual" },
        select: ENDPOINT,
      });
      if (!input.enabled) await closePending(tx, before.id);
      await recordAudit(tx, {
        workspaceId: updated.workspaceId, actor: actorOf(userId), action: "WEBHOOK_UPDATED", target: target(updated),
        details: { enabled: { from: before.enabled, to: input.enabled } }, client: context.client,
      });
      return updated;
    });
    changed(row, userId);
    return endpointView(row);
  },

  async rotateSecret(userId: string, endpointId: string, context: WebhookContext): Promise<WebhookSecretResult> {
    const before = await requireEndpoint(userId, endpointId, context.requestId);
    const secret = mintWebhookSecret();
    const row = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "WebhookEndpoint" WHERE "id" = ${before.id} FOR NO KEY UPDATE`;
      const { secretSealed } = await tx.webhookEndpoint.findUniqueOrThrow({ where: { id: before.id }, select: { secretSealed: true } });
      const updated = await tx.webhookEndpoint.update({
        where: { id: before.id },
        data: { secretSealed: seal(secret, "webhook-secret"), previousSecretSealed: secretSealed, previousSecretUntil: new Date(Date.now() + WEBHOOK_SECRET_OVERLAP_MS) },
        select: ENDPOINT,
      });
      await recordAudit(tx, { workspaceId: updated.workspaceId, actor: actorOf(userId), action: "WEBHOOK_SECRET_ROTATED", target: target(updated), client: context.client });
      return updated;
    });
    changed(row, userId);
    return { endpoint: endpointView(row), secret };
  },

  async remove(userId: string, endpointId: string, context: WebhookContext): Promise<{ success: true }> {
    const endpoint = await requireEndpoint(userId, endpointId, context.requestId);
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.webhookEndpoint.deleteMany({ where: { id: endpoint.id } });
      if (!count) throw new AppError("NOT_FOUND", "Endpoint not found.");
      await recordAudit(tx, { workspaceId: endpoint.workspaceId, actor: actorOf(userId), action: "WEBHOOK_DELETED", target: target(endpoint), client: context.client });
    });
    changed(endpoint, userId);
    return { success: true };
  },

  // A ping to this endpoint only, whatever its events (FR-47).
  async test(userId: string, endpointId: string, context: WebhookContext): Promise<WebhookDeliveryView> {
    const endpoint = await requireEndpoint(userId, endpointId, context.requestId);
    requireOn(endpoint);
    const [workspace, user, role] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: endpoint.workspaceId }, select: { name: true } }),
      prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } }),
      fullMemberRole(prismaTx, endpoint.workspaceId, userId),
    ]);
    const id = newEventId();
    const payload: WebhookPayload = {
      id, type: PING, createdAt: new Date().toISOString(),
      workspace: { id: endpoint.workspaceId, name: workspace.name },
      actor: { id: userId, name: activityActorLabel(user), role, via: "APP", guest: false },
      subject: { type: "webhook", id: endpoint.id, url: `${appOrigin()}/workspace/${endpoint.workspaceId}/settings/webhooks/${endpoint.id}` },
      data: {},
    };
    const [deliveryId] = await createEvent(prismaTx, { id, workspaceId: endpoint.workspaceId, type: PING, payload, endpointIds: [endpoint.id] });
    return deliveryView(await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: deliveryId }, select: DELIVERY }));
  },

  async deliveries(userId: string, input: { endpointId: string; cursor?: string | null }, requestId: string): Promise<{ deliveries: WebhookDeliveryView[]; nextCursor: string | null }> {
    const endpoint = await requireEndpoint(userId, input.endpointId, requestId);
    // Keyset on (createdAt, id); the cursor must be a delivery of this endpoint.
    const after = input.cursor ? await prisma.webhookDelivery.findFirst({ where: { id: input.cursor, endpointId: endpoint.id }, select: { id: true, createdAt: true } }) : null;
    if (input.cursor && !after) throw new AppError("BAD_REQUEST", "Invalid cursor.");
    const rows = await prisma.webhookDelivery.findMany({
      where: {
        endpointId: endpoint.id,
        createdAt: { gte: new Date(Date.now() - WEBHOOK_LOG_DAYS * 24 * 60 * 60 * 1000) },
        ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: WEBHOOK_DELIVERIES_PAGE + 1,
      select: DELIVERY,
    });
    const page = rows.slice(0, WEBHOOK_DELIVERIES_PAGE);
    return { deliveries: page.map(deliveryView), nextCursor: rows.length > page.length ? page.at(-1)!.id : null };
  },

  async delivery(userId: string, deliveryId: string, requestId: string): Promise<WebhookDeliveryView> {
    const row = await prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
      select: { ...DELIVERY, endpointId: true, lastResponse: true, event: { select: { id: true, type: true, payload: true } } },
    });
    if (!row) throw new AppError("NOT_FOUND", "Delivery not found.");
    await requireEndpoint(userId, row.endpointId, requestId, "Delivery not found.");
    const stored = row.lastResponse as { headers?: Record<string, string>; body?: string } | null;
    return {
      ...deliveryView(row),
      // Signatures are made per attempt and not kept.
      request: { headers: requestHeaders(row.event, "t=<time>,v1=<signature>"), body: webhookBody(row.event.payload) },
      response: stored ? { status: row.lastStatusCode, headers: stored.headers ?? {}, body: stored.body ?? "" } : null,
    };
  },

  // A new series of attempts for the same event; receivers see the same Commons-Delivery (FR-47).
  async redeliver(userId: string, deliveryId: string, context: WebhookContext): Promise<WebhookDeliveryView> {
    const row = await prisma.webhookDelivery.findUnique({ where: { id: deliveryId }, select: { endpointId: true, eventId: true } });
    if (!row) throw new AppError("NOT_FOUND", "Delivery not found.");
    const endpoint = await requireEndpoint(userId, row.endpointId, context.requestId, "Delivery not found.");
    requireOn(endpoint);
    const created = await prisma.webhookDelivery.create({ data: { endpointId: row.endpointId, eventId: row.eventId, nextAttemptAt: new Date() }, select: DELIVERY });
    changed(endpoint, userId);
    kickDeliveries([created.id]);
    return deliveryView(created);
  },
};

function requireOn(endpoint: { enabled: boolean }): void {
  if (!endpoint.enabled) throw new AppError("PRECONDITION_FAILED", "Turn the endpoint on first.");
}
