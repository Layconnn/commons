import {
  type DatabaseInfo,
  type DatabaseRow,
  type DatabaseRowsResult,
  type DatabaseViewDef,
  addDatabaseRowInputSchema,
  createDatabaseInputSchema,
  createDatabaseViewInputSchema,
  databaseRefInputSchema,
  databaseRowsInputSchema,
  databaseViewRefInputSchema,
  moveDatabaseRowInputSchema,
  reorderDatabaseViewsInputSchema,
  setDatabaseCellInputSchema,
  updateDatabaseSchemaInputSchema,
  updateDatabaseViewInputSchema,
} from "@repo/validators/database";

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

// Databases (knowledge TDD, APIs; FRD FR-44 to FR-51). Budgets from NFR-9:
// page create 30, database schema 60, cell edits 300, row create 120, view
// changes 60 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 8
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const databaseRouter = createTRPCRouter({
  create: limited("page.create", 30).input(createDatabaseInputSchema).mutation(() => execute<{ id: string }>(notBuiltYet)),
  get: limited("database.get", 240).input(databaseRefInputSchema).query(() => execute<DatabaseInfo>(notBuiltYet)),
  updateSchema: limited("database.schema", 60).input(updateDatabaseSchemaInputSchema).mutation(() => execute<DatabaseInfo>(notBuiltYet)),
  rows: limited("database.rows", 240).input(databaseRowsInputSchema).query(() => execute<DatabaseRowsResult>(notBuiltYet)),
  addRow: limited("database.addRow", 120).input(addDatabaseRowInputSchema).mutation(() => execute<DatabaseRow>(notBuiltYet)),
  setCell: limited("database.setCell", 300).input(setDatabaseCellInputSchema).mutation(() => execute<DatabaseRow>(notBuiltYet)),
  moveRow: limited("database.setCell", 300).input(moveDatabaseRowInputSchema).mutation(() => execute<{ ok: true }>(notBuiltYet)),
  createView: limited("database.views", 60).input(createDatabaseViewInputSchema).mutation(() => execute<DatabaseViewDef>(notBuiltYet)),
  updateView: limited("database.views", 60).input(updateDatabaseViewInputSchema).mutation(() => execute<DatabaseViewDef>(notBuiltYet)),
  deleteView: limited("database.views", 60).input(databaseViewRefInputSchema).mutation(() => execute<{ ok: true }>(notBuiltYet)),
  reorderViews: limited("database.views", 60).input(reorderDatabaseViewsInputSchema).mutation(() => execute<{ ok: true }>(notBuiltYet)),
});
