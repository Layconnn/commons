"use client";

import { ArrowRight, PencilLine, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";

import { TEMPLATE_DESCRIPTION_MAX, TEMPLATE_NAME_MAX, type TemplateItem } from "@repo/validators/page-template";
import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";

import { TemplatePreviewBody } from "./TemplatePreviewBody";
import { templateError, useTemplateActions, useTemplateList, useTemplatePreview } from "./useTemplates";

// The template gallery's body (knowledge FRD, F6, FR-23 to FR-25): built-in
// templates first, then the workspace's, beside a preview of the selected one
// with "Use template". A workspace template's creator and managers rename,
// edit (open it as a page) and delete it here. Used by the gallery dialog and
// the Templates page. A split view from tablet width up; stacked on phones.

const fieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25";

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

function TemplateRow({ template, selected, onSelect }: { template: TemplateItem; selected: boolean; onSelect: () => void }) {
  return <li>
    <button type="button" onClick={onSelect} aria-pressed={selected}
      className={`group flex min-h-12 w-full items-start gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring ${selected ? "border-brand-link bg-callout" : "border-transparent hover:bg-surface-hover"}`}>
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-active text-base">{template.icon ?? "📄"}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-text-primary">{template.name}</span>
        {template.description ? <span className="mt-0.5 line-clamp-2 block text-xs leading-5 text-text-muted">{template.description}</span> : null}
      </span>
    </button>
  </li>;
}

function EditTemplateForm({ workspaceId, template, onClose }: { workspaceId: string; template: TemplateItem; onClose: () => void }) {
  const { update } = useTemplateActions(workspaceId);
  const ids = { name: useId(), description: useId(), problem: useId() };
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (update.isPending) return;
    if (!name.trim()) { setProblem("Name the template."); return; }
    setProblem(null);
    update.mutate({ templateId: template.key, name: name.trim(), description: description.trim() || null }, { onSuccess: onClose });
  };
  const error = problem ?? templateError(update.error, "Could not save the template. Please try again.");
  return <form onSubmit={submit} noValidate aria-label={`Rename ${template.name}`} className="space-y-3 rounded-[12px] border border-border-subtle bg-surface-subtle p-3.5">
    <div>
      <label htmlFor={ids.name} className="block text-sm font-medium text-text-primary">Name</label>
      <input id={ids.name} value={name} maxLength={TEMPLATE_NAME_MAX} autoComplete="off" autoFocus onChange={(event) => { setName(event.target.value); setProblem(null); }}
        aria-invalid={Boolean(problem)} aria-describedby={error ? ids.problem : undefined} className={`${fieldClasses} mt-1.5`} />
    </div>
    <div>
      <label htmlFor={ids.description} className="block text-sm font-medium text-text-primary">Description <span className="font-normal text-text-muted">(optional)</span></label>
      <textarea id={ids.description} value={description} maxLength={TEMPLATE_DESCRIPTION_MAX} rows={2} onChange={(event) => setDescription(event.target.value)} className={`${fieldClasses} mt-1.5 resize-y`} />
    </div>
    {error ? <p id={ids.problem} role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" size="sm" onClick={onClose} disabled={update.isPending}>Cancel</Button>
      <Button type="submit" variant="primary" size="sm" disabled={update.isPending}>{update.isPending ? "Saving..." : "Save"}</Button>
    </div>
  </form>;
}

function TemplatePreviewPane({ workspaceId, template, props, Heading }: {
  workspaceId: string;
  template: TemplateItem;
  props: TemplateBrowserProps;
  Heading: "h2" | "h3";
}) {
  const router = useRouter();
  const preview = useTemplatePreview(workspaceId, template.key);
  const { createPage, remove } = useTemplateActions(workspaceId);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const headingId = useId();
  const busy = createPage.isPending || remove.isPending;

  const use = () => {
    if (createPage.isPending) return;
    createPage.mutate({ workspaceId, key: template.key, parentId: props.parentId ?? null, private: Boolean(props.private), ...(props.pageId ? { pageId: props.pageId } : {}) }, {
      onSuccess: (created) => {
        props.onDone?.();
        if (!props.pageId) router.push(`/workspace/${workspaceId}/pages/${created.id}`);
      },
    });
  };
  const error = templateError(createPage.error, "Could not create the page. Please try again.")
    ?? templateError(remove.error, "Could not delete the template. Please try again.");

  return <section aria-labelledby={headingId} className="canopy-rise flex min-h-0 min-w-0 flex-col rounded-[14px] border border-border-subtle bg-surface shadow-card">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle px-4 py-3.5 sm:px-5">
      <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-active text-xl">{template.icon ?? "📄"}</span>
        <div className="min-w-0">
          <Heading id={headingId} className="m-0 text-base font-semibold text-text-primary wrap-anywhere">{template.name}</Heading>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
            <StatusPill tone="neutral">{template.builtIn ? "Built in" : "Workspace"}</StatusPill>
            {template.createdBy ? <span>By {template.createdBy.label}</span> : null}
            {template.updatedAt ? <><span aria-hidden="true">·</span><span>Updated <time dateTime={new Date(template.updatedAt).toISOString()}>{timeAgo(template.updatedAt)}</time></span></> : null}
          </div>
        </div>
      </div>
      <Button variant="primary" onClick={use} disabled={busy} icon={<ArrowRight aria-hidden="true" className="size-4" />} className="w-full sm:w-auto">
        {createPage.isPending ? (props.pageId ? "Applying..." : "Creating...") : props.pageId ? "Use on this page" : "Use template"}
      </Button>
    </div>
    {template.description ? <p className="m-0 px-4 pt-3 text-sm leading-6 text-text-secondary sm:px-5">{template.description}</p> : null}
    {template.can.edit || template.can.delete ? <div className="px-4 pt-3 sm:px-5">
      {editing ? <EditTemplateForm workspaceId={workspaceId} template={template} onClose={() => setEditing(false)} />
        : confirmDelete ? <div role="group" aria-label="Delete template" className="flex flex-wrap items-center gap-2 rounded-[12px] border border-danger/35 bg-surface-subtle p-3 text-sm">
          <p className="m-0 min-w-0 flex-[1_1_14rem] text-text-primary">Delete “{template.name}”? Pages made from it keep their content.</p>
          <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} disabled={remove.isPending}>Cancel</Button>
          <Button variant="danger" size="sm" disabled={remove.isPending} onClick={() => remove.mutate({ templateId: template.key }, { onSuccess: () => setConfirmDelete(false) })}>
            {remove.isPending ? "Deleting..." : "Delete template"}
          </Button>
        </div>
          : <div className="flex flex-wrap gap-2">
            {template.can.edit ? <>
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)} icon={<PencilLine aria-hidden="true" className="size-3.5" />}>Rename</Button>
              <Link href={`/workspace/${workspaceId}/pages/${template.key}`} onClick={() => props.onDone?.()}
                className="inline-flex min-h-8 items-center gap-2 rounded-[9px] border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">
                Edit content
              </Link>
            </> : null}
            {template.can.delete ? <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} icon={<Trash2 aria-hidden="true" className="size-3.5" />}>Delete</Button> : null}
          </div>}
    </div> : null}
    {error ? <p role="alert" className="m-0 px-4 pt-3 text-sm text-danger sm:px-5">{error}</p> : null}
    <div className="min-h-0 flex-1 px-4 pb-5 pt-4 sm:px-5" aria-label={`Preview of ${template.name}`} role="region">
      <div className="rounded-[12px] border border-border-subtle bg-canvas px-4 py-4 sm:px-6 sm:py-5">
        {preview.data ? <TemplatePreviewBody content={preview.data.content} headingBase={Heading === "h2" ? 2 : 3} />
          : preview.error ? <p className="m-0 text-sm text-text-muted">{templateError(preview.error, "The preview could not load.")}</p>
            : <LoadingState label="Loading preview…" />}
      </div>
    </div>
  </section>;
}

