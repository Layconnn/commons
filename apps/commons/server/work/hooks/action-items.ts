import type { TaskStatusValue } from "@repo/validators/task";
import type { Prisma } from "../../../app/generated/prisma/client";

import { isOpen } from "../../../lib/work/statuses";
import { prisma } from "../../db/prisma";
import { withLiveChanges } from "../../live/publish";
import { captureError } from "../../observability/sentry";
import { SYSTEM_ACTOR } from "../actor";
import { applyTaskChanges, TASK_WRITE_SELECT } from "../task-write";

type Tx = Prisma.TransactionClient;

// Action items and tasks stay in step (work FRD, FR-27; TDD, Tasks and
// delivery). Both directions are no-ops when the other side already matches,
// so neither loops: a tick sets the task Done, whose mirror finds the to-do
// already ticked; a task set Done ticks the to-do, whose derive finds the
// task already closed.

// After commit: the page edit runs on its own (the document store writes in
// its own transaction, and the task change must be committed first). In a
// request it runs after the response (Next's after()); tests swap the
// scheduler to run it when they choose.
type MirrorScheduler = (run: () => Promise<unknown>) => void;

let scheduler: MirrorScheduler | null = null;

export function setMirrorSchedulerForTests(next: MirrorScheduler | null) {
  scheduler = next;
}

function scheduleMirror(pageTaskId: string) {
  const run = () => withLiveChanges(() => syncActionItem(pageTaskId)).catch((error) => captureError(error, { area: "work-action-item-mirror", pageTaskId }));
  if (scheduler) {
    scheduler(run);
    return;
  }
  void import("next/server")
    .then(({ after }) => after(run))
    // Outside a request (scripts, node tests): shortly after, once committed.
    .catch(() => { setTimeout(() => void run(), 1_000); });
}

// Ticks or unticks a converted to-do so it matches its task as both are now:
// closed (Done or Canceled) is ticked, open is unticked. Nothing happens when
// the to-do already matches, or when someone ticked it in the page and derive
// has not caught up yet (the page's newer tick wins and reaches the task
// through derive). The edit goes through the document store, so every open
// copy of the page shows it (NFR-13), then derive updates the projection.
export async function syncActionItem(pageTaskId: string): Promise<boolean> {
  const row = await prisma.pageTask.findUnique({
    where: { id: pageTaskId },
    select: { pageId: true, blockId: true, checked: true, task: { select: { status: true } } },
  });
  if (!row?.task) return false;
  const wanted = !isOpen(row.task.status);
  if (row.checked === wanted) return false;
  // Loaded here: the page modules call back into this one from derive.
  const [{ editPageDoc }, { findBlock, setBlockAttrs }, { derivePage }] = await Promise.all([
    import("../../pages/doc-store"),
    import("../../pages/doc-edit"),
    import("../../pages/derive"),
  ]);
  const edited = await editPageDoc(row.pageId, null, (fragment) => {
    const found = findBlock(fragment, row.blockId);
    if (!found || found.element.nodeName !== "taskItem") return;
    const current = (found.element.getAttribute("checked") as unknown) === true;
    // The page moved on since the last derive: leave it to derive.
    if (current !== row.checked || current === wanted) return;
    setBlockAttrs(fragment, row.blockId, { checked: wanted });
  });
  if (!edited) return false;
  await derivePage(row.pageId, { force: true });
  return true;
}

// Task to page: a converted action item's task crossed into or out of Done or
// Canceled, so the to-do is ticked or unticked through H4's document store
// (editPageDoc with setBlockAttrs), unless PageTask.checked already matches.
// Called by applyTaskChanges in its transaction; the page edit runs after
// commit.
export async function mirrorTaskToActionItem(
  tx: Tx,
  task: { id: string; workspaceId: string; status: TaskStatusValue },
  change: { from: TaskStatusValue; to: TaskStatusValue },
): Promise<void> {
  if (isOpen(change.from) === isOpen(change.to)) return;
  const row = await tx.pageTask.findUnique({ where: { taskId: task.id }, select: { id: true, checked: true } });
  if (!row || row.checked === !isOpen(change.to)) return;
  scheduleMirror(row.id);
}

// Page to task: H4's derive upserted PageTask rows whose ticks changed; for
// those with a task, set it Done (ticked) or Todo (unticked) through
// applyTaskChanges as Commons, unless it is already closed (or open). A
// Canceled task unticked in the page reopens as Todo too, so the two never
// disagree.
// Called by server/pages/derive.ts in the derive transaction.
export async function afterActionItemsDerived(
  tx: Tx,
  changed: { pageTaskId: string; pageId: string; blockId: string; checked: boolean }[],
): Promise<void> {
  if (!changed.length) return;
  const rows = await tx.pageTask.findMany({ where: { id: { in: changed.map((item) => item.pageTaskId) }, taskId: { not: null } }, select: { id: true, taskId: true } });
  if (!rows.length) return;
  const taskByRow = new Map(rows.map((row) => [row.id, row.taskId!]));
  const tasks = await tx.task.findMany({ where: { id: { in: [...taskByRow.values()] } }, select: TASK_WRITE_SELECT });
  const byId = new Map(tasks.map((task) => [task.id, task]));
  for (const item of changed) {
    const taskId = taskByRow.get(item.pageTaskId);
    const task = taskId ? byId.get(taskId) : undefined;
    if (!task) continue;
    if (item.checked && isOpen(task.status)) await applyTaskChanges(tx, task, { status: "DONE" }, SYSTEM_ACTOR);
    else if (!item.checked && !isOpen(task.status)) await applyTaskChanges(tx, task, { status: "TODO" }, SYSTEM_ACTOR);
  }
}
