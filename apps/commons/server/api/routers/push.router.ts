import {
  type PushConfig,
  type PushDevice,
  type PushSettings,
  pushDeviceRefInputSchema,
  setPushSettingsInputSchema,
  subscribePushInputSchema,
  testPushInputSchema,
  unsubscribePushInputSchema,
} from "@repo/validators/push";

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

// Web push and devices (real time TDD, APIs; FRD FR-56 to FR-63). Push
// subscribe: 10 per member per minute (NFR-9).
// Registered by row 1 with final inputs, budgets and output types; row 9
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pushRouter = createTRPCRouter({
  config: limited("push.config", 120).query(() => execute<PushConfig>(notBuiltYet)),
  subscribe: limited("push.subscribe", 10).input(subscribePushInputSchema).mutation(() => execute<PushDevice>(notBuiltYet)),
  unsubscribe: limited("push.unsubscribe", 10).input(unsubscribePushInputSchema).mutation(() => execute(notBuiltYet)),
  devices: limited("push.devices", 120).query(() => execute<PushDevice[]>(notBuiltYet)),
  remove: limited("push.remove", 30).input(pushDeviceRefInputSchema).mutation(() => execute(notBuiltYet)),
  test: limited("push.test", 10).input(testPushInputSchema).mutation(() => execute(notBuiltYet)),
  settings: limited("push.settings", 120).query(() => execute<PushSettings>(notBuiltYet)),
  setSettings: limited("push.setSettings", 30).input(setPushSettingsInputSchema).mutation(() => execute<PushSettings>(notBuiltYet)),
});
