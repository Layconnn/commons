import { docAwarenessInputSchema, docPullInputSchema, docPushInputSchema, docSessionInputSchema } from "@repo/validators/page-doc";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pageDocService } from "../../services/page-doc.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// A page's document (knowledge TDD, Document sync protocol; FR-20, FR-21,
// FR-52 to FR-58). Budgets from NFR-9: doc push 240, doc pull 120, awareness
// relay (local driver) 120 per member per minute. session, push and pull
// are row 1's; awareness (cursors through the local driver) is row 9's.

export const pageDocRouter = createTRPCRouter({
  session: limited("pageDoc.session", 120).input(docSessionInputSchema).query(({ ctx, input }) => execute(() => pageDocService.session(ctx.user.id, input))),
  push: limited("pageDoc.push", 240).input(docPushInputSchema).mutation(({ ctx, input }) => execute(() => pageDocService.push(ctx.user.id, input))),
  pull: limited("pageDoc.pull", 120).input(docPullInputSchema).query(({ ctx, input }) => execute(() => pageDocService.pull(ctx.user.id, input))),
  awareness: limited("pageDoc.awareness", 120).input(docAwarenessInputSchema).mutation(({ ctx, input }) => execute(() => pageDocService.awareness(ctx.user.id, input))),
});
