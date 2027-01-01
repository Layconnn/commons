import {
  createWebhookInputSchema,
  listWebhooksInputSchema,
  setWebhookEnabledInputSchema,
  updateWebhookInputSchema,
  webhookDeliveriesInputSchema,
  webhookDeliveryInputSchema,
  webhookEndpointInputSchema,
  type WebhookCatalogEntry,
  type WebhookDeliveryView,
  type WebhookEndpointView,
  type WebhookSecretResult,
} from "@repo/validators/enterprise";

import { WEBHOOK_CATALOG } from "../../../lib/enterprise/webhook-events";
import { RATES } from "../../../lib/enterprise/limits";
import { AppError, execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Webhooks (H7 TDD, APIs; FRD FR-41 to FR-48). Every procedure takes
// MANAGE_INTEGRATIONS; catalog is plain data.
// Registered by row 1 with final inputs, budgets and output types; row 7
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const webhookRouter = createTRPCRouter({
  list: limited("webhook.list", RATES.read).input(listWebhooksInputSchema).query(() => execute<WebhookEndpointView[]>(notBuiltYet)),
  get: limited("webhook.list", RATES.read).input(webhookEndpointInputSchema).query(() => execute<WebhookEndpointView>(notBuiltYet)),
  create: limited("webhook.change", RATES.endpointChange).input(createWebhookInputSchema).mutation(() => execute<WebhookSecretResult>(notBuiltYet)),
  update: limited("webhook.change", RATES.endpointChange).input(updateWebhookInputSchema).mutation(() => execute<WebhookEndpointView>(notBuiltYet)),
  setEnabled: limited("webhook.change", RATES.endpointChange).input(setWebhookEnabledInputSchema).mutation(() => execute<WebhookEndpointView>(notBuiltYet)),
  rotateSecret: limited("webhook.change", RATES.endpointChange).input(webhookEndpointInputSchema).mutation(() => execute<WebhookSecretResult>(notBuiltYet)),
  remove: limited("webhook.change", RATES.endpointChange).input(webhookEndpointInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  test: limited("webhook.send", RATES.testAndRedeliver).input(webhookEndpointInputSchema).mutation(() => execute<WebhookDeliveryView>(notBuiltYet)),
  deliveries: limited("webhook.list", RATES.read).input(webhookDeliveriesInputSchema).query(() => execute<{ deliveries: WebhookDeliveryView[]; nextCursor: string | null }>(notBuiltYet)),
  delivery: limited("webhook.list", RATES.read).input(webhookDeliveryInputSchema).query(() => execute<WebhookDeliveryView>(notBuiltYet)),
  redeliver: limited("webhook.send", RATES.testAndRedeliver).input(webhookDeliveryInputSchema).mutation(() => execute<WebhookDeliveryView>(notBuiltYet)),
  // Complete in row 1.
  catalog: limited("webhook.list", RATES.read).query((): WebhookCatalogEntry[] => WEBHOOK_CATALOG),
});
