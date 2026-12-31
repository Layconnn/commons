import type { TaskStatusValue } from "@repo/validators/task";
import type { Prisma } from "../../../app/generated/prisma/client";

type Tx = Prisma.TransactionClient;

// Action items and tasks stay in step (work FRD, FR-27; TDD, Tasks and
// delivery). Both directions are no-ops when the other side already matches,
// so neither loops.

// Task to page: a converted action item's task crossed into or out of Done or
// Canceled, so the to-do is ticked or unticked through H4's document store
// (editPageDoc with setBlockAttrs), unless PageTask.checked already matches.
// Called by applyTaskChanges in its transaction; the page edit itself may be
// deferred until after commit.
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it does nothing.
export async function mirrorTaskToActionItem(
  tx: Tx,
  task: { id: string; workspaceId: string; status: TaskStatusValue },
  change: { from: TaskStatusValue; to: TaskStatusValue },
): Promise<void> {
  void tx;
  void task;
  void change;
}

// Page to task: H4's derive upserted PageTask rows whose ticks changed; for
// those with a task, set it Done (ticked) or Todo (unticked) through
// applyTaskChanges as Commons, unless it is already closed (or open).
// Called by server/pages/derive.ts in the derive transaction.
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it does nothing.
export async function afterActionItemsDerived(
  tx: Tx,
  changed: { pageTaskId: string; pageId: string; blockId: string; checked: boolean }[],
): Promise<void> {
  void tx;
  void changed;
}
