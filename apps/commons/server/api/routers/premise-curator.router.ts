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
  type PremiseQueue,
} from "@repo/validators/premise";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { requireCurator } from "../../premises/curator";
import { premisesNotBuiltYet } from "../../premises/writing";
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

// The curator's screen (Public Premises TDD, "Settling a finding").
// Registered by row A4 with final inputs, budgets and output types; row A6
// replaces each premisesNotBuiltYet with its service call. Findings stay an
// empty list until A5.
export const premiseCuratorRouter = createTRPCRouter({
  queue: read.query(() => execute<PremiseQueue>(premisesNotBuiltYet)),
  finding: read.input(premiseFindingInputSchema).query(() => execute<PremiseFindingView>(premisesNotBuiltYet)),
  drafts: read.query(() => execute<PremiseDraft[]>(premisesNotBuiltYet)),
  published: read.query(() => execute<CuratedPremise[]>(premisesNotBuiltYet)),
  impact: read.input(premiseByNumberInputSchema).query(() => execute<PremiseImpact>(premisesNotBuiltYet)),
  importDrafts: change.mutation(() => execute<{ added: number; updated: number }>(premisesNotBuiltYet)),
  // One at a time: no procedure publishes several (FR-27).
  publish: change.input(publishPremiseInputSchema).mutation(() => execute<{ number: number }>(premisesNotBuiltYet)),
  sendBack: change.input(sendBackPremiseInputSchema).mutation(() => execute<{ number: number }>(premisesNotBuiltYet)),
  confirm: change.input(confirmFindingInputSchema).mutation(() => execute<PremiseChangeResult>(premisesNotBuiltYet)),
  reject: change.input(rejectFindingInputSchema).mutation(() => execute<{ findingId: string }>(premisesNotBuiltYet)),
  changeByHand: change.input(changePremiseInputSchema).mutation(() => execute<PremiseChangeResult>(premisesNotBuiltYet)),
  // Undo is this with UNDO_REASON.
  correct: change.input(correctChangeInputSchema).mutation(() => execute<{ number: number; answer: "HOLDS" | "NO_LONGER" }>(premisesNotBuiltYet)),
  setMatching: change.input(setPremiseMatchingInputSchema).mutation(() => execute<{ number: number; on: boolean }>(premisesNotBuiltYet)),
});
