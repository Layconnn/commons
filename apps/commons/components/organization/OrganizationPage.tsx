"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { ORGANIZATION_PAGES, type OrganizationPage as PageKey } from "@/lib/enterprise/capabilities";
import { OrganizationNav, showsUnbuilt } from "./OrganizationNav";

// The frame every Organization page shares (H7 FRD, F1, FR-1): the header,
// the Organization group and the access rule. The page's queries are checked
// on the server too; this only says it kindly. Full content width.
export function OrganizationPage({ workspaceId, page, description, children }: {
  workspaceId: string;
  page: PageKey;
  description: string;
  children: ReactNode;
}) {
  const capabilities = useCapabilities(workspaceId);
  const workspace = useWorkspaceDetail(workspaceId);
  const entry = ORGANIZATION_PAGES.find((item) => item.key === page)!;
  const base = `/workspace/${workspaceId}/settings`;
  return <div className="w-full min-w-0 max-w-none pb-10">
    <header className="canopy-rise border-b border-border-subtle pb-7">
      <p className="type-canopy-label m-0 text-xs tracking-[0.06em]">
        <Link href={base} className="wrap-anywhere font-sans normal-case tracking-normal text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{workspace.data ? `${workspace.data.name} settings` : "Workspace settings"}</Link>
      </p>
      <h1 className="type-canopy-title mt-2 text-[2.35rem] sm:text-[2.875rem]">{entry.label}</h1>
      <p className="mt-3 max-w-[60ch] text-[0.8125rem] leading-6 text-text-muted">{description}</p>
      <OrganizationNav workspaceId={workspaceId} className="mt-6" />
    </header>
    <div className="mt-7 min-w-0">
      {capabilities.data
        ? !capabilities.canOpen(page) ? <EmptyState title="You don't have access to this page." description="Ask the workspace owner if you need it." />
          : entry.built || showsUnbuilt() ? children
            : <EmptyState title="This page isn't available yet." description="Go back to workspace settings." />
        : capabilities.denied ? <EmptyState title="You don't have access to this page." description="Ask the workspace owner if you need it." />
          : capabilities.isLoading ? <LoadingState label={`Loading ${entry.label}…`} />
            : <ErrorState title="Could not load this page" description="Please try again in a moment." />}
    </div>
  </div>;
}
