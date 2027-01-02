"use client";

import { ArrowUpRight, CircleCheck, CircleDot, Link2, ListPlus, Scale, SquareCheckBig } from "lucide-react";
import { useState } from "react";

import { ActionModal } from "@/components/common/ActionModal";
import type { RowAction } from "@/components/ui/RowMenu";
import { deliveryError, useDeliveryActions } from "@/components/work/delivery/useDelivery";
import { useCopyLink } from "@/components/work/useCopyLink";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { trpc } from "@/lib/trpc/api-client";
import { ERROR_COPY } from "@/lib/work/labels";

import { meetingError, useTaskDone } from "./useMeeting";

// Everything a person can do to an action item from a list (My action items,
// My tasks, a decision's Follow-ups), each change in its own dialog.

export type ActionItemTarget = {
  id: string;
  workspaceId: string;
  pageId: string;
  blockId: string;
  text: string;
  checked: boolean;
  canTick: boolean;
  task?: { id: string; key: string } | null;
  decision?: { id: string } | null;
  // Not every list knows it: then the dialog says what happens if it is.
  privatePage?: boolean;
};

export const actionItemName = (item: Pick<ActionItemTarget, "text">) => item.text || "Untitled action item";
export const actionItemHref = (item: Pick<ActionItemTarget, "workspaceId" | "pageId" | "blockId">) => `/workspace/${item.workspaceId}/pages/${item.pageId}#b-${item.blockId}`;

export function useActionItemMenu() {
  const [dialog, setDialog] = useState<{ kind: "done" | "convert"; item: ActionItemTarget } | null>(null);
  const { copyLink, notice } = useCopyLink();
  const close = () => setDialog(null);
  return {
    openItem: (item: ActionItemTarget): RowAction => ({ key: "open", label: "Open in page", icon: ArrowUpRight, href: actionItemHref(item) }),
    actions: (item: ActionItemTarget): RowAction[] => [
      ...(item.canTick ? [{ key: "done", label: item.checked ? "Mark as not done" : "Mark as done", icon: item.checked ? CircleDot : CircleCheck, onSelect: () => setDialog({ kind: "done" as const, item }) }] : []),
      ...(item.task
        ? [{ key: "task", label: "Open task", icon: SquareCheckBig, href: `/workspace/${item.workspaceId}/tasks/${encodeURIComponent(item.task.key)}` }]
        : item.checked ? [] : [{ key: "convert", label: "Convert to task", icon: ListPlus, onSelect: () => setDialog({ kind: "convert" as const, item }) }]),
      ...(item.decision ? [{ key: "decision", label: "Open decision", icon: Scale, href: `/workspace/${item.workspaceId}/decisions/${item.decision.id}` }] : []),
      { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(actionItemHref(item)) },
    ],
    /** Put once on the page, outside the list. */
    dialogs: <>
      {notice}
      {dialog?.kind === "done" ? <DoneDialog item={dialog.item} onClose={close} /> : null}
      {dialog?.kind === "convert" ? <ConvertDialog item={dialog.item} onClose={close} /> : null}
    </>,
  };
}

function DoneDialog({ item, onClose }: { item: ActionItemTarget; onClose: () => void }) {
  const done = useTaskDone();
  const utils = trpc.useUtils();
  return <ActionModal title={item.checked ? "Mark as not done?" : "Mark as done?"} description={<>“{actionItemName(item)}” is {item.checked ? "unticked" : "ticked"} in its page for everyone.</>}
    confirmLabel={item.checked ? "Mark as not done" : "Mark as done"} busy={done.isPending} error={meetingError(done.error, "That didn't work. Please try again.")} onClose={onClose}
    onConfirm={() => done.mutate({ taskId: item.id, done: !item.checked }, { onSuccess: () => { void utils.task.mine.invalidate(); onClose(); } })} />;
}

function ConvertDialog({ item, onClose }: { item: ActionItemTarget; onClose: () => void }) {
  const { convertActionItems: convert } = useDeliveryActions();
  const workspace = useWorkspaceDetail(item.workspaceId);
  const name = workspace.data?.name ?? "this workspace";
  return <ActionModal title="Convert to a task?" description={<>“{actionItemName(item)}” becomes a task in {name}, with the same owner and due date, and its line in the page shows the task&rsquo;s key.</>}
    confirmLabel="Convert to task" busyLabel="Converting…" busy={convert.isPending} error={deliveryError(convert.error, "That didn't work. Please try again.")} onClose={onClose}
    onConfirm={() => convert.mutate({ workspaceId: item.workspaceId, pageId: item.pageId, blockIds: [item.blockId], all: false }, { onSuccess: onClose })}>
    {item.privatePage === false ? null : <p className="m-0 text-sm leading-6 text-text-secondary">{ERROR_COPY.privateSource(name)} {item.privatePage ? "The page stays private. Anyone" : "If its page is private, it stays so, and anyone"} who can&apos;t read it sees only “From a private page” as the task&apos;s source.</p>}
  </ActionModal>;
}
