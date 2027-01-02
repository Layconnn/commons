"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import {
  ArrowLeft,
  Crown,
  LoaderCircle,
  MessageCircle,
  UserCog,
  UserMinus,
} from "lucide-react";

import type { AppRouter } from "@/server/api/root";
import { AddMemberForm } from "@/components/workspace/AddMemberForm";
import { GuestsTabLink } from "@/components/guests/GuestsTabLink";
import { MemberTeams } from "@/components/teams/MemberTeams";
import { InviteLinks } from "@/components/workspace/InviteLinks";
import { directError, useOpenDirect } from "@/components/direct/useDirect";
import { NoTwoStep } from "@/components/two-step/NoTwoStep";
import { useAuth } from "@/hooks/useAuth";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { useWorkspaceMembers } from "@/hooks/useWorkspaceMembers";
import { ActionModal } from "@/components/common/ActionModal";
import { ErrorState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { PresenceDot } from "@/components/presence/PresenceDot";
import { StatusText } from "@/components/presence/StatusText";
import { resolveUserIdentity } from "@/lib/user-identity";
import { DataTable, RowTitle } from "@/components/ui/DataTable";

type Member =
  inferRouterOutputs<AppRouter>["workspace"]["listMembers"]["items"][number];
type MemberDialog = { kind: "role" | "remove" | "transfer"; userId: string };

const roleName = (role: Member["role"]) => role.charAt(0) + role.slice(1).toLowerCase();

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "data" in error
    ? (error as { data?: { code?: string } }).data?.code
    : undefined;
}

function memberDate(value: Date | string): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

