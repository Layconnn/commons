"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Activity, GitFork, List, Rows3 } from "lucide-react";
import type { ReactNode } from "react";
import type { SavedViewPage } from "@repo/validators/saved-view";

import { pagePath, parseFilters, serializeFilters } from "@/lib/decision-filters";

export type DecisionsView = "list" | "timeline" | "graph" | "health";

const VIEWS: ReadonlyArray<{ key: DecisionsView; label: string; icon: ReactNode; page: SavedViewPage | null }> = [
  { key: "list", label: "List", icon: <List size={15} aria-hidden="true" />, page: "DECISIONS" },
  { key: "timeline", label: "Timeline", icon: <Rows3 size={15} aria-hidden="true" />, page: "TIMELINE" },
  { key: "graph", label: "Graph", icon: <GitFork size={15} aria-hidden="true" />, page: "GRAPH" },
  { key: "health", label: "Health", icon: <Activity size={15} aria-hidden="true" />, page: null },
];

// The page a layout segment belongs to: a record opens from the list.
export function viewOf(segment: string | null): DecisionsView {
  return segment === "timeline" || segment === "graph" || segment === "health" ? segment : "list";
}

// Decisions sub-navigation (signature depth TDD, Client; FRD F10 to F12):
// List, Timeline, Graph and Health, as tabs under the top bar. Filters the
// next view also offers come along, so a slice stays a slice.
export function DecisionsNav({ workspaceId, current }: { workspaceId: string; current: DecisionsView }) {
  const params = useSearchParams();
  const fromPage = VIEWS.find((view) => view.key === current)?.page ?? "DECISIONS";
  const { filters } = parseFilters(params.toString(), fromPage);
  const href = (page: SavedViewPage | null) => {
    if (!page) return `/workspace/${workspaceId}/decisions/health`;
    const query = serializeFilters(filters, page);
    return query ? `${pagePath(workspaceId, page)}?${query}` : pagePath(workspaceId, page);
  };
  return <nav aria-label="Decision views" className="canopy-rise -mt-1 mb-7 border-b border-border">
    <ul className="-mb-px flex min-w-0 gap-1 overflow-x-auto">
      {VIEWS.map((view) => {
        const active = view.key === current;
        return <li key={view.key} className="shrink-0">
          <Link
            href={href(view.page)}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-10 items-center gap-2 border-b-2 px-3 text-sm pointer-coarse:min-h-11 transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring ${active ? "border-brand-link font-semibold text-text-primary" : "border-transparent text-text-secondary hover:border-border hover:text-text-primary"}`}
          >
            {view.icon}{view.label}
          </Link>
        </li>;
      })}
    </ul>
  </nav>;
}
