"use client";

import { ArrowRight, FilePenLine, PencilLine, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { TEMPLATE_DESCRIPTION_MAX, TEMPLATE_NAME_MAX, type TemplateItem } from "@repo/validators/page-template";
import { timeAgo } from "@/components/activity/RecentActivity";
import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { DataTable, RowTitle } from "@/components/ui/DataTable";

import { fieldClasses } from "../pageUI";
import { TemplatePreviewBody } from "./TemplatePreviewBody";
import { templateError, useTemplateActions, useTemplateList, useTemplatePreview } from "./useTemplates";

// The template gallery's body (knowledge FRD, F6, FR-23 to FR-25): built-in
// templates first, then the workspace's. "Use template" shows what is in it
// and starts a page from it. A workspace template's creator and managers
// rename, edit (open it as a page) and delete it here. Used by the gallery
// dialog and the Templates page.

export type TemplateBrowserProps = {
  workspaceId: string;
  // Where a new page goes (FR-1): under a page, or under Private.
  parentId?: string | null;
  private?: boolean;
  // Fill this empty page instead of creating one (the chips, FR-26).
  pageId?: string;
  // The heading level of the section labels: 2 on a page, 3 in a dialog.
  headingLevel?: 2 | 3;
  initialKey?: string;
  // After a template fills pageId, or before navigating to the new page.
  onDone?: () => void;
};

type Kind = "use" | "rename" | "delete";

export function TemplateBrowser(props: TemplateBrowserProps) {
  const { workspaceId, headingLevel = 3 } = props;
  const router = useRouter();
  const list = useTemplateList(workspaceId);
  const [dialog, setDialog] = useState<{ kind: Kind; key: string } | null>(props.initialKey ? { kind: "use", key: props.initialKey } : null);
  const Heading = headingLevel === 2 ? "h2" : "h3";

  if (list.error) return <ErrorState title="Templates could not load" description={templateError(list.error, "Please try again in a moment.") ?? undefined} onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  if (!list.data) return <LoadingState label="Loading templates…" />;

  const builtIns = list.data.filter((item) => item.builtIn);
  const mine = list.data.filter((item) => !item.builtIn);
  // Follows the list, so a template deleted in another tab closes its dialog.
  const current = dialog ? list.data.find((item) => item.key === dialog.key) : undefined;
  const close = () => setDialog(null);
  const table = (label: string, rows: TemplateItem[]) => <DataTable
    label={label}
    rows={rows}
    rowKey={(item) => item.key}
    rowName={(item) => item.name}
    details={false}
    columns={[
      { key: "name", header: "Template", cell: (item) => <RowTitle icon={<span aria-hidden="true" className="w-7 text-center text-lg leading-none">{item.icon ?? "📄"}</span>}>{item.name}</RowTitle> },
      { key: "description", header: "For", width: "w-[38%]", from: "sm", cell: (item) => item.description ?? "No description" },
      { key: "by", header: "Made by", width: "w-32", from: "lg", cell: (item) => item.builtIn ? "Commons" : item.createdBy?.label ?? "Unknown" },
      { key: "updated", header: "Updated", width: "w-28", from: "xl", cell: (item) => item.updatedAt ? <time dateTime={new Date(item.updatedAt).toISOString()}>{timeAgo(item.updatedAt)}</time> : "Built in" },
    ]}
    button={(item) => ({ key: "use", label: props.pageId ? "Use on this page" : "Use template", icon: ArrowRight, onSelect: () => setDialog({ kind: "use", key: item.key }) })}
    actions={(item) => [
      ...(item.can.edit ? [
        { key: "rename", label: "Rename", icon: PencilLine, onSelect: () => setDialog({ kind: "rename", key: item.key }) },
        { key: "edit", label: "Edit content", icon: FilePenLine, onSelect: () => { props.onDone?.(); router.push(`/workspace/${workspaceId}/pages/${item.key}`); } },
      ] : []),
      ...(item.can.delete ? [{ key: "delete", label: "Delete", icon: Trash2, danger: true, onSelect: () => setDialog({ kind: "delete", key: item.key }) }] : []),
    ]}
  />;

  return <div className="min-w-0 space-y-8">
    <section aria-label="Built in">
      <Heading className="type-card-title m-0 mb-2">Built in</Heading>
      {table("Built in templates", builtIns)}
    </section>
    <section aria-label="This workspace">
      <Heading className="type-card-title m-0 mb-2">This workspace</Heading>
      {mine.length ? table("Workspace templates", mine)
        : <p className="m-0 border-y border-border py-3.5 text-sm text-text-secondary">No workspace templates yet. Choose Save as template in a page&rsquo;s menu to share its layout with everyone here.</p>}
    </section>
    {current && dialog?.kind === "use" ? <UseTemplateDialog template={current} props={props} onClose={close} /> : null}
    {current && dialog?.kind === "rename" ? <RenameTemplateDialog workspaceId={workspaceId} template={current} onClose={close} /> : null}
    {current && dialog?.kind === "delete" ? <DeleteTemplateDialog workspaceId={workspaceId} template={current} onClose={close} /> : null}
  </div>;
}

// What the template holds, and the button that starts a page from it.
function UseTemplateDialog({ template, props, onClose }: { template: TemplateItem; props: TemplateBrowserProps; onClose: () => void }) {
  const { workspaceId } = props;
  const router = useRouter();
  const preview = useTemplatePreview(workspaceId, template.key);
  const { createPage } = useTemplateActions(workspaceId);
  const error = templateError(createPage.error, "Could not create the page. Please try again.");
  const use = () => {
    if (createPage.isPending) return;
    createPage.mutate({ workspaceId, key: template.key, parentId: props.parentId ?? null, private: Boolean(props.private), ...(props.pageId ? { pageId: props.pageId } : {}) }, {
      onSuccess: (created) => {
        onClose();
        props.onDone?.();
        if (!props.pageId) router.push(`/workspace/${workspaceId}/pages/${created.id}`);
      },
    });
  };
  return <DialogLayer><Modal title={template.name} description={template.description} onClose={onClose} busy={createPage.isPending} size="wide" initialFocus="[data-confirm]">
    <div role="region" aria-label={`Preview of ${template.name}`} tabIndex={0} className="max-h-[52dvh] overflow-y-auto border-y border-border py-5 pr-2">
      {preview.data ? <TemplatePreviewBody content={preview.data.content} headingBase={3} />
        : preview.error ? <p className="m-0 text-sm text-text-muted">{templateError(preview.error, "The preview could not load.")}</p>
          : <LoadingState label="Loading preview…" />}
    </div>
    {error ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{error}</p> : null}
    <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button variant="ghost" onClick={onClose} disabled={createPage.isPending}>Cancel</Button>
      <Button data-confirm="" variant="primary" onClick={use} disabled={createPage.isPending} icon={<ArrowRight aria-hidden="true" className="size-4" />}>
        {createPage.isPending ? (props.pageId ? "Applying…" : "Creating…") : props.pageId ? "Use on this page" : "Use template"}
      </Button>
    </div>
  </Modal></DialogLayer>;
}

type DialogProps = { workspaceId: string; template: TemplateItem; onClose: () => void };

function RenameTemplateDialog({ workspaceId, template, onClose }: DialogProps) {
  const { update } = useTemplateActions(workspaceId);
  const ids = { name: useId(), description: useId() };
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = () => {
    if (!name.trim()) { setProblem("Name the template."); return; }
    setProblem(null);
    update.mutate({ templateId: template.key, name: name.trim(), description: description.trim() || null }, { onSuccess: onClose });
  };
  return <ActionModal title="Rename template" confirmLabel="Save" busy={update.isPending} error={problem ?? templateError(update.error, "Could not save the template. Please try again.")} onClose={onClose} onConfirm={submit}>
    <div className="space-y-4">
      <div>
        <label htmlFor={ids.name} className="block text-sm font-medium text-text-primary">Name</label>
        <input id={ids.name} value={name} maxLength={TEMPLATE_NAME_MAX} autoComplete="off" onChange={(event) => { setName(event.target.value); setProblem(null); }} aria-invalid={Boolean(problem)} className={`${fieldClasses} mt-1.5`} />
      </div>
      <div>
        <label htmlFor={ids.description} className="block text-sm font-medium text-text-primary">Description <span className="font-normal text-text-muted">(optional)</span></label>
        <textarea id={ids.description} value={description} maxLength={TEMPLATE_DESCRIPTION_MAX} rows={2} onChange={(event) => setDescription(event.target.value)} className={`${fieldClasses} mt-1.5 resize-y`} />
      </div>
    </div>
  </ActionModal>;
}

function DeleteTemplateDialog({ workspaceId, template, onClose }: DialogProps) {
  const { remove } = useTemplateActions(workspaceId);
  return <ActionModal title="Delete this template?" description={`“${template.name}” goes away for everyone here. Pages made from it keep their content.`}
    confirmLabel="Delete template" busyLabel="Deleting…" danger busy={remove.isPending}
    error={templateError(remove.error, "Could not delete the template. Please try again.")} onClose={onClose}
    onConfirm={() => remove.mutate({ templateId: template.key }, { onSuccess: onClose })} />;
}
