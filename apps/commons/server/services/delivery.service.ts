import type { CreateFromFollowUpsInput, CreateTaskResult } from "@repo/validators/task";

import { AppError } from "../errors/app-error";
import type { WorkActor } from "../work/actor";

// Decision delivery (work FRD, FR-17 to FR-28; TDD, Tasks and delivery). Row
// 4 builds the service behind delivery.* here.

export const deliveryService = {
  // Tasks from a decision's follow-up lines (FR-19), idempotent per line
  // (idempotencyKey "fu:<decisionId>:<sha1(normalized line)>"). Members call it
  // through delivery.createFromFollowUps; a rule's "create tasks from its
  // follow-ups" action calls it with every candidate, unassigned (FR-65).
  //
  // Cross-row stub (row 1): row 4 replaces the body. Until then it fails with a reason.
  async createFromFollowUps(actor: WorkActor, input: CreateFromFollowUpsInput): Promise<CreateTaskResult[]> {
    void actor;
    void input;
    throw new AppError("SERVICE_UNAVAILABLE", "Tasks from follow-ups aren't available yet.");
  },
};
