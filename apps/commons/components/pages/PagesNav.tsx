"use client";

import { FileText, Library, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useState } from "react";

import type { PageTreeNode } from "@repo/validators/page";
import { usePageActions, usePageTree } from "@/hooks/usePage";
import { EMPTY_COPY } from "@/lib/pages/labels";

import { MoveDialog, type MovablePage } from "./MoveDialog";
import { NewPageMenu } from "./NewPageMenu";
import { PageTree, type TreeMove } from "./PageTree";
import { pageError } from "./pageUI";

// The sidebar's Pages and Private sections (knowledge FRD, F1, F2, FR-2):
// the workspace's page tree and the member's own private pages, each with
// "New page" (+), "All pages" for the browser, and expand state remembered
// per device. Live: page.changed refetches the tree and lazily loaded
// children. Hidden while the sidebar is collapsed to icons, apart from one
// icon for the pages browser. Mounted with the workspace id as its key, so
// switching workspaces starts from that workspace's expand state.
export type PagesNavProps = { workspaceId?: string; collapsed?: boolean; onNavigate?: () => void };

const EXPANDED_KEY = (workspaceId: string) => `commons.pages.expanded.${workspaceId}`;
const EXPANDED_LIMIT = 200;

function readExpanded(workspaceId: string): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(EXPANDED_KEY(workspaceId)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && /^c[a-z0-9]{20,32}$/.test(id)).slice(0, EXPANDED_LIMIT) : [];
  } catch {
    return [];
  }
}

function writeExpanded(workspaceId: string, ids: string[]) {
  try {
    window.localStorage.setItem(EXPANDED_KEY(workspaceId), JSON.stringify(ids.slice(-EXPANDED_LIMIT)));
  } catch {
    // Storage can be unavailable (private windows); expand state is a convenience.
  }
}

const headingClasses = "m-0 truncate px-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-sidebar-muted";
const addButton = "grid size-7 shrink-0 place-items-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-text-strong focus-visible:outline-2 focus-visible:outline-sidebar-live";
const linkRow = (active: boolean) => `flex min-h-[32px] items-center gap-2 rounded-lg px-2.5 text-[0.8125rem] transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-sidebar-live ${active ? "bg-sidebar-active font-medium text-sidebar-text-strong" : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-text-strong"}`;

export function PagesNav({ workspaceId, collapsed = false, onNavigate }: PagesNavProps) {
  const pathname = usePathname();
  const shown = workspaceId && !collapsed ? workspaceId : undefined;
  // The expanded pages at mount go into the tree query; later expansions load lazily.
  const [initialExpanded] = useState(() => (typeof window === "undefined" || !workspaceId ? [] : readExpanded(workspaceId)));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(initialExpanded));
  const tree = usePageTree(shown, initialExpanded);
  const actions = usePageActions();
  const [moving, setMoving] = useState<MovablePage | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const base = workspaceId ? `/workspace/${workspaceId}/pages` : "";
  const activePageId = workspaceId ? pathname.match(new RegExp(`^/workspace/${workspaceId}/pages/([^/?#]+)`))?.[1] ?? null : null;

  const onToggle = useCallback((pageId: string, open: boolean) => {
    if (!workspaceId) return;
    setExpanded((current) => {
      const next = new Set(current);
      if (open) next.add(pageId); else next.delete(pageId);
      writeExpanded(workspaceId, [...next]);
      return next;
    });
  }, [workspaceId]);

  const onMove = (move: TreeMove) => {
    setStatus(null);
    actions.move.mutate(move, {
      onSuccess: () => {
        if (move.parentId && !move.afterId && !move.beforeId) onToggle(move.parentId, true);
        setStatus("Moved.");
      },
    });
  };
  const onTrash = (node: PageTreeNode) => {
    setStatus(null);
    actions.trash.mutate({ pageId: node.id }, { onSuccess: () => setStatus("Moved to the trash. Restore it from Trash in All pages.") });
  };
  const onMoveTo = (node: PageTreeNode) => {
    if (workspaceId) setMoving({ id: node.id, workspaceId, title: node.title, access: node.access, parentId: node.parentId });
  };

  if (!workspaceId) return null;
  if (collapsed) {
    return <Link href={base} aria-label="Pages" title="Pages" onClick={onNavigate} className={`${linkRow(pathname.startsWith(base))} justify-center`}>
      <FileText aria-hidden="true" className="size-4" strokeWidth={1.8} />
    </Link>;
  }
  // Access problems show on the page itself; the section stays out of the way.
  if (tree.error && !tree.data) return null;
  const error = pageError(actions.move.error ?? actions.trash.error, "Could not change the page. Please try again.");
  const shared = { workspaceId, activePageId, expanded, onToggle, onMove, onMoveTo, onTrash, onNavigate };
  const loading = tree.isLoading && !tree.data;

  return <div className="flex flex-col gap-4">
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2 pr-1">
        <p id="pages-heading" className={headingClasses}>Pages</p>
        <NewPageMenu workspaceId={workspaceId} trigger={<button type="button" aria-label="New page" title="New page" className={addButton}><Plus size={15} aria-hidden="true" /></button>} />
      </div>
      {loading ? <div role="status" aria-label="Loading pages" className="space-y-1 px-1">
        {[1, 2, 3].map((row) => <span key={row} aria-hidden="true" className="block h-[30px] animate-pulse rounded-lg bg-sidebar-hover" />)}
      </div> : null}
      <nav aria-labelledby="pages-heading" className="flex min-w-0 flex-col gap-px">
        {tree.data?.workspace.length ? <PageTree {...shared} label="Pages" nodes={tree.data.workspace} /> : null}
        {tree.data && !tree.data.workspace.length ? <p className="px-2.5 pb-1 text-xs leading-5 text-sidebar-muted">{EMPTY_COPY.pages}</p> : null}
        <Link href={base} onClick={onNavigate} aria-current={pathname === base ? "page" : undefined} className={linkRow(pathname === base)}>
          <Library aria-hidden="true" className="size-4 shrink-0 opacity-80" strokeWidth={1.8} />
          <span className="truncate">All pages</span>
        </Link>
      </nav>
    </div>
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2 pr-1">
        <p id="private-pages-heading" className={headingClasses}>Private</p>
        <NewPageMenu workspaceId={workspaceId} private trigger={<button type="button" aria-label="New private page" title="New private page" className={addButton}><Plus size={15} aria-hidden="true" /></button>} />
      </div>
      {tree.data?.private.length ? <nav aria-labelledby="private-pages-heading"><PageTree {...shared} label="Private pages" nodes={tree.data.private} /></nav> : null}
      {tree.data && !tree.data.private.length ? <p className="px-2.5 text-xs leading-5 text-sidebar-muted">Pages only you can see.</p> : null}
    </div>
    {error ? <p role="alert" className="px-2.5 text-xs leading-5 text-sidebar-text-strong">{error}</p> : null}
    <p role="status" className="sr-only">{status}</p>
    {moving ? <MoveDialog page={moving} onClose={() => setMoving(null)} onMoved={() => setStatus("Moved.")} /> : null}
  </div>;
}
