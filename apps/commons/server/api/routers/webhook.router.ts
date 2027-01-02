import {
  createWebhookInputSchema,
  listWebhooksInputSchema,
  setWebhookEnabledInputSchema,
  updateWebhookInputSchema,
  webhookDeliveriesInputSchema,
  webhookDeliveryInputSchema,
  webhookEndpointInputSchema,
  type WebhookCatalogEntry,
} from "@repo/validators/enterprise";

import { WEBHOOK_CATALOG } from "../../../lib/enterprise/webhook-events";
import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { clientOf } from "../../services/session.service";
import { webhookService, type WebhookContext } from "../../webhooks/webhook.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

const contextOf = (ctx: { requestId: string; headers: Headers; ip: string | null }): WebhookContext =>
  ({ requestId: ctx.requestId, client: { device: clientOf(ctx.headers).device, ip: ctx.ip } });

// Webhooks (H7 TDD, APIs; FRD FR-41 to FR-48). Every procedure takes
// MANAGE_INTEGRATIONS; catalog is plain data.
export const webhookRouter = createTRPCRouter({
  list: limited("webhook.list", RATES.read).input(listWebhooksInputSchema)
    .query(({ ctx, input }) => execute(() => webhookService.list(ctx.user.id, input.workspaceId, ctx.requestId))),
  get: limited("webhook.list", RATES.read).input(webhookEndpointInputSchema)
    .query(({ ctx, input }) => execute(() => webhookService.get(ctx.user.id, input.endpointId, ctx.requestId))),
  create: limited("webhook.change", RATES.endpointChange).input(createWebhookInputSchema)
    .mutation(({ ctx, input }) => execute(() => webhookService.create(ctx.user.id, input, contextOf(ctx)))),
  update: limited("webhook.change", RATES.endpointChange).input(updateWebhookInputSchema)
    .mutation(({ ctx, input }) => execute(() => webhookService.update(ctx.user.id, input, contextOf(ctx)))),
  setEnabled: limited("webhook.change", RATES.endpointChange).input(setWebhookEnabledInputSchema)
    .mutation(({ ctx, input }) => execute(() => webhookService.setEnabled(ctx.user.id, input, contextOf(ctx)))),
  rotateSecret: limited("webhook.change", RATES.endpointChange).input(webhookEndpointInputSchema)
    .mutation(({ ctx, input }) => execute(() => webhookService.rotateSecret(ctx.user.id, input.endpointId, contextOf(ctx)))),
  remove: limited("webhook.change", RATES.endpointChange).input(webhookEndpointInputSchema)
    .mutation(({ ctx, input }) => execute(() => webhookService.remove(ctx.user.id, input.endpointId, contextOf(ctx)))),
  test: limited("webhook.send", RATES.testAndRedeliver).input(webhookEndpointInputSchema)
    .mutation(({ ctx, input }) => execute(() => webhookService.test(ctx.user.id, input.endpointId, contextOf(ctx)))),
  deliveries: limited("webhook.list", RATES.read).input(webhookDeliveriesInputSchema)
    .query(({ ctx, input }) => execute(() => webhookService.deliveries(ctx.user.id, input, ctx.requestId))),
  delivery: limited("webhook.list", RATES.read).input(webhookDeliveryInputSchema)
    .query(({ ctx, input }) => execute(() => webhookService.delivery(ctx.user.id, input.deliveryId, ctx.requestId))),
  redeliver: limited("webhook.send", RATES.testAndRedeliver).input(webhookDeliveryInputSchema)
    .mutation(({ ctx, input }) => execute(() => webhookService.redeliver(ctx.user.id, input.deliveryId, contextOf(ctx)))),
  catalog: limited("webhook.list", RATES.read).query((): WebhookCatalogEntry[] => WEBHOOK_CATALOG),
});
