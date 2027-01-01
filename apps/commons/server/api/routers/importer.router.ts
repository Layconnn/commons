import {
  addImportBatchInputSchema,
  finishImportInputSchema,
  importJobInputSchema,
  importSourceInputSchema,
  listImportsInputSchema,
  startImportInputSchema,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { importService, type ImportContext } from "../../imports/import.service";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { clientOf } from "../../services/session.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

const contextOf = (ctx: { requestId: string; headers: Headers; ip: string | null }): ImportContext =>
  ({ requestId: ctx.requestId, client: { device: clientOf(ctx.headers).device, ip: ctx.ip } });

// Imports (H7 TDD, APIs; FRD FR-49 to FR-55). Every procedure takes
// IMPORT_DATA, except source, which takes reading the page or task.
export const importerRouter = createTRPCRouter({
  list: limited("importer.list", RATES.read).input(listImportsInputSchema)
    .query(({ ctx, input }) => execute(() => importService.list(ctx.user.id, input.workspaceId, ctx.requestId))),
  start: limited("importer.change", RATES.importChange).input(startImportInputSchema)
    .mutation(({ ctx, input }) => execute(() => importService.start(ctx.user.id, input, contextOf(ctx)))),
  addBatch: limited("importer.batch", RATES.importBatch).input(addImportBatchInputSchema)
    .mutation(({ ctx, input }) => execute(() => importService.addBatch(ctx.user.id, input, contextOf(ctx)))),
  finish: limited("importer.change", RATES.importChange).input(finishImportInputSchema)
    .mutation(({ ctx, input }) => execute(() => importService.finish(ctx.user.id, input, contextOf(ctx)))),
  cancel: limited("importer.change", RATES.importChange).input(importJobInputSchema)
    .mutation(({ ctx, input }) => execute(() => importService.cancel(ctx.user.id, input.jobId, contextOf(ctx)))),
  undo: limited("importer.change", RATES.importChange).input(importJobInputSchema)
    .mutation(({ ctx, input }) => execute(() => importService.undo(ctx.user.id, input.jobId, contextOf(ctx)))),
  get: limited("importer.list", RATES.read).input(importJobInputSchema)
    .query(({ ctx, input }) => execute(() => importService.get(ctx.user.id, input.jobId, ctx.requestId))),
  source: limited("importer.source", RATES.read).input(importSourceInputSchema)
    .query(({ ctx, input }) => execute(() => importService.source(ctx.user.id, input))),
});
