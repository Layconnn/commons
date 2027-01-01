"use client";

import Link from "next/link";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { AppIcon } from "@/components/common/AppIcon";
import { UserAvatar } from "@/components/common/UserAvatar";
import { resolveUserIdentity } from "@/lib/user-identity";
import { ThemeModePicker } from "@/components/theme/ThemeModePicker";
import { StatusMenu } from "@/components/presence/StatusMenu";
import { useDismissibleDetails } from "@/components/shell/useDismissibleDetails";
import { menuItemClasses, solidPanelClasses } from "@/components/ui/overlay";
import { InstallItem } from "@/components/pwa/InstallItem";

export function AccountMenu({
  user,
  collapsed = false,
}: {
  user: { name: string | null; username: string; email: string };
  collapsed?: boolean;
}) {
  const { detailsRef, summaryRef } = useDismissibleDetails();
  const identity = resolveUserIdentity(user);
  const label = identity.label;

  return (
    <details ref={detailsRef} className="group relative">
      <summary
        ref={summaryRef}
        // Named by its visible name and username (WCAG 2.5.3); collapsed,
        // only the avatar shows, so it needs a label.
        aria-label={collapsed ? `${label}, account menu` : undefined}
        title={collapsed ? label : undefined}
        className={`flex min-h-11 w-full cursor-pointer list-none items-center gap-2.5 rounded-sm text-left text-sidebar-text-strong transition-colors duration-150 ease-out hover:bg-sidebar-hover ${collapsed ? "justify-center" : "px-3.5"}`}
      >
        {collapsed ? <span aria-hidden="true" className="contents"><UserAvatar name={identity.avatarName} photo={identity.photo} className="size-8 !bg-mint !text-on-mint" /></span> : (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.96875rem] font-semibold leading-[1.3]">{label}</span>{" "}
              <span className="block truncate text-[0.84375rem] leading-[1.3] text-sidebar-text">{user.username}</span>
              <span className="sr-only">, account menu</span>
            </span>
            <AppIcon name="chevron" className="size-4 shrink-0 text-sidebar-muted transition-transform group-open:rotate-180" />
          </>
        )}
      </summary>
      <div className={`${solidPanelClasses} absolute bottom-full z-30 mb-2 w-[min(18rem,calc(100vw-2rem))] p-1.5 ${collapsed ? "left-full ml-2" : "left-0"}`}>
        <div className="flex items-center gap-2.5 border-b border-border-subtle px-2 pb-3 pt-2">
          <UserAvatar name={identity.avatarName} photo={identity.photo} className="size-9" />
          <div className="min-w-0">
          <p className="truncate text-sm font-medium text-text-primary">{label}</p>
          <p className="truncate text-xs text-text-muted">{user.email}</p>
          </div>
        </div>
        {/* H3 slots (account menu): real-time rows replace their own placeholder with one line. */}
        <StatusMenu />
        <InstallItem />
        {/* /H3 slots */}
        {/* Spaced by this box: a fieldset puts its own padding under its legend. */}
        <div className="border-b border-border-subtle px-2.5 pb-3 pt-2"><ThemeModePicker /></div>
        <Link href="/settings" className={`${menuItemClasses} mt-1.5`}><AppIcon name="settings" />Settings</Link>
        <div className="border-t border-border-subtle pt-1.5 mt-1.5">
          <SignOutButton />
        </div>
      </div>
    </details>
  );
}
