"use client";

import { ListPlus, LoaderCircle, SquareCheckBig } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { ERROR_COPY } from "@/lib/work/labels";

import { deliveryError, useDeliveryActions } from "./useDelivery";

// "Convert to task" on an H4 action item (work FRD, F7.1, FR-26), or "Convert
// all" for a page; a converted item shows its key chip instead, linking to the
// task. Converting from a private page warns first: the task is visible to
// the whole workspace. The key chip reaches every open copy of the page
// through the document store; the lists here refresh at once and elsewhere
// through page.content and page.tasks.
export type ConvertToTaskProps = {
  workspaceId: string;
  pageId: string;
  blockId?: string;
  // The task it was converted to (ActionItem.task).
  task?: { id: string; key: string } | null;
  all?: boolean;
  // The page is private (ActionItem.privatePage, or the page's access).
  privatePage?: boolean;
};

export function ConvertToTask({ workspaceId, pageId, blockId, task, all, privatePage = false }: ConvertToTaskProps) {
  const { convertActionItems: convert } = useDeliveryActions();
  const workspace = useWorkspaceDetail(workspaceId, privatePage);
  const [warning, setWarning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (task) {
    return <Link href={`/workspace/${workspaceId}/tasks/${encodeURIComponent(task.key)}`} className="mt-1.5 inline-flex min-h-6 items-center gap-1 rounded-md bg-surface-active px-1.5 font-mono text-[0.6875rem] font-medium text-text-secondary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
      <SquareCheckBig size={11} aria-hidden="true" /><span className="sr-only">Task </span>{task.key}
    </Link>;
  }
  if (!all && !blockId) return null;

  const run = () => {
    setWarning(false);
    setNotice(null);
    convert.mutate(all ? { workspaceId, pageId, all: true } : { workspaceId, pageId, blockIds: [blockId!], all: false }, {
      onSuccess: (result) => {
        const created = result.tasks.filter((item) => item.created).length;
        setNotice(all ? (created ? `${created} ${created === 1 ? "task" : "tasks"} created.` : "Every open item already has a task.") : `${result.tasks[0]?.key ?? "Task"} created.`);
      },
    });
  };
  const start = () => (privatePage ? setWarning(true) : run());
  const error = deliveryError(convert.error, "That didn't work. Please try again.");
  const busy = convert.isPending;

  return <div className={all ? "flex min-w-0 flex-col gap-1" : "mt-1.5 flex min-w-0 flex-col gap-1"}>
    <div>
      {all
        ? <Button size="sm" variant="secondary" disabled={busy} onClick={start} icon={busy ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <ListPlus size={14} aria-hidden="true" />}>{busy ? "Converting…" : "Convert all to tasks"}</Button>
        : <button type="button" disabled={busy} onClick={start} className="inline-flex min-h-6 items-center gap-1 rounded-md px-1 text-xs font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60">
          {busy ? <LoaderCircle size={12} className="animate-spin" aria-hidden="true" /> : <ListPlus size={12} aria-hidden="true" />}{busy ? "Converting…" : "Convert to task"}
        </button>}
    </div>
    {error ? <p role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
    <p role="status" className={notice ? "m-0 text-xs text-success" : "sr-only"}>{notice}</p>
    {warning ? <DialogLayer><Modal title={all ? "Convert all to tasks?" : "Convert to a task?"} description={ERROR_COPY.privateSource(workspace.data?.name ?? "this workspace")} onClose={() => setWarning(false)}>
      <p className="mt-3 text-sm leading-6 text-text-secondary">The page stays private. Anyone who can&apos;t read it sees only “From a private page” as the task&apos;s source.</p>
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={() => setWarning(false)}>Cancel</Button>
        <Button variant="primary" onClick={run}>{all ? "Convert all" : "Convert"}</Button>
      </div>
    </Modal></DialogLayer> : null}
  </div>;
}
