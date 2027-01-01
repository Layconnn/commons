import { listReasonsInputSchema, type ReasonsPage } from "@repo/validators/premise";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { premisesNotBuiltYet } from "../../premises/writing";
import { createTRPCRouter, protectedProcedure } from "../trpc";

const listGuard = createRateLimitGuard({ routeKey: "reasons.list", limit: 80, windowSeconds: 60 });

// What a workspace's decisions rest on (Public Premises FR-48), second
// release. Registered by row A4; row A10 replaces the stub, for members only.
export const reasonsRouter = createTRPCRouter({
  list: protectedProcedure.use(async ({ ctx, next }) => {
    await listGuard(ctx.user.id, ctx.requestId);
    return next();
  }).input(listReasonsInputSchema).query(() => execute<ReasonsPage>(premisesNotBuiltYet)),
});
