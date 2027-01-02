"use client";

import { FolderOpen, Hash } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { railCount, railIcon, railLabel, railRow } from "@/components/shell/rail";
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
      className={railRow({ active, collapsed, strong: unread > 0 })}>
      {icon}{collapsed ? null : <><span className="min-w-0 truncate">{label}</span>
        {unread ? <><span className="sr-only">, {unreadCountLabel(unread)}</span><span aria-hidden="true" className={railCount}>{unreadBadge(unread)}</span></> : null}</>}
    </Link>;
  };
  return <div className={collapsed ? "pt-5" : undefined}>
    {collapsed ? null : <p className={railLabel}>{workspaceName ?? "Workspace"}</p>}
    <nav aria-label="Guest navigation" className="flex flex-col">
      {row(`/workspace/${workspaceId}/shared`, <FolderOpen aria-hidden="true" className={railIcon} strokeWidth={1.8} />, "Shared with you")}
      {collapsed ? null : channels.map((channel) => row(`/workspace/${workspaceId}/c/${channel.id}`, <Hash aria-hidden="true" className={railIcon} strokeWidth={1.8} />, channel.name, channel.unread))}
    </nav>
  </div>;
}