export function WorkspaceMembersPanel({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { user } = useAuth();
  const workspace = useWorkspaceDetail(workspaceId, Boolean(user));
  const capabilities = useCapabilities(workspaceId, Boolean(user));
  const {
    members,
    resolveMemberCandidate,
    addMemberByUsername,
    updateRole,
    removeMember,
    transferOwnership,
  } = useWorkspaceMembers(workspaceId, Boolean(workspace.data));
  const allMembers = useMemo(
    () => members.data?.pages.flatMap((page) => page.items) ?? [],
    [members.data],
  );
  const isOwner = Boolean(user && workspace.data?.ownerId === user.id);
  const message = useOpenDirect(workspaceId);
  const messageError = directError(message.error, "Could not open the conversation.");
  const [dialog, setDialog] = useState<MemberDialog | null>(null);
  // Follows the list, so someone who leaves closes their dialog.
  const current = dialog ? allMembers.find((member) => member.userId === dialog.userId) : undefined;
  const [actionError, setActionError] = useState("");
  const [actionStatus, setActionStatus] = useState("");

  const openDialog = (kind: MemberDialog["kind"], userId: string) => {
    setActionError("");
    setActionStatus("");
    setDialog({ kind, userId });
  };

  const change = async (run: () => Promise<unknown>, done: string, failed: (error: unknown) => string) => {
    setActionError("");
    try {
      await run();
      setActionStatus(done);
      setDialog(null);
    } catch (error) {
      setActionError(failed(error));
      void members.refetch();
      void workspace.refetch();
    }
  };
  const refusal = (error: unknown) => errorCode(error) === "FORBIDDEN"
    ? "You no longer have permission for this action."
    : "Could not complete this change. Please try again.";

  const denied =
    workspace.error?.data?.code === "FORBIDDEN" ||
    workspace.error?.data?.code === "UNAUTHORIZED" ||
    workspace.error?.data?.code === "NOT_FOUND";
  const rosterDenied =
    members.error?.data?.code === "FORBIDDEN" ||
    members.error?.data?.code === "UNAUTHORIZED";
  if (denied)
    return (
      <div className="space-y-4">
        <ErrorState
          title="Workspace unavailable"
          description="This workspace is unavailable to your account."
        />
        <Link
          href="/workspace"
          className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-brand-link"
        >
          <ArrowLeft size={16} aria-hidden="true" /> All workspaces
        </Link>
      </div>
    );
  if (workspace.isLoading && !workspace.data)
    return (
      <div
        role="status"
        aria-label="Loading members page"
        className="space-y-6"
      >
        <span className="block h-10 w-64 max-w-full animate-pulse rounded-sm bg-surface-active" />
        <span className="block h-4 w-80 max-w-full animate-pulse rounded-sm bg-surface-subtle" />
        <div className="space-y-3 border-t border-border pt-5">
          {[0, 1, 2].map((item) => (
            <span
              key={item}
              className="block h-14 w-full animate-pulse rounded-sm bg-surface-subtle"
            />
          ))}
        </div>
      </div>
    );
  if (!workspace.data)
    return (
      <div className="space-y-3">
        <ErrorState
          title="Could not load workspace"
          description="Please try again in a moment."
        />
        <button
          type="button"
          onClick={() => void workspace.refetch()}
          className="min-h-11 text-sm font-semibold text-brand-link"
        >
          Try again
        </button>
      </div>
    );

  return (
    <div className="w-full min-w-0 space-y-8 pb-10">
      <header className="canopy-rise border-b border-border pb-7">
        <p className="m-0 text-sm text-text-muted">
          <Link href={`/workspace/${workspaceId}`} className="wrap-anywhere text-brand-link underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-focus-ring">{workspace.data.name}</Link>
          {" · "}/{workspace.data.slug}
        </p>
        <h1 className="type-canopy-title m-0 mt-1 text-[2.125rem] sm:text-[2.875rem]">Members</h1>
        <p className="mt-3 max-w-[60ch] text-sm leading-6 text-text-secondary">
          The people who can contribute to this workspace and the roles they hold.
        </p>
        {/* H7 slots (members header): enterprise rows fill their own component's body. */}
        <GuestsTabLink workspaceId={workspaceId} kind="guests" />
        {/* /H7 slots */}
      </header>
      {rosterDenied ? (
        <div className="max-w-2xl space-y-5">
          <ErrorState
            title="Member directory unavailable"
            description="This directory is not available to your current role or access may have changed."
          />
          {/* A member granted Invite members (H7 FR-16) invites from here. */}
          {capabilities.can("INVITE_MEMBERS") ? <InviteLinks workspaceId={workspaceId} /> : null}
        </div>
      ) : members.isLoading && !members.data ? (
        <div
          role="status"
          aria-label="Loading members"
          className="space-y-3 border-t border-border pt-4"
        >
          <span className="sr-only">Loading members...</span>
          {[0, 1, 2, 3].map((item) => (
            <div
              key={item}
              aria-hidden="true"
              className="flex items-center gap-3 border-b border-border py-3"
            >
              <span className="size-9 shrink-0 animate-pulse rounded-full bg-surface-active" />
              <span className="h-4 w-40 animate-pulse rounded-sm bg-surface-subtle" />
            </div>
          ))}
        </div>
      ) : members.error && !members.data ? (
        <div className="space-y-3">
          <ErrorState
            title="Could not load members"
            description="The directory is temporarily unavailable."
          />
          <button
            type="button"
            onClick={() => void members.refetch()}
            className="min-h-11 text-sm font-semibold text-brand-link"
          >
            Try again
          </button>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-8 min-[1100px]:flex-row min-[1100px]:items-start min-[1100px]:gap-0">
          <section
            aria-labelledby="member-directory-heading"
            className="min-w-0 flex-1 min-[1100px]:mr-10"
          >
            <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="member-directory-heading" className="type-card-title m-0">
                People
              </h2>
              <span className="text-sm text-text-muted">
                {allMembers.length}
                {members.hasNextPage ? "+" : ""}{" "}
                {allMembers.length === 1 && !members.hasNextPage
                  ? "member"
                  : "members"}
              </span>
            </div>
            {messageError ? (
              <p
                role="alert"
                className="mb-4 border-l-[3px] border-danger bg-surface-subtle px-3 py-2.5 text-sm text-danger"
              >
                {messageError}
              </p>
            ) : null}
            {actionStatus ? (
              <p
                role="status"
                className="mb-4 border-l-[3px] border-success bg-callout px-3 py-2.5 text-sm text-text-primary"
              >
                {actionStatus}
              </p>
            ) : null}
            {members.error && members.data ? (
              <div className="mb-4 space-y-2">
                <ErrorState
                  title="Could not refresh members"
                  description="The members already loaded remain visible."
                />
                <button
                  type="button"
                  onClick={() =>
                    void (members.isFetchNextPageError
                      ? members.fetchNextPage()
                      : members.refetch())
                  }
                  className="min-h-11 text-sm font-semibold text-brand-link"
                >
                  Try again
                </button>
              </div>
            ) : null}
            {allMembers.length === 0 ? (
              <p className="border-y border-border py-6 text-sm text-text-secondary">
                No members are available right now.
              </p>
            ) : (
              <DataTable
                label="Members"
                rows={allMembers}
                rowKey={(member) => member.id}
                rowName={(member) => resolveUserIdentity(member.user).label}
                columns={[
                  { key: "member", header: "Member", cell: (member) => {
                    const identity = resolveUserIdentity(member.user);
                    const username = member.user.username && identity.label !== member.user.username ? `@${member.user.username}` : null;
                    return <span className="flex min-w-0 items-center gap-2">
                      <RowTitle note={username} icon={<span className="relative grid">
                        <UserAvatar name={identity.avatarName} photo={identity.photo} className="size-9" />
                        {/* H3 slots (member presence): real-time rows replace their own placeholder with one line. */}
                        <PresenceDot workspaceId={workspaceId} userId={member.userId} label={identity.label} className="absolute right-0 bottom-0" />
                        {/* /H3 slots */}
                      </span>}>{identity.label}</RowTitle>
                      {member.userId === user?.id ? <span className="shrink-0 text-xs text-text-muted">You</span> : null}
                      <NoTwoStep workspaceId={workspaceId} userId={member.userId} viewerRole={workspace.data?.viewerRole} />
                    </span>;
                  } },
                  { key: "role", header: "Role", width: "w-24", from: "sm", cell: (member) => roleName(member.role) },
                  { key: "username", header: "Username", from: "details", cell: (member) => member.user.username ? `@${member.user.username}` : null },
                  { key: "status", header: "Status", width: "w-36", from: "lg", cell: (member) => <StatusText workspaceId={workspaceId} userId={member.userId} /> },
                  /* H7 slots (member teams): enterprise rows fill their own component's body. */
                  { key: "teams", header: "Teams", width: "w-40", from: "lg", cell: (member) => <MemberTeams workspaceId={workspaceId} userId={member.userId} /> },
                  /* /H7 slots */
                  { key: "joined", header: "Joined", width: "w-32", from: "lg", cell: (member) => <time dateTime={new Date(member.createdAt).toISOString()}>{memberDate(member.createdAt)}</time> },
                ]}
                button={(member) => member.userId === user?.id ? null : { key: "message", label: "Message", icon: MessageCircle, disabled: message.isPending, onSelect: () => message.open([member.userId]) }}
                actions={(member) => [
                  ...(isOwner && member.role !== "OWNER" ? [
                    { key: "role", label: "Change role", icon: UserCog, onSelect: () => openDialog("role", member.userId) },
                    { key: "transfer", label: "Transfer ownership", icon: Crown, onSelect: () => openDialog("transfer", member.userId) },
                  ] : []),
                  ...(member.role !== "OWNER" && (isOwner || member.role === "MEMBER") ? [
                    { key: "remove", label: "Remove member", icon: UserMinus, danger: true, onSelect: () => openDialog("remove", member.userId) },
                  ] : []),
                ]}
              />
            )}
            {members.hasNextPage ? (
              <button
                type="button"
                onClick={() => void members.fetchNextPage()}
                disabled={members.isFetchingNextPage}
                className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-sm border border-border bg-surface px-4 text-sm font-semibold text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60"
              >
                {members.isFetchingNextPage ? (
                  <LoaderCircle
                    size={16}
                    className="animate-spin"
                    aria-hidden="true"
                  />
                ) : null}
                {members.isFetchingNextPage
                  ? "Loading members..."
                  : "Load more members"}
              </button>
            ) : null}
          </section>
          <aside aria-label="Add people" className="canopy-rise min-w-0 space-y-6 border-border text-sm max-[1099px]:border-t max-[1099px]:pt-7 min-[1100px]:w-[22rem] min-[1100px]:shrink-0 min-[1100px]:border-l min-[1100px]:pl-7">
            {workspace.data?.viewerRole === "OWNER" || workspace.data?.viewerRole === "ADMIN" ? (
              <div className="border-b border-border pb-6">
                <InviteLinks workspaceId={workspaceId} />
              </div>
            ) : null}
            <div>
              <h2 className="type-card-title m-0">
                Add a teammate
              </h2>
              <p className="mt-2 text-sm leading-6 text-text-secondary">
                Add someone who already has a Commons account. They can join the
                conversation immediately.
              </p>
            </div>
            <AddMemberForm
              workspaceId={workspaceId}
              onResolve={async (values) => {
                try {
                  return await resolveMemberCandidate.mutateAsync(values);
                } catch (error) {
                  if (
                    errorCode(error) === "FORBIDDEN" ||
                    errorCode(error) === "UNAUTHORIZED"
                  ) {
                    void members.refetch();
                    void workspace.refetch();
                  }
                  throw error;
                }
              }}
              onAdd={async (values) => {
                try {
                  await addMemberByUsername.mutateAsync(values);
                } catch (error) {
                  if (
                    errorCode(error) === "FORBIDDEN" ||
                    errorCode(error) === "UNAUTHORIZED"
                  ) {
                    void members.refetch();
                    void workspace.refetch();
                  }
                  throw error;
                }
              }}
              pending={
                resolveMemberCandidate.isPending ||
                addMemberByUsername.isPending
              }
            />
          </aside>
        </div>
      )}

      {current && dialog?.kind === "role" ? (
        <RoleDialog key={current.userId} member={current} busy={updateRole.isPending} error={actionError} onClose={() => setDialog(null)}
          onSave={(role) => void change(
            () => updateRole.mutateAsync({ workspaceId, userId: current.userId, role }),
            `Role updated for ${resolveUserIdentity(current.user).label}.`,
            (error) => errorCode(error) === "FORBIDDEN" ? "You no longer have permission to change roles." : "Could not change that role. Please try again.",
          )} />
      ) : null}
      {current && dialog?.kind === "transfer" ? (
        <ActionModal title="Transfer ownership?" description={`Transfer this workspace to ${resolveUserIdentity(current.user).label}? You will become an admin.`}
          confirmLabel="Transfer ownership" busyLabel="Transferring…" busy={transferOwnership.isPending} error={actionError} onClose={() => setDialog(null)}
          onConfirm={() => void change(
            () => transferOwnership.mutateAsync({ workspaceId, newOwnerUserId: current.userId }),
            `Ownership transferred to ${resolveUserIdentity(current.user).label}. You are now an admin.`,
            // The next owner has no two-step where it is required (FR-86).
            (error) => errorCode(error) === "CONFLICT" && error instanceof Error ? error.message : refusal(error),
          )} />
      ) : null}
      {current && dialog?.kind === "remove" ? (
        <ActionModal title="Remove this member?" description={`${resolveUserIdentity(current.user).label} will lose access to this workspace and its discussions.`}
          confirmLabel="Remove member" busyLabel="Removing…" danger busy={removeMember.isPending} error={actionError} onClose={() => setDialog(null)}
          onConfirm={() => void change(
            () => removeMember.mutateAsync({ workspaceId, userId: current.userId }),
            `${resolveUserIdentity(current.user).label} was removed from the workspace.`,
            refusal,
          )} />
      ) : null}
    </div>
  );
}

function RoleDialog({ member, busy, error, onSave, onClose }: { member: Member; busy: boolean; error: string; onSave: (role: "ADMIN" | "MEMBER") => void; onClose: () => void }) {
  const [role, setRole] = useState<"ADMIN" | "MEMBER">(member.role === "ADMIN" ? "ADMIN" : "MEMBER");
  const label = resolveUserIdentity(member.user).label;
  return <ActionModal title={`Change ${label}’s role`} description="Admins can manage members, discussions and decisions." confirmLabel="Change role" busy={busy} disabled={role === member.role} error={error} onClose={onClose} onConfirm={() => onSave(role)}>
    <label className="block text-sm font-semibold text-text-primary">Role
      <select value={role} disabled={busy} onChange={(event) => setRole(event.target.value as "ADMIN" | "MEMBER")} className="mt-1.5 min-h-10 w-full rounded-sm border border-control-border bg-surface px-3 text-sm font-normal text-text-primary pointer-coarse:min-h-11">
        <option value="MEMBER">Member</option>
        <option value="ADMIN">Admin</option>
      </select>
    </label>
  </ActionModal>;
}
