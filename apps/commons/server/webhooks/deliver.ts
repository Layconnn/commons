import type { Prisma } from "../../app/generated/prisma/client";

import {
  WEBHOOK_FAILING_DISABLE_MS,
  WEBHOOK_FAILURES_TO_DISABLE,
  WEBHOOK_RESPONSE_EXCERPT_CHARS,
  WEBHOOK_RESPONSE_MAX_BYTES,
  WEBHOOK_RETRY_SCHEDULE_MS,
  WEBHOOK_TIMEOUT_MS,
} from "../../lib/enterprise/limits";
import { prisma } from "../db/prisma";
import { runWithVia } from "../enterprise/actor-context";
import { recordAudit } from "../enterprise/audit";
import { NetError, safeRequest } from "../enterprise/net";
import { unseal } from "../enterprise/seal";
import { emitLive, withLiveChanges } from "../live/publish";
import { captureError } from "../observability/sentry";
import { notificationService } from "../services/notification.service";
import { integrationManagerIds } from "./managers";
import { webhookBody } from "./payload";
import { signatureHeader } from "./signature";

// One attempt at one delivery (H7 TDD, Webhooks; FRD FR-44 to FR-48).
//
// An attempt first claims its delivery: it counts itself and moves
// nextAttemptAt past the longest an attempt can take, in one conditional
// update. The after-response attempt and the sweep can therefore never send
// the same attempt twice, and a process that dies mid-request only delays
// the next one. Nothing holds a transaction open during the request.

export type AttemptOutcome = "delivered" | "retrying" | "failed" | "skipped";

const LEASE_MS = 60_000;
export const PING = "ping";

// A test event is tried once, so its answer is final at once.
const attemptsFor = (type: string) => (type === PING ? 1 : WEBHOOK_RETRY_SCHEDULE_MS.length);

export const endpointLabel = (endpoint: { url: string; description: string | null }): string => {
  // Never the whole URL: receivers often put a key in the path or query.
  let host = "an address";
  try { host = new URL(endpoint.url).host; } catch { /* checked at save */ }
  return endpoint.description ? `${endpoint.description} (${host})` : host;
};

export const requestHeaders = (event: { id: string; type: string }, signature: string): Record<string, string> => ({
  "Content-Type": "application/json",
  "User-Agent": "Commons-Webhooks/1",
  "Commons-Event": event.type,
  "Commons-Delivery": event.id,
  "Commons-Signature": signature,
});

type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;

const load = (deliveryId: string) => prisma.webhookDelivery.findUnique({
  where: { id: deliveryId },
  select: {
    id: true, endpointId: true, status: true, attempts: true, nextAttemptAt: true,
    event: { select: { id: true, type: true, payload: true, workspaceId: true } },
    endpoint: { select: { url: true, enabled: true, secretSealed: true, previousSecretSealed: true, previousSecretUntil: true } },
  },
});

type Result = {
  ok: boolean;
  statusCode: number | null;
  durationMs: number;
  error: string | null;
  response: { headers: Record<string, string>; body: string } | null;
};

// Receivers can answer anything; PostgreSQL's JSON takes no NUL characters
// and no lone surrogates (an excerpt can end inside an emoji).
const storable = (text: string, max: number) => text.replaceAll("\u0000", "").slice(0, max).toWellFormed();

function excerpt(headers: Record<string, string>, body: string): NonNullable<Result["response"]> {
  const kept = Object.entries(headers).filter(([name]) => name.toLowerCase() !== "set-cookie").slice(0, 40);
  return {
    headers: Object.fromEntries(kept.map(([name, value]) => [storable(name, 100), storable(value, WEBHOOK_RESPONSE_EXCERPT_CHARS)])),
    body: storable(body, WEBHOOK_RESPONSE_EXCERPT_CHARS),
  };
}

