"use client";

import Link from "next/link";
import type { inferRouterOutputs } from "@trpc/server";

import type { AppRouter } from "@/server/api/root";
import { LogoMark } from "@/components/brand/LogoMark";
import { GuestChip } from "@/components/common/GuestLabel";
import { AppIcon } from "@/components/common/AppIcon";
import { useUiStore } from "@/stores/ui.store";
import { useDismissibleDetails } from "@/components/shell/useDismissibleDetails";
import { menuItemClasses, overlayLabelClasses, solidPanelClasses } from "@/components/ui/overlay";

type WorkspaceSummary = inferRouterOutputs<AppRouter>["workspace"]["listForUser"]["items"][number];

// Opening it asks for two-step sign-in first (H7 FR-82).
function TwoStepNeeded() {
  return <span className="shrink-0 text-xs text-text-muted">Needs two-step</span>;
}

function targetForWorkspace(pathname: string, workspaceId: string) {
  if (pathname.includes("/members")) return `/workspace/${workspaceId}/members`;
  if (pathname.includes("/discussions")) return `/workspace/${workspaceId}/discussions`;
  return `/workspace/${workspaceId}`;
}

export function WorkspaceSwitcher({
  pathname,
  currentId,
  currentWorkspace,
  workspaces,
  isLoading,
  hasError,
  onRetry,
  hasMore,
  isFetchingMore,
  onLoadMore,
  collapsed = false,
  onNavigate,
}: {
  pathname: string;
  currentId?: string;
  currentWorkspace?: { name: string };
  workspaces: WorkspaceSummary[];
  isLoading: boolean;
  hasError: boolean;
  onRetry: () => void;
  hasMore: boolean;
  isFetchingMore: boolean;
  onLoadMore: () => void;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { detailsRef, summaryRef } = useDismissibleDetails();
  const selected = workspaces.find((workspace) => workspace.workspaceId === currentId);
  const label = currentWorkspace?.name ?? selected?.name ?? (currentId ? "Loading workspace..." : "Workspaces");
  const setCreateWorkspaceOpen = useUiStore((state) => state.setCreateWorkspaceOpen);
  const closeMenu = () => {
    if (detailsRef.current) detailsRef.current.open = false;
    onNavigate?.();
  };

  return (
    <details ref={detailsRef} className="group relative">
      <summary
        ref={summaryRef}
        // Named by its visible text, so voice control can say it (WCAG 2.5.3);
        // collapsed, nothing is visible, so it needs a label.
        aria-label={collapsed ? `${label}, switch workspace` : undefined}
        title={collapsed ? label : undefined}
        className={`flex min-h-12 w-full cursor-pointer list-none items-center gap-3 rounded-sm text-left text-sidebar-text-strong transition-colors duration-150 ease-out hover:bg-sidebar-hover ${collapsed ? "justify-center" : "px-3.5"}`}
      >
        <LogoMark width={34} />
        {!collapsed ? (
            <span className="min-w-0 flex-1">
              <span className="block truncate font-serif text-[1.1875rem] font-semibold leading-tight">{label}</span>{" "}
              <span className="block truncate text-[0.84375rem] leading-tight text-sidebar-text">Switch workspace</span>
            </span>
        ) : null}
      </summary>
      <div className={`${solidPanelClasses} z-30 overflow-y-auto ${collapsed ? "absolute left-full top-0 ml-2 max-h-[calc(100dvh-5rem)] w-[min(18rem,calc(100vw-5.5rem))]" : "absolute left-0 right-0 top-full mt-2 max-h-[min(22rem,60dvh)]"}`}>
        <p className={`${overlayLabelClasses} px-3 pb-1.5 pt-3`}>Workspaces</p>
        <div className="p-1">
          {isLoading ? (
            <div aria-label="Loading workspaces" className="space-y-2 p-3" role="status">
              <span className="block h-3 w-2/3 animate-pulse rounded bg-surface-active" />
              <span className="block h-3 w-1/2 animate-pulse rounded bg-surface-active" />
            </div>
          ) : hasError ? (
            <div className="px-3 py-2">
              <p role="alert" className="text-sm text-text-secondary">Workspaces could not be loaded.</p>
              <button type="button" onClick={onRetry} className="min-h-10 text-sm font-semibold text-brand-link hover:text-brand-link-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Try again</button>
            </div>
          ) : workspaces.length ? (
            <nav aria-label="Available workspaces">
              {workspaces.map((workspace) => (
                <Link
                  key={workspace.workspaceId}
                  href={targetForWorkspace(pathname, workspace.workspaceId)}
                  aria-current={workspace.workspaceId === currentId ? "page" : undefined}
                  onClick={closeMenu}
                  className="flex min-h-9 items-center gap-2.5 rounded-sm px-2.5 text-sm text-text-secondary transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:bg-surface-hover pointer-coarse:min-h-11 aria-[current=page]:font-semibold aria-[current=page]:text-text-primary"
                >
                  <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                  {workspace.guest ? <GuestChip /> : null}
                  {workspace.twoStepNeeded ? <TwoStepNeeded /> : null}
                  {workspace.workspaceId === currentId ? <span aria-hidden="true" className="size-1.5 rounded-full bg-live" /> : null}
                </Link>
              ))}
            </nav>
          ) : (
            <p className="px-3 py-2 text-sm text-text-secondary">No workspaces yet.</p>
          )}
          {!isLoading && hasMore ? (
            <button type="button" onClick={onLoadMore} disabled={isFetchingMore} className="flex min-h-9 w-full items-center justify-center rounded-sm px-2 text-sm font-medium text-brand-link hover:bg-surface-hover disabled:opacity-60">
              {isFetchingMore ? "Loading more..." : "Load more workspaces"}
            </button>
          ) : null}
        </div>
        <div className="border-t border-border-subtle p-1">
          <button type="button" onClick={() => { closeMenu(); setCreateWorkspaceOpen(true); }} className={menuItemClasses}>
            <AppIcon name="plus" />
            Create a workspace
          </button>
          <Link href="/workspace" onClick={closeMenu} className={menuItemClasses}>
            <AppIcon name="workspaces" />
            All workspaces
            {hasMore ? <span className="ml-auto text-xs text-text-muted">More</span> : null}
          </Link>
        </div>
      </div>
    </details>
  );
}
