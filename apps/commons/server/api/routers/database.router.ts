import {
  addDatabaseRowInputSchema,
  createDatabaseInputSchema,
  createDatabaseViewInputSchema,
  databaseRefInputSchema,
  databaseRowInputSchema,
  databaseRowsInputSchema,
  databaseViewRefInputSchema,
  moveDatabaseRowInputSchema,
  reorderDatabaseViewsInputSchema,
  setDatabaseCellInputSchema,
  updateDatabaseSchemaInputSchema,
  updateDatabaseViewInputSchema,
} from "@repo/validators/database";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { databaseService } from "../../services/database.service";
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
// changes 60 per member per minute. Live: every change emits database.changed
// (g = the database id), which refetches database.get, database.rows and
// database.row in other tabs (lib/live/rules.ts).
export const databaseRouter = createTRPCRouter({
  create: limited("page.create", 30).input(createDatabaseInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.create(ctx.user.id, input))),
  get: limited("database.get", 240).input(databaseRefInputSchema).query(({ ctx, input }) => execute(() => databaseService.get(ctx.user.id, input))),
  updateSchema: limited("database.schema", 60).input(updateDatabaseSchemaInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.updateSchema(ctx.user.id, input))),
  rows: limited("database.rows", 240).input(databaseRowsInputSchema).query(({ ctx, input }) => execute(() => databaseService.rows(ctx.user.id, input))),
  row: limited("database.rows", 240).input(databaseRowInputSchema).query(({ ctx, input }) => execute(() => databaseService.row(ctx.user.id, input))),
  addRow: limited("database.addRow", 120).input(addDatabaseRowInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.addRow(ctx.user.id, input))),
  setCell: limited("database.setCell", 300).input(setDatabaseCellInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.setCell(ctx.user.id, input))),
  moveRow: limited("database.setCell", 300).input(moveDatabaseRowInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.moveRow(ctx.user.id, input))),
  createView: limited("database.views", 60).input(createDatabaseViewInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.createView(ctx.user.id, input))),
  updateView: limited("database.views", 60).input(updateDatabaseViewInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.updateView(ctx.user.id, input))),
  deleteView: limited("database.views", 60).input(databaseViewRefInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.deleteView(ctx.user.id, input))),
  reorderViews: limited("database.views", 60).input(reorderDatabaseViewsInputSchema).mutation(({ ctx, input }) => execute(() => databaseService.reorderViews(ctx.user.id, input))),
});
