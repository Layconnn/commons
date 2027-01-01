"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { History } from "lucide-react";

// Catch me up in the workspace navigation (H6 FRD, F3.1, FR-24). A plain
// link: What changed needs no AI, so it shows whatever the AI state. Styled
// as the sidebar's other rows (WorkspaceNavigation).
const rowClasses = (active: boolean, collapsed: boolean) =>
  `flex min-h-[34px] items-center gap-2.5 rounded-lg px-2.5 text-[0.8125rem] transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-sidebar-live ${collapsed ? "justify-center" : ""} ${active ? "bg-sidebar-active font-medium text-sidebar-text-strong" : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-text-strong"}`;

export function CatchUpButton({ workspaceId, collapsed = false, onNavigate }: { workspaceId: string; collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const href = `/workspace/${workspaceId}/catch-up`;
  const active = pathname.startsWith(href);
  return (
    <Link
      href={href}
      aria-label={collapsed ? "Catch me up" : undefined}
      aria-current={active ? "page" : undefined}
      title={collapsed ? "Catch me up" : undefined}
      onClick={onNavigate}
      className={rowClasses(active, collapsed)}
    >
      <History aria-hidden="true" className="size-4" strokeWidth={1.7} />
      {!collapsed ? <span className="truncate">Catch me up</span> : null}
    </Link>
  );
}
