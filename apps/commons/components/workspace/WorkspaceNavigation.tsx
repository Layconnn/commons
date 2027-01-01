"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { ChannelsNav } from "@/components/channel/ChannelsNav";
import { AppIcon, type AppIconName } from "@/components/common/AppIcon";
import { DirectMessagesNav } from "@/components/direct/DirectMessagesNav";
import { CatchUpButton } from "@/components/intelligence/catch-up/CatchUpButton";
import { useAiState } from "@/components/intelligence/useAiState";
import { GuestNavigation } from "@/components/guests/GuestNavigation";
import { NotificationDropdown } from "@/components/notification/NotificationDropdown";
import { PagesNav } from "@/components/pages/PagesNav";
import { SavedViewsNav } from "@/components/saved-views/SavedViewsNav";
import { workspaceInitials } from "@/lib/workspace-identity";
import { useUiStore } from "@/stores/ui.store";

type NavItem = { label: string; href: string; icon: AppIconName; active: boolean };
type WorkspaceLink = { workspaceId: string; name: string; guest?: boolean };

// The forest sidebar's navigation (dashboard redesign PRD, FR-3): Home, Inbox
// and Saved; the current workspace's pages; the member's workspaces.
const rowClasses = (active: boolean, collapsed: boolean) =>
  `flex min-h-[34px] items-center gap-2.5 rounded-lg px-2.5 text-[0.8125rem] transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-sidebar-live ${collapsed ? "justify-center" : ""} ${active ? "bg-sidebar-active font-medium text-sidebar-text-strong" : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-text-strong"}`;

function NavLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate?: () => void }) {
  return (
    <Link
      href={item.href}
      aria-label={collapsed ? item.label : undefined}
      aria-current={item.active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      onClick={onNavigate}
      className={rowClasses(item.active, collapsed)}
    >
      <AppIcon name={item.icon} />
      {!collapsed ? <span className="truncate">{item.label}</span> : null}
    </Link>
  );
}

export function SidebarSectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="mb-1.5 truncate px-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-sidebar-muted">{children}</p>;
}

