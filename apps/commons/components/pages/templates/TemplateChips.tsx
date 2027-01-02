"use client";

import { LayoutTemplate } from "lucide-react";
import { useState } from "react";

import type { PageMeta } from "@repo/validators/page";
import { builtInTemplate, CHIP_TEMPLATES } from "@/lib/pages/templates/built-ins";

import { TemplateGallery } from "./TemplateGallery";
import { templateError, useTemplateActions } from "./useTemplates";

// Up to three template chips and "More templates…" under the title of an
// empty page (knowledge FRD, F1, FR-26). A chip fills this page with the
// template (the server refuses once the page has a title or content, so a
// member typing at the same moment keeps their words). They leave once the
// page has content: page.content refetches the meta after each derive, and a
// title shows at once through page.changed. The editor's placeholder carries
// the empty-page line ("Press / for blocks, or start from a template.").

const chipClasses = "inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-2 rounded-sm border border-control-border bg-surface px-3.5 text-sm font-medium text-text-secondary transition-colors duration-150 hover:border-brand-link hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-55";

export function showsTemplateChips(page: PageMeta): boolean {
  return page.kind === "DOC" && !page.databaseId && !page.isTemplate && !page.archivedAt && page.viewer.canEdit
    && !page.title.trim() && page.wordCount === 0 && !page.fromTemplate;
}

export type TemplateChipsProps = { page: PageMeta };

export function TemplateChips({ page }: TemplateChipsProps) {
  const [gallery, setGallery] = useState(false);
  const { createPage } = useTemplateActions(page.workspaceId);
  const galleryDialog = <TemplateGallery workspaceId={page.workspaceId} open={gallery} onClose={() => setGallery(false)} pageId={page.id} />;
  if (!showsTemplateChips(page)) return gallery ? galleryDialog : null;
  const chips = CHIP_TEMPLATES.map((key) => builtInTemplate(key)).filter((template) => template !== null);
  const error = templateError(createPage.error, "Could not apply the template. Please try again.");

  return <div className="canopy-rise mb-6 min-w-0">
    <div role="group" aria-label="Start from a template" className="flex flex-wrap gap-2">
      {chips.map((template) => <button key={template.key} type="button" className={chipClasses} disabled={createPage.isPending}
        onClick={() => createPage.mutate({ workspaceId: page.workspaceId, key: template.key, pageId: page.id })}>
        <span aria-hidden="true">{template.icon}</span>{template.name}
      </button>)}
      <button type="button" className={chipClasses} onClick={() => setGallery(true)} disabled={createPage.isPending}>
        <LayoutTemplate aria-hidden="true" className="size-4" />More templates…
      </button>
    </div>
    {createPage.isPending ? <p role="status" className="m-0 mt-2 text-xs text-text-muted">Applying the template…</p> : null}
    {error ? <p role="alert" className="m-0 mt-2 text-sm text-danger">{error}</p> : null}
    {galleryDialog}
  </div>;
}
