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
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { deliveryService, memberActor } from "../../services/delivery.service";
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
// per minute; reads share the task read budget.
type Ok = { ok: true };

export const deliveryRouter = createTRPCRouter({
  forDecision: limited("delivery.forDecision", RATES.taskRead).input(deliveryForDecisionInputSchema)
    .query(({ ctx, input }) => execute<DeliveryView>(() => deliveryService.forDecision(ctx.user.id, input))),
  chips: limited("delivery.chips", RATES.taskRead).input(deliveryChipsInputSchema)
    .query(({ ctx, input }) => execute<DeliveryChip[]>(() => deliveryService.chips(ctx.user.id, input))),
  followUpCandidates: limited("delivery.followUpCandidates", RATES.taskRead).input(followUpCandidatesInputSchema)
    .query(({ ctx, input }) => execute<FollowUpCandidate[]>(() => deliveryService.followUpCandidates(ctx.user.id, input))),
  createFromFollowUps: limited("delivery.createFromFollowUps", RATES.followUpCreate).input(createFromFollowUpsInputSchema)
    .mutation(({ ctx, input }) => execute<CreateTaskResult[]>(async () => deliveryService.createFromFollowUps(await memberActor(ctx.user.id), input))),
  dismissSuggestion: limited("delivery.dismissSuggestion", RATES.taskUpdate).input(dismissSuggestionInputSchema)
    .mutation(({ ctx, input }) => execute<Ok>(() => deliveryService.dismissSuggestion(ctx.user.id, input))),
  convertActionItems: limited("delivery.convertActionItems", RATES.convertActionItems).input(convertActionItemsInputSchema)
    .mutation(({ ctx, input }) => execute<ConvertActionItemsResult>(() => deliveryService.convertActionItems(ctx.user.id, input))),
  moveToReplacement: limited("delivery.moveToReplacement", RATES.taskUpdate).input(moveToReplacementInputSchema)
    .mutation(({ ctx, input }) => execute<{ moved: number }>(() => deliveryService.moveToReplacement(ctx.user.id, input))),
});
