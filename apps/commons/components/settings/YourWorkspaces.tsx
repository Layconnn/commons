"use client";

import { ArrowUpRight, Bell, Crown, LogOut, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ActionModal } from "@/components/common/ActionModal";
import { LEVELS } from "@/components/settings/NotificationPreferences";
import { YourPermissions } from "@/components/permissions/YourPermissions";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { useWorkspaceSwitcherList } from "@/hooks/useWorkspace";
import { trpc } from "@/lib/trpc/api-client";
import { workspaceInitials } from "@/lib/workspace-identity";

// Settings PRD, FR-14: every workspace you're in, how much of it reaches you,
// and leaving it. An owner hands the workspace on before leaving.

const ROLE = { OWNER: "Owner", ADMIN: "Admin", MEMBER: "Member", GUEST: "Guest" } as const;
const notice = "border-l-[3px] px-3 py-2 text-sm";

export function YourWorkspaces({ titleId }: { titleId: string }) {
  const utils = trpc.useUtils();
  const workspaces = useWorkspaceSwitcherList();
  const levels = trpc.preferences.notificationLevels.useQuery();
  const leave = trpc.workspace.leave.useMutation();
  const [dialog, setDialog] = useState<{ kind: "permissions" | "leave"; id: string } | null>(null);
  const close = () => setDialog(null);
  const open = (kind: "permissions" | "leave", id: string) => { setLeft(null); leave.reset(); setDialog({ kind, id }); };
  const [left, setLeft] = useState<string | null>(null);
  const list = workspaces.data?.pages.flatMap((page) => page.items) ?? [];
  const current = list.find((item) => item.workspaceId === dialog?.id);
  const levelOf = (workspaceId: string) => {
    const level = levels.data?.find((row) => row.workspaceId === workspaceId)?.level ?? "ALL";
    return LEVELS.find((item) => item.level === level)?.label ?? "Everything";
  };

  const confirmLeave = (workspaceId: string, name: string) => {
    leave.mutate({ workspaceId }, {
      onSuccess: async () => {
        close();
        setLeft(`You left ${name}.`);
        await Promise.all([utils.workspace.listForUser.invalidate(), utils.preferences.get.invalidate(), utils.preferences.notificationLevels.invalidate()]);
      },
    });
  };

  const problem = leave.error
    ? leave.error.data?.code === "CONFLICT" ? "Transfer ownership before leaving this workspace."
      : leave.error.data?.code === "NOT_FOUND" ? "You're no longer a member of that workspace."
        : leave.error.data?.code === "TOO_MANY_REQUESTS" ? "Too many attempts. Wait a minute and try again."
          : "Could not leave the workspace. Try again."
    : null;

  return <section aria-labelledby={titleId} className="mt-7">
    <h2 id={titleId} className="type-card-title m-0 mb-2.5">Your workspaces</h2>
    {list.length ? <>
      <DataTable
        label="Your workspaces"
        rows={list}
        rowKey={(item) => item.workspaceId}
        rowName={(item) => item.name}
        columns={[
          { key: "workspace", header: "Workspace", cell: (item) => <span className="flex min-w-0 items-center gap-2">
            <RowTitle icon={<span aria-hidden="true" className="grid size-8 place-items-center rounded-sm border border-border font-serif text-sm text-text-primary">{workspaceInitials(item.name)}</span>}>
              <Link href={`/workspace/${item.workspaceId}`} className="underline-offset-4 hover:underline">{item.name}</Link>
            </RowTitle>
            {item.twoStepNeeded ? <StatusPill tone="attention" className="shrink-0 whitespace-nowrap">Needs two-step</StatusPill> : null}
          </span> },
          { key: "role", header: "Your role", width: "w-24", from: "sm", cell: (item) => ROLE[item.role] },
          { key: "level", header: "Notifications", width: "w-52", from: "lg", cell: (item) => levelOf(item.workspaceId) },
        ]}
        button={(item) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: `/workspace/${item.workspaceId}` })}
        actions={(item) => [
          // Guests hold no permissions, and two-step comes before anything else.
          ...(item.guest || item.twoStepNeeded ? [] : [{ key: "permissions", label: "Your permissions", icon: ShieldCheck, onSelect: () => open("permissions", item.workspaceId) }]),
          { key: "level", label: "Change notifications", icon: Bell, href: "/settings/notifications/workspaces" },
          item.role === "OWNER"
            ? { key: "transfer", label: "Transfer ownership", icon: Crown, href: `/workspace/${item.workspaceId}/members` }
            : { key: "leave", label: "Leave workspace", icon: LogOut, danger: true, onSelect: () => open("leave", item.workspaceId) },
        ]}
      />
      {list.some((item) => item.role === "OWNER") ? <p className="m-0 mt-2.5 text-xs leading-5 text-text-muted">To leave a workspace you own, transfer its ownership to another member first.</p> : null}
    </> : <p className="m-0 border-t border-border pt-5 text-sm text-text-muted">{workspaces.isLoading ? "Loading your workspaces…" : "You’re not in any workspaces yet."}</p>}
    {current && dialog?.kind === "permissions" ? <YourPermissions workspaceId={current.workspaceId} workspaceName={current.name} onClose={close} /> : null}
    {current && dialog?.kind === "leave" ? <ActionModal title={`Leave ${current.name}?`} description="You’ll lose access to its discussions and decisions, and open review requests to you are withdrawn. An admin can add you back." confirmLabel="Leave workspace" busyLabel="Leaving…" danger
      busy={leave.isPending} error={problem} onClose={close} onConfirm={() => confirmLeave(current.workspaceId, current.name)} /> : null}
    {left ? <p role="status" className={`mt-4 ${notice} border-success bg-callout text-text-primary`}>{left}</p> : null}
  </section>;
}
