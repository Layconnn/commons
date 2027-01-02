"use client";

import { ArrowUpRight, ListPlus, SquareCheckBig, Undo2 } from "lucide-react";
import { useState } from "react";

import type { ActionItem } from "@repo/validators/meeting";
import { ActionModal } from "@/components/common/ActionModal";
import type { useListNotice } from "@/components/common/useListNotice";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { deliveryError, useDeliveryActions } from "@/components/work/delivery/useDelivery";
import { pageTitleOrUntitled } from "@/lib/pages/labels";
import { dueLabel } from "@/lib/pages/meeting";
import { ERROR_COPY } from "@/lib/work/labels";

import { meetingError, useTaskDone } from "./useMeeting";

export type Item = Omit<ActionItem, "dueOn" | "checkedAt"> & { dueOn: Date | string | null; checkedAt: Date | string | null };

const wordsOf = (item: Item) => item.text || "Untitled action item";

// One group of My action items: a row an item, linked to its line in the page.
export function ActionItemsTable({ label, items, names, today, say, copyAction }: {
  label: string;
  items: Item[];
  names: Map<string, string>;
  today: Date;
} & Pick<ReturnType<typeof useListNotice>, "say" | "copyAction">) {
  const [dialog, setDialog] = useState<{ kind: "done" | "convert"; id: string } | null>(null);
  // Follows the list, so an item that changes groups closes its dialog.
  const current = dialog ? items.find((item) => item.id === dialog.id) : undefined;
  const close = () => setDialog(null);
  const done = (text: string) => { close(); say(text); };
  const href = (item: Item) => `/workspace/${item.workspaceId}/pages/${item.pageId}#b-${item.blockId}`;
  const taskHref = (item: Item) => `/workspace/${item.workspaceId}/tasks/${encodeURIComponent(item.task?.key ?? "")}`;

  return <>
    <DataTable
      label={label}
      rows={items}
      rowKey={(item) => item.id}
      rowName={wordsOf}
      columns={[
        { key: "item", header: "Action item", cell: (item) => <RowTitle><RowLink href={href(item)}>{item.checked ? <s>{wordsOf(item)}</s> : wordsOf(item)}</RowLink></RowTitle> },
        { key: "due", header: "Due", width: "w-32", from: "sm", cell: (item) => item.dueOn ? <time dateTime={new Date(item.dueOn).toISOString().slice(0, 10)}>{dueLabel(item.dueOn, today)}</time> : "No date" },
        { key: "page", header: "Page", width: "w-44", from: "lg", cell: (item) => pageTitleOrUntitled(item.pageTitle) },
        { key: "task", header: "Task", width: "w-24", from: "xl", cell: (item) => item.task ? <RowLink href={taskHref(item)}><span className="sr-only">Task </span>{item.task.key}</RowLink> : "None" },
        { key: "workspace", header: "Workspace", width: "w-36", from: "xl", cell: (item) => names.get(item.workspaceId) ?? "Not shown" },
        { key: "decision", header: "Follow-up for", from: "details", cell: (item) => item.decision?.question ?? "No decision" },
      ]}
      button={(item) => item.can.tick
        ? { key: "done", label: item.checked ? "Mark not done" : "Mark done", icon: item.checked ? Undo2 : SquareCheckBig, onSelect: () => setDialog({ kind: "done", id: item.id }) }
        : { key: "open", label: "Open in page", icon: ArrowUpRight, href: href(item) }}
      actions={(item) => [
        ...(item.can.tick ? [{ key: "open", label: "Open in page", icon: ArrowUpRight, href: href(item) }] : []),
        ...(item.task ? [{ key: "task", label: `Open task ${item.task.key}`, icon: ArrowUpRight, href: taskHref(item) }] : []),
        ...(item.task || item.checked ? [] : [{ key: "convert", label: "Convert to task", icon: ListPlus, onSelect: () => setDialog({ kind: "convert", id: item.id }) }]),
        copyAction(href(item)),
      ]}
    />
    {current && dialog?.kind === "done" ? <DoneDialog item={current} onClose={close} onDone={done} /> : null}
    {current && dialog?.kind === "convert" ? <ConvertDialog item={current} workspace={names.get(current.workspaceId) ?? "this workspace"} onClose={close} onDone={done} /> : null}
  </>;
}

type DialogProps = { item: Item; onClose: () => void; onDone: (text: string) => void };

function DoneDialog({ item, onClose, onDone }: DialogProps) {
  const change = useTaskDone();
  const done = !item.checked;
  return <ActionModal title={done ? "Mark as done?" : "Mark as not done?"} description={`“${wordsOf(item)}” is ${done ? "ticked" : "unticked"} in “${pageTitleOrUntitled(item.pageTitle)}” for everyone.`} confirmLabel={done ? "Mark as done" : "Mark as not done"}
    busy={change.isPending} error={meetingError(change.error, "That did not work. Please try again.")} onClose={onClose}
    onConfirm={() => change.mutate({ taskId: item.id, done }, { onSuccess: () => onDone(done ? "Marked as done." : "Marked as not done.") })} />;
}

function ConvertDialog({ item, workspace, onClose, onDone }: DialogProps & { workspace: string }) {
  const { convertActionItems: convert } = useDeliveryActions();
  return <ActionModal title="Convert to a task?" confirmLabel="Convert" busyLabel="Converting…" busy={convert.isPending} error={deliveryError(convert.error, "That did not work. Please try again.")} onClose={onClose}
    description={item.privatePage
      ? `${ERROR_COPY.privateSource(workspace)} The page stays private: anyone who can’t read it sees only “From a private page”.`
      : `“${wordsOf(item)}” becomes a task in ${workspace}. Its line stays in the page and follows the task.`}
    onConfirm={() => convert.mutate({ workspaceId: item.workspaceId, pageId: item.pageId, blockIds: [item.blockId], all: false }, { onSuccess: (result) => onDone(`${result.tasks[0]?.key ?? "Task"} created.`) })} />;
}
