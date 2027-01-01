import {
  addImportBatchInputSchema,
  finishImportInputSchema,
  importJobInputSchema,
  listImportsInputSchema,
  startImportInputSchema,
  type ImportBatchResult,
  type ImportJobView,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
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

// Imports (H7 TDD, APIs; FRD FR-49 to FR-55). Every procedure takes
// IMPORT_DATA.
// Registered by row 1 with final inputs, budgets and output types; row 8
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const importerRouter = createTRPCRouter({
  list: limited("importer.list", RATES.read).input(listImportsInputSchema).query(() => execute<ImportJobView[]>(notBuiltYet)),
  start: limited("importer.change", RATES.importChange).input(startImportInputSchema).mutation(() => execute<ImportJobView>(notBuiltYet)),
  addBatch: limited("importer.batch", RATES.importBatch).input(addImportBatchInputSchema).mutation(() => execute<ImportBatchResult>(notBuiltYet)),
  finish: limited("importer.change", RATES.importChange).input(finishImportInputSchema).mutation(() => execute<ImportJobView>(notBuiltYet)),
  cancel: limited("importer.change", RATES.importChange).input(importJobInputSchema).mutation(() => execute<ImportJobView>(notBuiltYet)),
  undo: limited("importer.change", RATES.importChange).input(importJobInputSchema).mutation(() => execute<ImportJobView>(notBuiltYet)),
  get: limited("importer.list", RATES.read).input(importJobInputSchema).query(() => execute<ImportJobView>(notBuiltYet)),
});
