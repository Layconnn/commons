"use client";

import { LayoutTemplate } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import type { PageMeta } from "@repo/validators/page";
import { TEMPLATE_DESCRIPTION_MAX, TEMPLATE_NAME_MAX } from "@repo/validators/page-template";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { menuItemClasses } from "@/components/ui/overlay";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { TemplateGallery } from "./TemplateGallery";
import { templateError, useTemplateActions } from "./useTemplates";

// "Save as template" (knowledge FRD, F6, FR-25): any reader of a page saves a
// copy of its content as a workspace template, with a name (1 to 80) and an
// optional description (up to 200). Workspace templates are readable by every
// member, so saving a private page warns first.

const fieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25";

export type SaveTemplateDialogProps = { page: Pick<PageMeta, "id" | "workspaceId" | "title" | "access">; onClose: () => void; onSaved?: (templateId: string) => void };

export function SaveTemplateDialog({ page, onClose, onSaved }: SaveTemplateDialogProps) {
  const { save } = useTemplateActions(page.workspaceId);
  const ids = { name: useId(), description: useId(), problem: useId(), hint: useId() };
  const [name, setName] = useState(page.title.trim().slice(0, TEMPLATE_NAME_MAX));
  const [description, setDescription] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    if (!name.trim()) { setProblem("Name the template."); return; }
    setProblem(null);
    save.mutate({ pageId: page.id, name: name.trim(), description: description.trim() || undefined }, {
      onSuccess: (created) => { setSaved(true); onSaved?.(created.id); },
    });
  };

  const error = problem ?? templateError(save.error, "Could not save the template. Please try again.");
  if (saved) {
    return <Modal title="Template saved" onClose={onClose} initialFocus="button[data-primary]">
      <p role="status" className="m-0 text-sm leading-6 text-text-secondary">“{name.trim()}” is in your workspace&rsquo;s templates. Anyone here can start a page from it; pages made from it are copies, so later changes to this page don&rsquo;t reach them.</p>
      <div className="mt-5 flex justify-end border-t border-border-subtle pt-4">
        <Button variant="primary" onClick={onClose} data-primary="">Done</Button>
      </div>
    </Modal>;
  }
  return <Modal title="Save as template" description={<>A copy of “{pageTitleOrUntitled(page.title)}” that anyone in this workspace can start a page from.</>} onClose={onClose} busy={save.isPending}>
    <form onSubmit={submit} noValidate aria-label="Save as template" className="space-y-5">
      <div>
        <label htmlFor={ids.name} className="block text-sm font-medium text-text-primary">Name</label>
        <input id={ids.name} value={name} maxLength={TEMPLATE_NAME_MAX} autoComplete="off" placeholder="Incident review"
          onChange={(event) => { setName(event.target.value); setProblem(null); save.reset(); }}
          aria-invalid={Boolean(problem)} aria-describedby={error ? ids.problem : undefined} className={`${fieldClasses} mt-1.5`} />
      </div>
      <div>
        <label htmlFor={ids.description} className="block text-sm font-medium text-text-primary">Description <span className="font-normal text-text-muted">(optional)</span></label>
        <textarea id={ids.description} value={description} maxLength={TEMPLATE_DESCRIPTION_MAX} rows={3} aria-describedby={ids.hint}
          onChange={(event) => setDescription(event.target.value)} placeholder="When to use it" className={`${fieldClasses} mt-1.5 resize-y`} />
        <p id={ids.hint} className="m-0 mt-1.5 text-xs text-text-muted">{description.length}/{TEMPLATE_DESCRIPTION_MAX}</p>
      </div>
      {page.access === "PRIVATE" ? <p className="m-0 rounded-[10px] border-l-2 border-attention bg-attention-soft px-3 py-2 text-sm text-attention-text">
        This page is private. Its content will be visible to everyone in this workspace as a template.
      </p> : null}
      {error ? <p id={ids.problem} role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={save.isPending}>{save.isPending ? "Saving..." : "Save template"}</Button>
      </div>
    </form>
  </Modal>;
}

// The page menu's "Save as template" item (PageHeader's page menu slot): it
// keeps its own dialog, so the menu row only needs to stay mounted while the
// dialog is open (render it outside a menu that unmounts on select, or pass
// onSelect to close the menu after the dialog opens).
export function SaveAsTemplateMenuItem({ page, onSelect, className = menuItemClasses }: { page: SaveTemplateDialogProps["page"]; onSelect?: () => void; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" role="menuitem" className={className} onClick={() => { setOpen(true); onSelect?.(); }}>
      <LayoutTemplate aria-hidden="true" className="size-4" />Save as template
    </button>
    {open ? <SaveTemplateDialog page={page} onClose={() => setOpen(false)} /> : null}
  </>;
}

// "New page → From template…" (NewPageMenu's slot): opens the gallery for a
// new page at the same place the menu creates blank ones.
export function FromTemplateMenuItem({ workspaceId, parentId, private: isPrivate, onSelect, className = menuItemClasses }: {
  workspaceId: string;
  parentId?: string | null;
  private?: boolean;
  onSelect?: () => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" role="menuitem" className={className} onClick={() => { setOpen(true); onSelect?.(); }}>
      <LayoutTemplate aria-hidden="true" className="size-4" />From template…
    </button>
    <TemplateGallery workspaceId={workspaceId} open={open} onClose={() => setOpen(false)} parentId={parentId} private={isPrivate} />
  </>;
}
