"use client";

import Link from "next/link";

import { PageIntro } from "@/components/ui/PageIntro";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";

import { TemplateBrowser } from "./TemplateBrowser";
import { useTemplateList } from "./useTemplates";

// Templates (knowledge FRD, F6, FR-23 to FR-25): the gallery as a full-width
// page, reached from Cmd-K ("New page from template"). Choose a template to
// start a page from it; a workspace template's creator and managers rename,
// edit and delete it here. Live: templates.changed refreshes the list.
export function TemplatesPage({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaceDetail(workspaceId);
  const list = useTemplateList(workspaceId);
  const builtIn = list.data?.filter((item) => item.builtIn).length ?? 0;
  const saved = list.data ? list.data.length - builtIn : null;
  return <div className="w-full min-w-0 max-w-none pb-10">
    <PageIntro
      eyebrow={workspace.data ? <Link href={`/workspace/${workspaceId}`} className="text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{workspace.data.name}</Link> : "Workspace"}
      title="Templates"
      meta={<div className={metaLine}>
        <span>Start a page from a proven layout.</span>
        {saved !== null ? <span className={metaDot}>{builtIn} built in, {saved} from this workspace</span> : null}
      </div>}
    />
    <div className="mt-6 min-w-0">
      <TemplateBrowser workspaceId={workspaceId} headingLevel={2} />
    </div>
  </div>;
}