export function WorkspaceNavigation({
  workspaceId,
  workspaceName,
  workspaces = [],
  guest: knownGuest = false,
  collapsed = false,
  onNavigate,
}: {
  workspaceId?: string;
  workspaceName?: string;
  workspaces?: WorkspaceLink[];
  // The shell knows the viewer is a guest here.
  guest?: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const setCreateWorkspaceOpen = useUiStore((state) => state.setCreateWorkspaceOpen);
  const pathname = usePathname();
  // Intelligence (H6 FR-4): AI entry points are absent when the member hides them.
  // A guest sees only what is shared with them (H7 F4.3).
  const guest = knownGuest || Boolean(workspaceId && workspaces.some((workspace) => workspace.workspaceId === workspaceId && workspace.guest));
  const aiHidden = useAiState(guest ? undefined : workspaceId).data?.state === "hidden";
  const primary: NavItem[] = [
    { label: "Home", href: "/workspace", icon: "home", active: pathname === "/workspace" },
    { label: "Saved", href: "/saved", icon: "saved", active: pathname.startsWith("/saved") },
  ];
  const workspaceItems: NavItem[] = workspaceId ? [
    { label: "Overview", href: `/workspace/${workspaceId}`, icon: "overview", active: pathname === `/workspace/${workspaceId}` },
    { label: "Discussions", href: `/workspace/${workspaceId}/discussions`, icon: "discussions", active: pathname.startsWith(`/workspace/${workspaceId}/discussions`) },
    { label: "Decisions", href: `/workspace/${workspaceId}/decisions`, icon: "decisions", active: pathname.startsWith(`/workspace/${workspaceId}/decisions`) },
    { label: "Members", href: `/workspace/${workspaceId}/members`, icon: "members", active: pathname.startsWith(`/workspace/${workspaceId}/members`) },
    { label: "Settings", href: `/workspace/${workspaceId}/settings`, icon: "settings", active: pathname.startsWith(`/workspace/${workspaceId}/settings`) },
  ] : [];

  return (
    <div className="flex flex-col gap-5">
      <nav aria-label="Primary navigation" className="flex flex-col gap-0.5">
        <NavLink item={primary[0]!} collapsed={collapsed} onNavigate={onNavigate} />
        <NotificationDropdown variant="sidebar" collapsed={collapsed} />
        <NavLink item={primary[1]!} collapsed={collapsed} onNavigate={onNavigate} />
        {/* H3 slots (global items): real-time rows replace their own placeholder with one line. */}
        <NavLink item={{ label: "Scheduled", href: "/scheduled", icon: "clock", active: pathname.startsWith("/scheduled") }} collapsed={collapsed} onNavigate={onNavigate} />
        {/* /H3 slots */}
        {/* H4 slots (global items): knowledge rows replace their own placeholder with one line. */}
        <NavLink item={{ label: "My action items", href: "/action-items", icon: "check", active: pathname.startsWith("/action-items") }} collapsed={collapsed} onNavigate={onNavigate} />
        {/* /H4 slots */}
        {/* H5 slots (global items): work rows replace their own placeholder with one line. */}
        <NavLink item={{ label: "My tasks", href: "/my-tasks", icon: "my-tasks", active: pathname.startsWith("/my-tasks") }} collapsed={collapsed} onNavigate={onNavigate} />
        <NavLink item={{ label: "Why is this here?", href: "/why", icon: "why", active: pathname.startsWith("/why") }} collapsed={collapsed} onNavigate={onNavigate} />
        {/* /H5 slots */}
      </nav>
      {/* H7 slots (guest navigation): row 4 fills GuestNavigation's body. */}
      {guest && workspaceId ? <GuestNavigation workspaceId={workspaceId} workspaceName={workspaceName} collapsed={collapsed} onNavigate={onNavigate} /> : null}
      {/* /H7 slots */}
      {workspaceItems.length && !guest ? (
        <div>
          {!collapsed ? <SidebarSectionLabel>{workspaceName ?? "Workspace"}</SidebarSectionLabel> : null}
          <nav aria-label="Workspace navigation" className="flex flex-col gap-0.5">
            {workspaceItems.map((item) => <NavLink key={item.href} item={item} collapsed={collapsed} onNavigate={onNavigate} />)}
            {/* H5 slots (workspace sections): work rows replace their own placeholder with one line. */}
            <NavLink item={{ label: "Tasks", href: `/workspace/${workspaceId}/tasks`, icon: "tasks", active: pathname.startsWith(`/workspace/${workspaceId}/tasks`) }} collapsed={collapsed} onNavigate={onNavigate} />
            {workspaceId ? <NavLink item={{ label: "Projects", href: `/workspace/${workspaceId}/projects`, icon: "projects", active: pathname.startsWith(`/workspace/${workspaceId}/projects`) }} collapsed={collapsed} onNavigate={onNavigate} /> : null}
            <NavLink item={{ label: "Cycles", href: `/workspace/${workspaceId}/cycles`, icon: "cycles", active: pathname.startsWith(`/workspace/${workspaceId}/cycles`) }} collapsed={collapsed} onNavigate={onNavigate} />
            {workspaceId ? <NavLink item={{ label: "Automations", href: `/workspace/${workspaceId}/automations`, icon: "automations", active: pathname.startsWith(`/workspace/${workspaceId}/automations`) }} collapsed={collapsed} onNavigate={onNavigate} /> : null}
            {/* /H5 slots */}
            {/* H6 slots (workspace sections): intelligence rows replace their own placeholder with one line. */}
            {workspaceId && !aiHidden ? <NavLink item={{ label: "Ask", href: `/workspace/${workspaceId}/ask`, icon: "ask", active: pathname.startsWith(`/workspace/${workspaceId}/ask`) }} collapsed={collapsed} onNavigate={onNavigate} /> : null}
            {workspaceId ? <CatchUpButton workspaceId={workspaceId} collapsed={collapsed} onNavigate={onNavigate} /> : null}
            {/* /H6 slots */}
            {/* H7 slots (workspace sections): enterprise rows replace their own placeholder with one line. */}
            {workspaceId ? <NavLink item={{ label: "Teams", href: `/workspace/${workspaceId}/teams`, icon: "members", active: pathname.startsWith(`/workspace/${workspaceId}/teams`) }} collapsed={collapsed} onNavigate={onNavigate} /> : null}
            {/* /H7 slots */}
          </nav>
        </div>
      ) : null}
      {!guest ? <>
      {/* H4 slots (workspace sections): knowledge rows replace their own placeholder with one line. */}
      <PagesNav key={workspaceId ?? "none"} workspaceId={workspaceId} collapsed={collapsed} onNavigate={onNavigate} />
      {/* /H4 slots */}
      {/* H3 slots (workspace sections): real-time rows replace their own placeholder with one line. */}
      <ChannelsNav workspaceId={workspaceId} collapsed={collapsed} onNavigate={onNavigate} />
      <DirectMessagesNav workspaceId={workspaceId} collapsed={collapsed} onNavigate={onNavigate} />
      {/* /H3 slots */}
      {/* H2 sections (sidebar): signature depth rows replace their own placeholder with one line. */}
      <SavedViewsNav workspaceId={workspaceId} collapsed={collapsed} onNavigate={onNavigate} />
      {/* /H2 sections */}
      </> : null}
      {!collapsed ? (
        <div>
          <SidebarSectionLabel>Your workspaces</SidebarSectionLabel>
          <nav aria-label="Your workspaces" className="flex flex-col gap-0.5">
            {workspaces.slice(0, 6).map((workspace) => (
              <Link
                key={workspace.workspaceId}
                href={`/workspace/${workspace.workspaceId}`}
                aria-current={workspace.workspaceId === workspaceId ? "true" : undefined}
                onClick={onNavigate}
                className={rowClasses(false, false)}
              >
                <span aria-hidden="true" className="grid size-[18px] shrink-0 place-items-center rounded-[5px] bg-editorial-cream text-[9px] font-bold text-brand-primary">{workspaceInitials(workspace.name)}</span>
                <span className="truncate">{workspace.name}</span>
              </Link>
            ))}
            <button type="button" onClick={() => { onNavigate?.(); setCreateWorkspaceOpen(true); }} className={`${rowClasses(false, false)} w-full text-left text-sidebar-muted`}>
              <AppIcon name="plus" />
              <span className="truncate">Create workspace</span>
            </button>
          </nav>
        </div>
      ) : (
        <button type="button" aria-label="Create a workspace" title="Create a workspace" onClick={() => setCreateWorkspaceOpen(true)} className={rowClasses(false, true)}>
          <AppIcon name="plus" />
        </button>
      )}
    </div>
  );
}
