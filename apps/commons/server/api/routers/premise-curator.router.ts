import {
  changePremiseInputSchema,
  confirmFindingInputSchema,
  correctChangeInputSchema,
  premiseByNumberInputSchema,
  premiseFindingInputSchema,
  publishPremiseInputSchema,
  rejectFindingInputSchema,
  sendBackPremiseInputSchema,
  setPremiseMatchingInputSchema,
  type CuratedPremise,
  type PremiseChangeResult,
  type PremiseDraft,
  type PremiseFindingView,
  type PremiseImpact,
  type PremiseImportResult,
  type PremiseQueue,
} from "@repo/validators/premise";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { requireCurator } from "../../premises/curator";
import { premiseCuratorService as service } from "../../premises/curator.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

// Every procedure here starts from this one (FR-17). It runs before the
// input is read, so nobody else learns that a procedure exists.
const curatorProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  await execute(() => requireCurator(ctx.user.id));
  return next();
});

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return curatorProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}
const read = limited("premiseCurator.read", 120);
const change = limited("premiseCurator.change", 30);

// The curator's screen (Public Premises TDD, "Settling a finding"). Findings
// stay an empty list until the daily checks exist (A5).
export const premiseCuratorRouter = createTRPCRouter({
  queue: read.query(() => execute<PremiseQueue>(() => service.queue())),
  finding: read.input(premiseFindingInputSchema).query(({ input }) => execute<PremiseFindingView>(() => service.finding(input.findingId))),
  drafts: read.query(() => execute<PremiseDraft[]>(() => service.drafts())),
  published: read.query(() => execute<CuratedPremise[]>(() => service.published())),
  impact: read.input(premiseByNumberInputSchema).query(({ input }) => execute<PremiseImpact>(() => service.impact(input.number))),
  importDrafts: change.mutation(({ ctx }) => execute<PremiseImportResult>(() => service.importDrafts(ctx.user.id))),
  // One at a time: no procedure publishes several (FR-27).
  publish: change.input(publishPremiseInputSchema).mutation(({ ctx, input }) => execute<{ number: number }>(() => service.publish(ctx.user.id, input))),
  sendBack: change.input(sendBackPremiseInputSchema).mutation(({ ctx, input }) => execute<{ number: number }>(() => service.sendBack(ctx.user.id, input))),
  confirm: change.input(confirmFindingInputSchema).mutation(({ ctx, input }) => execute<PremiseChangeResult>(() => service.confirm(ctx.user.id, input))),
  reject: change.input(rejectFindingInputSchema).mutation(({ ctx, input }) => execute<{ findingId: string }>(() => service.reject(ctx.user.id, input))),
  changeByHand: change.input(changePremiseInputSchema).mutation(({ ctx, input }) => execute<PremiseChangeResult>(() => service.changeByHand(ctx.user.id, input))),
  // Undo is this with UNDO_REASON.
  correct: change.input(correctChangeInputSchema).mutation(({ ctx, input }) => execute<{ number: number; answer: "HOLDS" | "NO_LONGER" }>(() => service.correct(ctx.user.id, input))),
  setMatching: change.input(setPremiseMatchingInputSchema).mutation(({ ctx, input }) => execute<{ number: number; on: boolean }>(() => service.setMatching(ctx.user.id, input))),
});
