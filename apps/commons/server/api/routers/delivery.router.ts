import {
  type ConvertActionItemsResult,
  type CreateTaskResult,
  type DeliveryChip,
  type DeliveryView,
  type FollowUpCandidate,
  convertActionItemsInputSchema,
  createFromFollowUpsInputSchema,
  deliveryChipsInputSchema,
  deliveryForDecisionInputSchema,
  dismissSuggestionInputSchema,
  followUpCandidatesInputSchema,
  moveToReplacementInputSchema,
} from "@repo/validators/task";

import { RATES } from "../../../lib/work/limits";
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

// Decision delivery (work TDD, APIs; FRD FR-17 to FR-28). Budgets from NFR-9:
// follow-up create 20, convert action items 20, task update 240 per member
// per minute.
// Registered by row 1 with final inputs, budgets and output types; row 4
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

type Ok = { ok: true };

export const deliveryRouter = createTRPCRouter({
  forDecision: limited("delivery.forDecision", RATES.taskRead).input(deliveryForDecisionInputSchema).query(() => execute<DeliveryView>(notBuiltYet)),
  chips: limited("delivery.chips", RATES.taskRead).input(deliveryChipsInputSchema).query(() => execute<DeliveryChip[]>(notBuiltYet)),
  followUpCandidates: limited("delivery.followUpCandidates", RATES.taskRead).input(followUpCandidatesInputSchema).query(() => execute<FollowUpCandidate[]>(notBuiltYet)),
  createFromFollowUps: limited("delivery.createFromFollowUps", RATES.followUpCreate).input(createFromFollowUpsInputSchema).mutation(() => execute<CreateTaskResult[]>(notBuiltYet)),
  dismissSuggestion: limited("delivery.dismissSuggestion", RATES.taskUpdate).input(dismissSuggestionInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  convertActionItems: limited("delivery.convertActionItems", RATES.convertActionItems).input(convertActionItemsInputSchema).mutation(() => execute<ConvertActionItemsResult>(notBuiltYet)),
  moveToReplacement: limited("delivery.moveToReplacement", RATES.taskUpdate).input(moveToReplacementInputSchema).mutation(() => execute<{ moved: number }>(notBuiltYet)),
});
