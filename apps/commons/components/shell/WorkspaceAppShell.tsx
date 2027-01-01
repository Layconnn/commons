"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { LiveProvider, LiveStatusNote } from "@/components/live/LiveProvider";
import { PresenceProvider } from "@/components/presence/PresenceProvider";
import { PreferencesSync } from "@/components/settings/PreferencesSync";
import { ServiceWorkerRegistrar } from "@/components/pwa/ServiceWorkerRegistrar";
import { AccountMenu } from "@/components/shell/AccountMenu";
import { AppIcon } from "@/components/common/AppIcon";
import { LogoMark } from "@/components/brand/LogoMark";
import { LoadingState } from "@/components/common/StateNotice";
import { GuestDirectoryProvider } from "@/components/guests/GuestDirectoryProvider";
import { guestMayOpen } from "@/components/guests/guestRoutes";
import { WorkspaceSwitcher } from "@/components/shell/WorkspaceSwitcher";
import { CommandPalette, ShortcutsSheet, useCommandShortcuts } from "@/components/command/CommandPalette";
import { CreateWorkspaceDialog } from "@/components/workspace/CreateWorkspaceDialog";
import { railRowButton, railWaiting } from "@/components/shell/rail";
import { pageName, ShellBreadcrumb } from "@/components/shell/ShellBreadcrumb";
import { TopBarSlotProvider, useTopBarSlot } from "@/components/shell/TopBarActions";
import { isMacPlatform } from "@/components/command/commandItems";
import { NotificationDropdown } from "@/components/notification/NotificationDropdown";
import { TwoStepGate } from "@/components/two-step/TwoStepGate";
import { WorkspaceNavigation } from "@/components/workspace/WorkspaceNavigation";
import { useAuth } from "@/hooks/useAuth";
import { SmoothScroll } from "@/components/common/SmoothScroll";
import { useSharedWithMe } from "@/hooks/useGuests";
import { useWorkspaceDetail, useWorkspaceSwitcherList } from "@/hooks/useWorkspace";
import { useUiStore } from "@/stores/ui.store";

type WorkspaceItems = NonNullable<ReturnType<typeof useWorkspaceSwitcherList>["data"]>["pages"][number]["items"];

function currentWorkspaceId(pathname: string) {
  return pathname.match(/^\/workspace\/([^/]+)/)?.[1];
}