export function TemplateBrowser(props: TemplateBrowserProps) {
  const { workspaceId, headingLevel = 3 } = props;
  const list = useTemplateList(workspaceId);
  const [selectedKey, setSelectedKey] = useState<string | null>(props.initialKey ?? null);
  const Heading = headingLevel === 2 ? "h2" : "h3";

  if (list.error) return <ErrorState title="Templates could not load" description={templateError(list.error, "Please try again in a moment.") ?? undefined} onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  if (!list.data) return <LoadingState label="Loading templates…" />;

  const builtIns = list.data.filter((item) => item.builtIn);
  const mine = list.data.filter((item) => !item.builtIn);
  // A template deleted in another tab falls back to the first one.
  const selected = list.data.find((item) => item.key === selectedKey) ?? list.data[0] ?? null;

  return <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)] md:items-start">
    <nav aria-label="Templates" className="min-w-0 space-y-5">
      <div>
        <Heading className="type-canopy-label m-0 mb-2 text-xs tracking-[0.06em]">Built in</Heading>
        <ul className="m-0 list-none space-y-1 p-0">
          {builtIns.map((item) => <TemplateRow key={item.key} template={item} selected={selected?.key === item.key} onSelect={() => setSelectedKey(item.key)} />)}
        </ul>
      </div>
      <div>
        <Heading className="type-canopy-label m-0 mb-2 text-xs tracking-[0.06em]">This workspace</Heading>
        {mine.length ? <ul className="m-0 list-none space-y-1 p-0">
          {mine.map((item) => <TemplateRow key={item.key} template={item} selected={selected?.key === item.key} onSelect={() => setSelectedKey(item.key)} />)}
        </ul> : <p className="m-0 rounded-[10px] border border-dashed border-border px-3 py-3 text-xs leading-5 text-text-muted">No workspace templates yet. Choose Save as template in a page&rsquo;s menu to share its layout with everyone here.</p>}
      </div>
    </nav>
    {selected ? <TemplatePreviewPane key={selected.key} workspaceId={workspaceId} template={selected} props={props} Heading={Heading} /> : null}
  </div>;
}
