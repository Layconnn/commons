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
import { railIcon, railLabel, railRow } from "@/components/shell/rail";
import { RailMore } from "@/components/shell/RailMore";
import { useUiStore } from "@/stores/ui.store";

type NavItem = { label: string; href: string; icon: AppIconName; active: boolean };
type WorkspaceLink = { workspaceId: string; name: string; guest?: boolean };

// The side menu's navigation (arch redesign FRD, FR-22, FR-23 and "Every entry
// in today's rail"): what is yours, the current workspace's pages under its
// name, then its page tree, channels, messages and views, your workspaces, and
// at the end what runs the workspace. Each row has its icon, which
// stands alone while the menu is collapsed.
function NavLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate?: () => void }) {
  return (
    <Link
      href={item.href}
      aria-label={collapsed ? item.label : undefined}
      aria-current={item.active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      onClick={onNavigate}
      className={railRow({ active: item.active, collapsed })}
    >
      <AppIcon name={item.icon} className={collapsed ? undefined : railIcon} />
      {collapsed ? null : <span className="truncate">{item.label}</span>}
    </Link>
  );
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
  const home = workspaceId ? `/workspace/${workspaceId}` : "";
  const mine = (label: string, href: string, icon: AppIconName): NavItem => ({ label, href, icon, active: pathname.startsWith(href) });
  const section = (label: string, path: string, icon: AppIconName) => mine(label, `${home}/${path}`, icon);
  const links = (items: NavItem[]) => items.map((item) => <NavLink key={item.href} item={item} collapsed={collapsed} onNavigate={onNavigate} />);

  const first = [
    mine("My tasks", "/my-tasks", "my-tasks"),
    mine("My action items", "/action-items", "check"),
    mine("Saved", "/saved", "saved"),
  ];
  const firstMore = [mine("Scheduled", "/scheduled", "clock"), mine("Why is this here?", "/why", "why")];
  const workspaceItems = [
    section("Discussions", "discussions", "discussions"),
    section("Decisions", "decisions", "decisions"),
    section("Projects", "projects", "projects"),
    section("Tasks", "tasks", "tasks"),
  ];
  // Catch me up needs no AI, so it stays when Ask goes.
  const workspaceMore = [
    section("Cycles", "cycles", "cycles"),
    section("Automations", "automations", "automations"),
    ...(aiHidden ? [] : [section("Ask", "ask", "ask")]),
  ];
  const onOverview = pathname === home;
  const overviewLabel = workspaceName ?? "Workspace";

  return (
    // Where there is the height, Members, Teams and Settings stay at the foot and
    // the rest scrolls above them. On a short screen the whole menu scrolls.
    <div className="flex min-h-full flex-col [@media(min-height:780px)]:h-full">
      <div className="relative flex flex-col [scrollbar-width:none] [@media(min-height:780px)]:min-h-0 [@media(min-height:780px)]:flex-1 [@media(min-height:780px)]:overflow-y-auto">
      <nav aria-label="Primary navigation" className="flex flex-col">
        <NavLink item={{ label: "Home", href: "/workspace", icon: "home", active: pathname === "/workspace" }} collapsed={collapsed} onNavigate={onNavigate} />
        <NotificationDropdown variant="sidebar" collapsed={collapsed} />
        {links(first)}
        <RailMore group="mine" of="of your pages" active={firstMore.some((item) => item.active)} collapsed={collapsed}>{links(firstMore)}</RailMore>
      </nav>
      {/* H7 slots (guest navigation): row 4 fills GuestNavigation's body. */}
      {guest && workspaceId ? <GuestNavigation workspaceId={workspaceId} workspaceName={workspaceName} collapsed={collapsed} onNavigate={onNavigate} /> : null}
      {/* /H7 slots */}
      {workspaceId && !guest ? (
        <nav aria-label="Workspace navigation" className={`flex flex-col ${collapsed ? "pt-5" : "pt-3"}`}>
          {/* The workspace's name heads its group and opens its overview. */}
          {collapsed
            ? <NavLink item={{ label: "Overview", href: home, icon: "overview", active: onOverview }} collapsed onNavigate={onNavigate} />
            : <Link href={home} aria-current={onOverview ? "page" : undefined} onClick={onNavigate}
              className={`${railRow({ active: onOverview })} ${onOverview ? "" : "!min-h-[35px] !text-[0.875rem] !text-sidebar-muted pt-0.5 pointer-coarse:!min-h-11"}`}>
              <AppIcon name="overview" className={railIcon} /><span className="truncate">{overviewLabel}</span><span className="sr-only"> overview</span>
            </Link>}
          {links(workspaceItems)}
          <RailMore group="workspace" of={`in ${overviewLabel}`} active={[...workspaceMore, section("", "catch-up", "clock")].some((item) => item.active)} collapsed={collapsed}>
            {links(workspaceMore)}
            <CatchUpButton workspaceId={workspaceId} collapsed={collapsed} onNavigate={onNavigate} />
          </RailMore>
        </nav>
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
          <p className={railLabel}>Your workspaces</p>
          <nav aria-label="Your workspaces" className="flex flex-col">
            {workspaces.slice(0, 6).map((workspace) => (
              <Link
                key={workspace.workspaceId}
                href={`/workspace/${workspace.workspaceId}`}
                aria-current={workspace.workspaceId === workspaceId ? "true" : undefined}
                onClick={onNavigate}
                className={railRow({ strong: workspace.workspaceId === workspaceId })}
              >
                <AppIcon name="workspaces" className={railIcon} /><span className="truncate">{workspace.name}</span>
              </Link>
            ))}
            <button type="button" onClick={() => { onNavigate?.(); setCreateWorkspaceOpen(true); }} className={railRow()}>
              <AppIcon name="plus" className={railIcon} /><span className="truncate">Create workspace</span>
            </button>
          </nav>
        </div>
      ) : (
        <button type="button" aria-label="Create a workspace" title="Create a workspace" onClick={() => setCreateWorkspaceOpen(true)} className={railRow({ collapsed: true })}>
          <AppIcon name="plus" />
        </button>
      )}
      </div>
      {workspaceId && !guest ? (
        <nav aria-label="Manage workspace" className="mt-auto flex shrink-0 flex-col pt-6">
          {links([section("Members", "members", "members"), section("Teams", "teams", "teams"), section("Settings", "settings", "settings")])}
        </nav>
      ) : null}
    </div>
  );
}