function SidebarContent({
  collapsed,
  onNavigate,
  pathname,
  workspaceId,
  workspaceName,
  workspaces,
  workspacesLoading,
  workspacesError,
  onRetryWorkspaces,
  hasMoreWorkspaces,
  loadingMoreWorkspaces,
  onLoadMoreWorkspaces,
  user,
  onToggle,
  close,
  guest = false,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
  pathname: string;
  workspaceId?: string;
  workspaceName?: string;
  workspaces: WorkspaceItems;
  workspacesLoading: boolean;
  workspacesError: boolean;
  onRetryWorkspaces: () => void;
  hasMoreWorkspaces: boolean;
  loadingMoreWorkspaces: boolean;
  onLoadMoreWorkspaces: () => void;
  user: NonNullable<ReturnType<typeof useAuth>["user"]>;
  onToggle?: () => void;
  /** The drawer's close button, beside the workspace. */
  close?: ReactNode;
  guest?: boolean;
}) {
  const setCommandPaletteOpen = useUiStore((state) => state.setCommandPaletteOpen);
  return (
    <div className="flex h-full min-h-0 flex-col px-3.5 pb-[17px] pt-5">
      <span className="sr-only">Commons</span>
      <div className="mb-3 flex shrink-0 items-center gap-1">
        <div className="min-w-0 flex-1"><WorkspaceSwitcher
          pathname={pathname}
          currentId={workspaceId}
          currentWorkspace={workspaceName ? { name: workspaceName } : undefined}
          workspaces={workspaces}
          isLoading={workspacesLoading}
          hasError={workspacesError}
          onRetry={onRetryWorkspaces}
          hasMore={hasMoreWorkspaces}
          isFetchingMore={loadingMoreWorkspaces}
          onLoadMore={onLoadMoreWorkspaces}
          collapsed={collapsed}
          onNavigate={onNavigate}
        /></div>
        {close}
      </div>

      <button
        type="button"
        onClick={() => { onNavigate?.(); setCommandPaletteOpen(true); }}
        aria-keyshortcuts="Control+K Meta+K"
        aria-label={collapsed ? "Search or ask why" : undefined}
        title={collapsed ? "Search or ask why" : undefined}
        className={`mb-3.5 flex min-h-[42px] shrink-0 items-center justify-between gap-2 rounded-sm border border-sidebar-field-line bg-sidebar-field text-left text-[0.96875rem] leading-normal text-sidebar-field-text transition-colors duration-150 ease-out hover:text-sidebar-text-strong pointer-coarse:min-h-11 ${collapsed ? "justify-center" : "px-3.5"}`}
      >
        {collapsed ? <AppIcon name="search" /> : <>
          <span className="truncate">Search or ask why</span>
          {close ? null : <kbd suppressHydrationWarning className="pointer-coarse:hidden shrink-0 [font-family:inherit] text-[0.84375rem]">{isMacPlatform() ? "⌘K" : "Ctrl K"}</kbd>}
        </>}
      </button>

      {/* As wide as the menu, so the current page's row can run into the page. A
          scrollbar would come between the two; the wheel, touch and the
          keyboard scroll it, and the line below shows where it ends.
          Positioned, so its hidden labels scroll in it and do not lengthen the page. */}
      <div className="relative -mx-3.5 min-h-0 flex-1 overflow-y-auto pl-3.5 [scrollbar-width:none]">
        <WorkspaceNavigation workspaceId={workspaceId} workspaceName={workspaceName} workspaces={workspaces} guest={guest} collapsed={collapsed} onNavigate={onNavigate} />
      </div>

      <div className={`mt-3.5 flex shrink-0 gap-1 border-sidebar-field-line pt-[11px] ${collapsed ? "flex-col border-t" : "relative items-center before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-sidebar-field-line"}`}>
        <div className="min-w-0 flex-1"><AccountMenu user={user} collapsed={collapsed} /></div>
        {onToggle ? (
          <button type="button" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} className={`${railRowButton()} !size-9 ${collapsed ? "self-center" : ""}`} onClick={onToggle}>
            <AppIcon name={collapsed ? "panel-open" : "panel"} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function WorkspaceAppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const workspaceId = currentWorkspaceId(pathname);
  const { user } = useAuth();
  const workspacesQuery = useWorkspaceSwitcherList(Boolean(user));
  const workspaceDetail = useWorkspaceDetail(workspaceId ?? "", Boolean(user && workspaceId));
  // The workspace requires two-step sign-in and this person has none (H7
  // FR-82). Its own answer counts; before that, the list they came from.
  const refusedForTwoStep = workspaceDetail.error?.data?.twoStep ?? null;
  const listed = workspacesQuery.data?.pages.flatMap((page) => page.items).find((item) => item.workspaceId === workspaceId);
  const needsTwoStep = Boolean(workspaceId) && (refusedForTwoStep?.workspaceId === workspaceId || (!workspaceDetail.data && !workspaceDetail.error && Boolean(listed?.twoStepNeeded)));
  // Setting it up opens the workspace at once; the page for it stays until
  // its recovery codes are saved.
  const [settingUp, setSettingUp] = useState<{ id: string; name: string } | null>(null);
  const held = needsTwoStep ? { id: workspaceId!, name: refusedForTwoStep?.name ?? listed?.name ?? "This workspace" }
    : settingUp && settingUp.id === workspaceId ? settingUp : null;
  const denied = !held && ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(workspaceDetail.error?.data?.code ?? "");
  // The workspace is closed to a guest except for what is shared with them
  // (H7 FR-20), so a refusal is asked about once more before it is one.
  const shared = useSharedWithMe(workspaceId, Boolean(user && denied));
  const isGuest = denied && Boolean(shared.data);
  const checkingGuest = denied && shared.isLoading;
  const workspaceUnavailable = denied && !isGuest && !checkingGuest;
  // A page a guest may open stays mounted while they are asked about: taking
  // it away and back would lose what was typed or sent in it.
  const offLimits = (isGuest || checkingGuest) && !guestMayOpen(pathname);
  const router = useRouter();
  useEffect(() => {
    if (isGuest && offLimits && workspaceId) router.replace(`/workspace/${workspaceId}/shared`);
  }, [isGuest, offLimits, workspaceId, router]);
  const visibleWorkspaceId = workspaceUnavailable || held ? undefined : workspaceId;
  const workspaces = (workspacesQuery.data?.pages.flatMap((page) => page.items) ?? [])
    .filter((item) => !workspaceUnavailable || item.workspaceId !== workspaceId);
  const selectedWorkspace = workspaces.find((item) => item.workspaceId === visibleWorkspaceId);
  const workspaceName = held?.name ?? selectedWorkspace?.name ?? (workspaceUnavailable ? undefined : isGuest ? shared.data?.workspace.name : workspaceDetail.data?.name);
  // The workspace this page last showed, so losing access while here (a live
  // update, FR-16) is said plainly above the page.
  const [known, setKnown] = useState<{ id: string; name: string } | null>(null);
  if (workspaceId && workspaceName && !workspaceUnavailable && (known?.id !== workspaceId || known.name !== workspaceName)) {
    setKnown({ id: workspaceId, name: workspaceName });
  }
  const lostAccess = Boolean(workspaceUnavailable && known && known.id === workspaceId);

  const sidebarExpanded = useUiStore((state) => state.isSidebarOpen);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);
  const mobileNavOpen = useUiStore((state) => state.isMobileNavOpen);
  const setMobileNavOpen = useUiStore((state) => state.setMobileNavOpen);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const setCommandPaletteOpen = useUiStore((state) => state.setCommandPaletteOpen);
  useCommandShortcuts();
  const mobileCloseRef = useRef<HTMLButtonElement>(null);
  const mobilePanelRef = useRef<HTMLElement>(null);
  const previousPathname = useRef(pathname);
  const { slot, slotRef } = useTopBarSlot();

  useEffect(() => {
    if (!mobileNavOpen) return;

    const mobileTrigger = mobileTriggerRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    mobileCloseRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (mobilePanelRef.current?.querySelector("details[open]")) return;
        event.preventDefault();
        setMobileNavOpen(false);
        return;
      }
      if (event.key !== "Tab" || !mobilePanelRef.current) return;

      const focusable = Array.from(
        mobilePanelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), summary, input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      mobileTrigger?.focus();
    };
  }, [mobileNavOpen, setMobileNavOpen]);

  useEffect(() => {
    if (previousPathname.current !== pathname) {
      previousPathname.current = pathname;
      setMobileNavOpen(false);
    }
  }, [pathname, setMobileNavOpen]);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 801px)");
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileNavOpen(false);
    };
    media.addEventListener("change", closeOnDesktop);
    return () => media.removeEventListener("change", closeOnDesktop);
  }, [setMobileNavOpen]);

  const sidebarContent = (
    <SidebarContent
      collapsed={sidebarExpanded === false}
      pathname={pathname}
      workspaceId={visibleWorkspaceId}
      workspaceName={workspaceName}
      workspaces={workspaces}
      workspacesLoading={workspacesQuery.isLoading}
      workspacesError={workspacesQuery.isError}
      onRetryWorkspaces={() => void workspacesQuery.refetch()}
      hasMoreWorkspaces={Boolean(workspacesQuery.hasNextPage)}
      loadingMoreWorkspaces={workspacesQuery.isFetchingNextPage}
      onLoadMoreWorkspaces={() => void workspacesQuery.fetchNextPage()}
      user={user!}
      guest={isGuest}
      onToggle={toggleSidebar}
    />
  );

  const contextName = workspaceUnavailable
    ? "Workspace unavailable"
    : workspaceName ?? (workspaceId ? "Loading workspace" : pageName(pathname));

  return (
    <LiveProvider userId={user!.id}>
    {/* H3 slots (providers): real-time rows replace their own placeholder with one line. */}
    <PresenceProvider userId={user!.id}>
    <ServiceWorkerRegistrar />
    {/* /H3 slots */}
    <div className={`min-h-screen bg-canvas text-text-primary min-[801px]:grid min-[801px]:transition-[grid-template-columns] min-[801px]:duration-150 motion-reduce:transition-none ${sidebarExpanded ? "min-[801px]:grid-cols-[248px_minmax(0,1fr)]" : "min-[801px]:grid-cols-[4.5rem_minmax(0,1fr)]"}`}>
      <a href="#main-content" className="sr-only z-[60] rounded-sm bg-surface px-3 py-2 text-sm font-medium text-text-primary focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <PreferencesSync workspaceId={isGuest || checkingGuest ? undefined : visibleWorkspaceId} />
      <SmoothScroll />

      <aside
        aria-label="Application sidebar"
        inert={mobileNavOpen}
        // The line on its edge (dark only) is under the rows, so the current
        // page's row crosses it.
        className="sticky top-0 z-30 hidden h-dvh min-w-0 self-start bg-sidebar text-sidebar-text before:absolute before:inset-y-0 before:right-0 before:w-px before:bg-sidebar-edge min-[801px]:block [&>*]:relative"
      >
        {sidebarContent}
      </aside>

      <div inert={mobileNavOpen} className="min-h-screen min-w-0">
        {/* Under 801 px the menu is a bar of its own, which stays in view; the
            page's bar scrolls with the page. */}
        <header className="contents">
          <div className="sticky top-0 z-20 flex min-h-[60px] items-center justify-between gap-3 bg-sidebar px-5 py-2 text-sidebar-text-strong min-[801px]:hidden">
            <span className="flex min-w-0 items-center gap-[11px] font-serif text-[1.1875rem] font-semibold leading-normal">
              <LogoMark width={34} /><span className="min-w-0 truncate">{contextName}</span>
            </span>
            <span className="flex shrink-0 items-center gap-3 min-[380px]:gap-5">
              <button type="button" onClick={() => setCommandPaletteOpen(true)} className="min-h-11 rounded-sm">Search<span className="sr-only"> or ask why</span></button>
              <NotificationDropdown compact />
              <button
                ref={mobileTriggerRef}
                type="button"
                aria-expanded={mobileNavOpen}
                aria-controls="mobile-workspace-navigation"
                onClick={() => setMobileNavOpen(true)}
                className="min-h-11 rounded-sm"
              >
                Menu<span className="sr-only">, open navigation</span>
              </button>
            </span>
          </div>
          <div className="flex min-h-[81px] flex-wrap items-center justify-between gap-x-6 gap-y-2.5 border-b border-border bg-canvas px-5 py-[18px] min-[801px]:sticky min-[801px]:top-0 min-[801px]:z-20 min-[801px]:px-12">
            <ShellBreadcrumb pathname={pathname} workspaceId={visibleWorkspaceId} workspaceName={contextName} guest={isGuest} held={Boolean(held)} />
            <LiveStatusNote />
            <div ref={slotRef} className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden min-[801px]:ml-auto min-[801px]:justify-end" />
          </div>
        </header>

        <main id="main-content" className="w-full min-w-0 max-w-none wrap-anywhere px-5 pb-12 pt-8 min-[801px]:px-12">
          {lostAccess ? (
            <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-sm border border-border-subtle bg-surface px-5 py-4">
              <p className="font-serif text-[1.25rem] text-text-primary">You no longer have access to {known!.name}.</p>
              <Link href="/workspace" className="inline-flex min-h-10 items-center text-sm font-semibold text-brand-link hover:text-brand-link-hover">Go to Home</Link>
            </div>
          ) : null}
          <GuestDirectoryProvider workspaceId={visibleWorkspaceId} viewerIsGuest={isGuest}>
            <TopBarSlotProvider slot={slot}>{held
              ? <TwoStepGate key={held.id} workspaceId={held.id} workspaceName={held.name} onSettingUp={(on) => setSettingUp(on ? held : null)} />
              : offLimits ? <LoadingState label="Loading…" /> : children}</TopBarSlotProvider>
          </GuestDirectoryProvider>
        </main>
        <CommandPalette />
        <ShortcutsSheet />
        <CreateWorkspaceDialog />
      </div>

      {mobileNavOpen ? (
        <div className="fixed inset-0 z-50 min-[801px]:hidden">
          <button type="button" aria-label="Close navigation" className="absolute inset-0 bg-black/35" onClick={() => setMobileNavOpen(false)} />
          <aside
            ref={mobilePanelRef}
            id="mobile-workspace-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="Workspace navigation"
            tabIndex={-1}
            className="relative z-10 flex h-full w-[min(20rem,calc(100%-2.5rem))] flex-col bg-sidebar text-sidebar-text"
          >
            <div className="min-h-0 flex-1">
              <SidebarContent
                collapsed={false}
                close={<button ref={mobileCloseRef} type="button" aria-label="Close navigation" className={`${railRowButton()} !size-11`} onClick={() => setMobileNavOpen(false)}>
                  <AppIcon name="close" />
                </button>}
                onNavigate={() => setMobileNavOpen(false)}
                pathname={pathname}
                workspaceId={visibleWorkspaceId}
                workspaceName={workspaceName}
                workspaces={workspaces}
                workspacesLoading={workspacesQuery.isLoading}
                workspacesError={workspacesQuery.isError}
                onRetryWorkspaces={() => void workspacesQuery.refetch()}
                hasMoreWorkspaces={Boolean(workspacesQuery.hasNextPage)}
                loadingMoreWorkspaces={workspacesQuery.isFetchingNextPage}
                onLoadMoreWorkspaces={() => void workspacesQuery.fetchNextPage()}
                user={user!}
                guest={isGuest}
              />
            </div>
          </aside>
        </div>
      ) : null}
    </div>
    </PresenceProvider>
    </LiveProvider>
  );
}

export function WorkspaceShellLoading() {
  return (
    <div className="min-h-screen bg-canvas min-[801px]:grid min-[801px]:grid-cols-[248px_minmax(0,1fr)]" role="status" aria-label="Checking your session">
      <aside aria-hidden="true" className="sticky top-0 hidden h-dvh min-w-0 self-start bg-sidebar px-3.5 py-5 min-[801px]:block">
        <div className="h-12 animate-pulse rounded-sm bg-sidebar-hover motion-reduce:animate-none" />
        <div className="mt-3 h-[42px] rounded-sm border border-sidebar-field-line bg-sidebar-field" />
        <div className="mt-3.5">{[1, 2, 3].map((row) => <div key={row} className={railWaiting} />)}</div>
      </aside>
      <div className="min-w-0">
        <div aria-hidden="true" className="h-[60px] bg-sidebar min-[801px]:hidden" />
        <header aria-hidden="true" className="h-[81px] border-b border-border bg-canvas" />
        <main className="px-5 py-8 min-[801px]:px-12" aria-live="polite">
          <p className="text-sm text-text-muted">Checking your session...</p>
        </main>
      </div>
    </div>
  );
}
