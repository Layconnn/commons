import {
  adrDecisionByNumberInputSchema,
  adrPreviewInputSchema,
  adrPublishInputSchema,
  adrPublishStatusInputSchema,
  adrPublishTargetsInputSchema,
} from "@repo/validators/adr";

import { RATES } from "../../../lib/work/limits";
import { env } from "../../env";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { adrService } from "../../services/adr.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// The site's own address, for the record links inside an ADR.
function siteOrigin(headers: Headers): string {
  if (env.NEXT_PUBLIC_APP_URL) return env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:3000";
  const proto = headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

// ADR export (work TDD, APIs; FRD FR-71 to FR-75). Budgets from NFR-9: ADR
// download 30, ADR publish 2 per member per minute. The single file and the
// zip are routes (app/api/decisions/[decisionId]/adr and
// app/api/workspaces/[workspaceId]/adr). Members read and download;
// managers publish (adr.service.ts).
export const adrRouter = createTRPCRouter({
  preview: limited("adr.preview", RATES.adrDownload).input(adrPreviewInputSchema).query(({ ctx, input }) => execute(() => adrService.file(ctx.user.id, { ...input, origin: siteOrigin(ctx.headers) }))),
  publishTargets: limited("adr.publishTargets", RATES.taskRead).input(adrPublishTargetsInputSchema).query(({ ctx, input }) => execute(() => adrService.publishTargets(ctx.user.id, input))),
  publish: limited("adr.publish", RATES.adrPublish).input(adrPublishInputSchema).mutation(({ ctx, input }) => execute(() => adrService.publish(ctx.user.id, { ...input, origin: siteOrigin(ctx.headers) }))),
  publishStatus: limited("adr.publishStatus", RATES.taskRead).input(adrPublishStatusInputSchema).query(({ ctx, input }) => execute(() => adrService.publishStatus(ctx.user.id, input))),
  byNumber: limited("adr.byNumber", RATES.taskRead).input(adrDecisionByNumberInputSchema).query(({ ctx, input }) => execute(() => adrService.byNumber(ctx.user.id, input))),
});
