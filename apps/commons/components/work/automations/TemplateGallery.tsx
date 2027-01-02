"use client";

import type { AutomationTemplate } from "@repo/validators/automation";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { summarizeRule } from "@/lib/work/rule-summary";
import { trpc } from "@/lib/trpc/api-client";

// From a template (work FRD, F15.4, FR-69): the six starting points, each
// with what it does in plain words. Using one opens the builder with the
// rule filled in; it stays off until it is saved and turned on.
export function TemplateGallery({ workspaceId, onPick, onClose }: { workspaceId: string; onPick: (template: AutomationTemplate) => void; onClose: () => void }) {
  const templates = trpc.automation.templates.useQuery({ workspaceId }, { staleTime: 60_000 });

  return <Modal title="Start from a template" description="Each one opens in the builder, so you can change it before saving." onClose={onClose} size="wide">
    {templates.isLoading ? <LoadingState label="Loading templates…" /> : null}
    {templates.error ? <ErrorState title="Templates didn't load" description={templates.error.message} onRetry={() => void templates.refetch()} retrying={templates.isFetching} /> : null}
    {templates.data ? <ul aria-label="Templates" className="m-0 grid list-none grid-cols-1 gap-x-8 p-0 md:grid-cols-2">
      {templates.data.map((template) => <li key={template.key} className="flex min-w-0">
        <article aria-labelledby={`template-${template.key}`} className="flex w-full min-w-0 flex-col gap-3 border-t border-border py-4">
          <div className="flex items-start gap-3">
            <div className="min-w-0">
              <h3 id={`template-${template.key}`} className="m-0 text-base font-semibold text-text-primary">{template.name}</h3>
              <p className="m-0 mt-1 text-sm text-text-secondary">{template.description}</p>
            </div>
          </div>
          <p className="m-0 border-l-2 border-border pl-3 text-sm text-text-secondary">{summarizeRule(template.rule)}</p>
          <div className="mt-auto flex items-center justify-between gap-2">
            {template.github ? <span className="text-xs text-text-muted">Needs GitHub</span> : <span />}
            <Button size="sm" variant="secondary" onClick={() => onPick(template)} aria-label={`Use template: ${template.name}`}>Use template</Button>
          </div>
        </article>
      </li>)}
    </ul> : null}
  </Modal>;
}
