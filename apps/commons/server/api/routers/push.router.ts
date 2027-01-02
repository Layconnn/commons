import {
  pushDeviceRefInputSchema,
  setPushSettingsInputSchema,
  subscribePushInputSchema,
  testPushInputSchema,
  unsubscribePushInputSchema,
} from "@repo/validators/push";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pushService } from "../../services/push.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Web push and devices (real time TDD, APIs; FRD FR-56 to FR-63). Push
// subscribe: 10 per member per minute (NFR-9). Devices and push settings are
// the caller's own: every procedure acts on ctx.user only (FRD, Permissions).
export const pushRouter = createTRPCRouter({
  // The public VAPID key only; the private key never leaves the server (NFR-11).
  config: limited("push.config", 120).query(() => execute(async () => pushService.config())),
  subscribe: limited("push.subscribe", 10).input(subscribePushInputSchema).mutation(({ ctx, input }) =>
    execute(() => pushService.subscribe(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  unsubscribe: limited("push.unsubscribe", 10).input(unsubscribePushInputSchema).mutation(({ ctx, input }) =>
    execute(() => pushService.unsubscribe(ctx.user.id, input)),
  ),
  devices: limited("push.devices", 120).query(({ ctx }) => execute(() => pushService.devices(ctx.user.id))),
  remove: limited("push.remove", 30).input(pushDeviceRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => pushService.remove(ctx.user.id, input)),
  ),
  test: limited("push.test", 10).input(testPushInputSchema).mutation(({ ctx, input }) =>
    execute(() => pushService.test(ctx.user.id, input)),
  ),
  settings: limited("push.settings", 120).query(({ ctx }) => execute(() => pushService.settings(ctx.user.id))),
  setSettings: limited("push.setSettings", 30).input(setPushSettingsInputSchema).mutation(({ ctx, input }) =>
    execute(() => pushService.setSettings(ctx.user.id, input)),
  ),
  // The app badge's count (FR-62), refreshed by the shell on reads and new notifications.
  badge: limited("push.badge", 240).query(({ ctx }) => execute(() => pushService.badge(ctx.user.id))),
});