async function send(delivery: Loaded, now: Date): Promise<Result> {
  const { endpoint, event } = delivery;
  let secrets: string[];
  try {
    const previous = endpoint.previousSecretSealed && endpoint.previousSecretUntil && endpoint.previousSecretUntil > now ? endpoint.previousSecretSealed : null;
    secrets = [endpoint.secretSealed, ...(previous ? [previous] : [])].map((sealed) => unseal(sealed, "webhook-secret"));
  } catch (error) {
    // The sealing key changed: the secret has to be rotated.
    captureError(error, { area: "webhooks", endpointId: delivery.endpointId });
    return { ok: false, statusCode: null, durationMs: 0, error: "secret_unavailable", response: null };
  }
  const body = webhookBody(event.payload);
  const started = performance.now();
  try {
    const response = await safeRequest(
      endpoint.url,
      { method: "POST", headers: requestHeaders(event, signatureHeader(body, secrets, Math.floor(now.getTime() / 1000))), body },
      { timeoutMs: WEBHOOK_TIMEOUT_MS, maxBytes: WEBHOOK_RESPONSE_MAX_BYTES },
    );
    const ok = response.status >= 200 && response.status < 300;
    return {
      ok, statusCode: response.status, durationMs: response.durationMs,
      error: ok ? null : response.status >= 300 && response.status < 400 ? "redirect" : "http",
      response: excerpt(response.headers, response.body),
    };
  } catch (error) {
    return {
      ok: false, statusCode: null, durationMs: Math.round(performance.now() - started),
      error: error instanceof NetError ? (error.code === "invalid_url" ? "refused_address" : error.code) : "network",
      response: null,
    };
  }
}

// Deliveries still waiting when an endpoint goes off are closed, not held:
// turning it back on resumes new events only (FR-48).
export async function closePending(tx: Prisma.TransactionClient, endpointId: string): Promise<void> {
  await tx.webhookDelivery.updateMany({ where: { endpointId, status: "PENDING" }, data: { status: "FAILED", nextAttemptAt: null, lastError: "endpoint_off" } });
}

type Disabled = { at: Date; label: string; recipients: string[] };

