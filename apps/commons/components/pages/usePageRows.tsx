"use client";

import { Download, FolderInput, LayoutTemplate, PencilLine, Share2, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import type { PageListItem } from "@repo/validators/page";
import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { useSaveAction } from "@/components/common/useSaveAction";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import type { RowAction } from "@/components/ui/RowMenu";
import { useAuth } from "@/hooks/useAuth";
import { usePage, usePageActions, usePageRights } from "@/hooks/usePage";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { pageTitleOrUntitled } from "@/lib/pages/labels";
import { MAX_TITLE, TRASH_DAYS } from "@/lib/pages/limits";

import { MoveDialog } from "./MoveDialog";
import { fieldClasses, pageError, pageHref } from "./pageUI";
import { ShareDialog } from "./ShareDialog";
import { SaveTemplateDialog } from "./templates/SaveTemplateDialog";

type Kind = "share" | "rename" | "move" | "template" | "trash";

// What a person can do to a page from a list of pages: the page's own menu
// (PageHeader), with each action's dialog opened over the list. Only what the
// server allows them is offered.
export function usePageRows(workspaceId: string, items: PageListItem[]) {
  const { user } = useAuth();
  const workspace = useWorkspaceDetail(workspaceId);
  const rights = usePageRights(items, user?.id, workspace.data?.viewerRole ?? null);
  const { saveAction, saveDialog } = useSaveAction(workspaceId);
  const { say, copyAction, notice } = useListNotice();
  const [dialog, setDialog] = useState<{ kind: Kind; item: PageListItem } | null>(null);
  const close = () => setDialog(null);
  const done = (text: string) => { close(); say(text); };

  const shareAction = (item: PageListItem): RowAction => ({ key: "share", label: "Share", icon: Share2, onSelect: () => setDialog({ kind: "share", item }) });
  const actions = (item: PageListItem): RowAction[] => {
    const viewer = rights.get(item.id);
    const inside = Boolean(item.databaseId) || item.isTemplate;
    const open = (kind: Kind) => () => setDialog({ kind, item });
    return [
      copyAction(pageHref(item.workspaceId, item.id)),
      ...saveAction({ pageId: item.id }, pageTitleOrUntitled(item.title)),
      ...(viewer?.canEdit ? [{ key: "rename", label: "Rename", icon: PencilLine, onSelect: open("rename") }] : []),
      ...(viewer?.canEdit && !inside ? [{ key: "move", label: "Move to…", icon: FolderInput, onSelect: open("move") }] : []),
      ...(!inside ? [{ key: "template", label: "Save as template", icon: LayoutTemplate, onSelect: open("template") }] : []),
      { key: "export", label: item.kind === "DATABASE" ? "Export as CSV" : "Export as Markdown", icon: Download, href: `/api/pages/${item.id}/export?format=${item.kind === "DATABASE" ? "csv" : "md"}`, download: true },
      ...(viewer?.canTrash ? [{ key: "trash", label: "Move to trash", icon: Trash2, danger: true, onSelect: open("trash") }] : []),
    ];
  };

  const item = dialog?.item;
  const dialogs = <>
    {item && dialog.kind === "share" ? <DialogLayer><ShareFromList item={item} workspaceName={workspace.data?.name ?? "the workspace"} onClose={close} /></DialogLayer> : null}
    {item && dialog.kind === "rename" ? <RenamePageDialog item={item} onClose={close} onDone={() => done("Page renamed.")} /> : null}
    {item && dialog.kind === "move" ? <DialogLayer><MoveDialog page={item} onClose={close} onMoved={() => say("Page moved.")} /></DialogLayer> : null}
    {item && dialog.kind === "template" ? <DialogLayer><SaveTemplateDialog page={item} onClose={close} /></DialogLayer> : null}
    {item && dialog.kind === "trash" ? <TrashPageDialog item={item} onClose={close} onDone={() => done("Moved to the trash.")} /> : null}
    {saveDialog}
    {notice}
  </>;
  return { shareAction, actions, dialogs };
}

// Share and access needs the page's owner and editors, which the list leaves out.
function ShareFromList({ item, workspaceName, onClose }: { item: PageListItem; workspaceName: string; onClose: () => void }) {
  const page = usePage(item.id);
  if (page.data) return <ShareDialog page={page.data} workspaceName={workspaceName} onClose={onClose} />;
  return <Modal title="Share and access" onClose={onClose}>
    {page.error ? <ErrorState title="Could not load this page" description="Please try again in a moment." onRetry={() => void page.refetch()} retrying={page.isFetching} /> : <LoadingState label="Loading access…" />}
  </Modal>;
}

type DialogProps = { item: PageListItem; onClose: () => void; onDone: () => void };

function RenamePageDialog({ item, onClose, onDone }: DialogProps) {
  const { update } = usePageActions();
  const fieldId = useId();
  const [title, setTitle] = useState(item.title);
  const clean = title.replace(/\s+/g, " ").trim();
  return <ActionModal title="Rename page" confirmLabel="Rename" busyLabel="Renaming…" busy={update.isPending} disabled={!clean}
    error={pageError(update.error, "Could not rename the page. Please try again.")} onClose={onClose}
    onConfirm={() => { if (clean === item.title) onClose(); else update.mutate({ pageId: item.id, title: clean }, { onSuccess: onDone }); }}>
    <label htmlFor={fieldId} className="block text-sm font-medium text-text-primary">Title</label>
    <input id={fieldId} value={title} maxLength={MAX_TITLE} autoComplete="off" onChange={(event) => setTitle(event.target.value)} className={`${fieldClasses} mt-1.5`} />
  </ActionModal>;
}

function TrashPageDialog({ item, onClose, onDone }: DialogProps) {
  const { trash } = usePageActions();
  return <ActionModal title="Move to the trash?" description={`“${pageTitleOrUntitled(item.title)}” and the pages inside it go to the trash. You can restore them for ${TRASH_DAYS} days.`}
    confirmLabel="Move to trash" busyLabel="Moving…" danger busy={trash.isPending}
    error={pageError(trash.error, "Could not move the page to the trash. Please try again.")} onClose={onClose}
    onConfirm={() => trash.mutate({ pageId: item.id }, { onSuccess: onDone })} />;
}
