import type { Prisma } from "../../app/generated/prisma/client";

import { AppError } from "../errors/app-error";

type Tx = Prisma.TransactionClient;

// Task comments (work FRD, FR-14 to FR-16; TDD, APIs). Row 3 builds the
// service behind taskComment.* here.

export type RuleCommentInput = {
  taskId: string;
  body: string;
  rule: { id: string; name: string };
};

export const taskCommentService = {
  // A rule's "add a comment" action (FR-65): authored by "Commons automation ·
  // <rule>", in the run's transaction, with history and a task.comments notice.
  //
  // Cross-row stub (row 1): row 3 replaces the body. Until then the action fails with a reason.
  async createAsRule(tx: Tx, input: RuleCommentInput): Promise<{ id: string }> {
    void tx;
    void input;
    throw new AppError("SERVICE_UNAVAILABLE", "Task comments aren't available yet.");
  },
};