// Records a failed attempt. The endpoint row is locked first, in every path
// that touches both, so two attempts at one endpoint cannot deadlock.
async function settleFailure(delivery: Loaded, attempts: number, result: Result, now: Date): Promise<{ outcome: AttemptOutcome; disabled: Disabled | null }> {
  const final = attempts >= attemptsFor(delivery.event.type);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "WebhookEndpoint" WHERE "id" = ${delivery.endpointId} FOR NO KEY UPDATE`;
    await tx.webhookDelivery.updateMany({
      // Not one closed meanwhile because the endpoint was turned off.
      where: { id: delivery.id, attempts, status: "PENDING" },
      data: {
        status: final ? "FAILED" : "PENDING",
        nextAttemptAt: final ? null : new Date(now.getTime() + WEBHOOK_RETRY_SCHEDULE_MS[attempts]!),
        lastStatusCode: result.statusCode, lastDurationMs: result.durationMs, lastError: result.error,
        lastResponse: result.response ?? undefined,
      },
    });
    const outcome: AttemptOutcome = final ? "failed" : "retrying";
    const endpoint = await tx.webhookEndpoint.findUnique({
      where: { id: delivery.endpointId },
      select: { workspaceId: true, url: true, description: true, enabled: true, failingSince: true, consecutiveFailures: true, createdById: true },
    });
    // A test event says nothing about how long an endpoint has been failing.
    if (!endpoint?.enabled || delivery.event.type === PING) return { outcome, disabled: null };

    const failingSince = endpoint.failingSince ?? now;
    const consecutiveFailures = endpoint.consecutiveFailures + (final ? 1 : 0);
    const disable = consecutiveFailures >= WEBHOOK_FAILURES_TO_DISABLE || now.getTime() - failingSince.getTime() >= WEBHOOK_FAILING_DISABLE_MS;
    await tx.webhookEndpoint.update({
      where: { id: delivery.endpointId },
      data: { failingSince, consecutiveFailures, ...(disable ? { enabled: false, disabledAt: now, disabledReason: "failing" } : {}) },
    });
    if (!disable) return { outcome, disabled: null };
    await closePending(tx, delivery.endpointId);
    const label = endpointLabel(endpoint);
    await recordAudit(tx, {
      workspaceId: endpoint.workspaceId, actor: "system", action: "WEBHOOK_DISABLED",
      target: { type: "WEBHOOK", id: delivery.endpointId, label },
      details: { reason: "failing", failingSince: failingSince.toISOString(), failures: consecutiveFailures },
    });
    const managers = await integrationManagerIds(tx, endpoint.workspaceId);
    return { outcome: "failed" as const, disabled: { at: now, label, recipients: [...new Set([...(endpoint.createdById ? [endpoint.createdById] : []), ...managers])] } };
  });
}

async function settleSuccess(delivery: Loaded, attempts: number, result: Result, now: Date): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.webhookEndpoint.updateMany({
      where: { id: delivery.endpointId, OR: [{ failingSince: { not: null } }, { consecutiveFailures: { gt: 0 } }] },
      data: { failingSince: null, consecutiveFailures: 0 },
    });
    await tx.webhookDelivery.updateMany({
      where: { id: delivery.id, attempts },
      data: {
        status: "DELIVERED", nextAttemptAt: null, deliveredAt: now, lastError: null,
        lastStatusCode: result.statusCode, lastDurationMs: result.durationMs, lastResponse: result.response ?? undefined,
      },
    });
  });
}

// now: a fixed clock for tests and the sweep's own.
export async function attemptDelivery(deliveryId: string, options: { now?: Date } = {}): Promise<AttemptOutcome> {
  // Its own collector: after() keeps the request's context, whose notices
  // were already published when the response went out.
  return runWithVia({ via: "SYSTEM" }, () => withLiveChanges(async () => {
    const now = options.now ?? new Date();
    const delivery = await load(deliveryId);
    if (!delivery || delivery.status !== "PENDING" || !delivery.nextAttemptAt || delivery.nextAttemptAt > now) return "skipped";
    const changed = () => emitLive({ k: "webhook.changed", w: delivery.event.workspaceId, x: delivery.endpointId });

    // Turned off in between, or the process died during the last attempt.
    const spent = delivery.attempts >= attemptsFor(delivery.event.type);
    if (!delivery.endpoint.enabled || spent) {
      const closed = await prisma.webhookDelivery.updateMany({
        where: { id: delivery.id, status: "PENDING", attempts: delivery.attempts },
        data: { status: "FAILED", nextAttemptAt: null, lastError: spent ? "interrupted" : "endpoint_off" },
      });
      if (closed.count) changed();
      return closed.count ? "failed" : "skipped";
    }

    const attempts = delivery.attempts + 1;
    const claimed = await prisma.webhookDelivery.updateMany({
      where: { id: delivery.id, status: "PENDING", attempts: delivery.attempts, nextAttemptAt: { lte: now } },
      data: { attempts, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
    });
    if (!claimed.count) return "skipped";

    const result = await send(delivery, now);
    changed();
    if (result.ok) {
      await settleSuccess(delivery, attempts, result, now);
      return "delivered";
    }
    const { outcome, disabled } = await settleFailure(delivery, attempts, result, now);
    if (disabled) {
      await notificationService.enqueueEnterpriseNotice({
        actorUserId: null, workspaceId: delivery.event.workspaceId, type: "WEBHOOK_DISABLED", recipientUserIds: disabled.recipients,
        message: `The webhook endpoint ${disabled.label} was turned off after repeated failures.`,
        dedupeKey: `${delivery.endpointId}:${disabled.at.toISOString()}`,
        metadata: { endpointId: delivery.endpointId },
      });
    }
    return outcome;
  }));
}
