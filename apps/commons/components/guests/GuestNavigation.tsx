"use client";

import { FolderOpen, Hash } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useSharedWithMe } from "@/hooks/useGuests";
import { unreadBadge, unreadCountLabel } from "@/lib/realtime/labels";

// A guest's navigation in a workspace (H7 F4.3): Shared with you, their
// channels and nothing else. WorkspaceNavigation shows it in place of the
// workspace sections when the viewer is a guest.
export function GuestNavigation({ workspaceId, workspaceName, collapsed, onNavigate }: {
  workspaceId: string;
  workspaceName?: string;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const channels = useSharedWithMe(workspaceId).data?.channels ?? [];
  const row = (href: string, icon: ReactNode, label: string, unread = 0) => {
    const active = pathname === href;
    return <Link key={href} href={href} aria-current={active ? "page" : undefined} aria-label={collapsed ? label : undefined} title={collapsed ? label : undefined} onClick={onNavigate}
      className={`flex min-h-[34px] min-w-0 items-center gap-2.5 rounded-sm px-2.5 text-sm transition-colors duration-150 ease-out focus-visible:outline-[3px] focus-visible:outline-sidebar-live pointer-coarse:min-h-11 ${collapsed ? "justify-center" : ""} ${active ? "bg-sidebar-active font-semibold text-sidebar-text-strong" : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-text-strong"} ${unread ? "font-semibold text-sidebar-text-strong" : ""}`}>
      {icon}
      {collapsed ? null : <><span className="min-w-0 truncate">{label}</span>
        {unread ? <><span className="sr-only">, {unreadCountLabel(unread)}</span><span aria-hidden="true" className="ml-auto shrink-0 rounded-full bg-attention px-[7px] py-px text-[11px] font-semibold text-on-attention">{unreadBadge(unread)}</span></> : null}</>}
    </Link>;
  };
  return <div>
    {collapsed ? null : <p className="type-canopy-label mb-1.5 truncate px-2.5 !text-sidebar-muted">{workspaceName ?? "Workspace"}</p>}
    <nav aria-label="Guest navigation" className="flex flex-col gap-0.5">
      {row(`/workspace/${workspaceId}/shared`, <FolderOpen aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.8} />, "Shared with you")}
      {collapsed ? null : channels.map((channel) => row(`/workspace/${workspaceId}/c/${channel.id}`, <Hash aria-hidden="true" className="size-4 shrink-0 opacity-80" strokeWidth={1.8} />, channel.name, channel.unread))}
    </nav>
  </div>;
}
