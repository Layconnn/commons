"use client";

import { UserPlus } from "lucide-react";
import { useState } from "react";

import type { GuestView, PendingGuestInviteView } from "@repo/validators/enterprise";
import { timeAgo } from "@/components/activity/RecentActivity";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { TableFrame, tableClasses } from "@/components/ui/Canopy";
import { NoTwoStep } from "@/components/two-step/NoTwoStep";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useGuestActions, useGuestList } from "@/hooks/useGuests";

import { EndDateField } from "./EndDateField";
import { GuestAccessDrawer } from "./GuestAccessDrawer";
import { InviteGuestDialog } from "./InviteGuestDialog";
import { dayLabel, dayOf, endOfDay, guestError } from "./guestUI";

type Dialog = { kind: "invite" } | { kind: "access" | "ends" | "promote" | "remove"; userId: string } | null;

// Guests (H7 FRD, F4.4, FR-26): who is here from outside, what each can open,
// until when and when they were last active; and the invites still open.
// Needs Invite guests. Updates live: guest.changed refetches guest.list.
export function GuestsPage({ workspaceId }: { workspaceId: string }) {
  const list = useGuestList(workspaceId);
  const { can, role } = useCapabilities(workspaceId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);

  if (!list.data) {
    return list.error
      ? <ErrorState title="Could not load guests" description="Please try again in a moment." onRetry={() => void list.refetch()} retrying={list.isFetching} />
      : <LoadingState label="Loading guests…" />;
  }
  const { guests, pending } = list.data;
  // The dialog follows the list, so a guest who leaves closes it.
  const current = dialog && dialog.kind !== "invite" ? guests.find((guest) => guest.userId === dialog.userId) : undefined;

  return <div className="min-w-0 space-y-10">
    <section aria-labelledby="guests-heading" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="guests-heading" className="type-card-title m-0">{guests.length === 1 ? "1 guest" : `${guests.length.toLocaleString("en-US")} guests`}</h2>
        <Button variant="primary" icon={<UserPlus size={16} aria-hidden="true" />} onClick={() => setDialog({ kind: "invite" })}>Invite a guest</Button>
      </div>
      {guests.length
        ? <GuestTable workspaceId={workspaceId} viewerRole={role} guests={guests} canPromote={can("INVITE_MEMBERS")} onOpen={(kind, userId) => setDialog({ kind, userId })} />
        : <p className="mt-4 border-t border-border pt-5 text-sm leading-6 text-text-secondary">No guests. Invite someone from outside to one channel, page or decision.</p>}
    </section>
    {pending.length ? <PendingInvites workspaceId={workspaceId} pending={pending} /> : null}

    {dialog?.kind === "invite" ? <InviteGuestDialog workspaceId={workspaceId} onClose={close} /> : null}
    {current && dialog?.kind === "access" ? <GuestAccessDrawer workspaceId={workspaceId} guest={current} onClose={close} /> : null}
    {current && dialog?.kind === "ends" ? <EndDateDialog workspaceId={workspaceId} guest={current} onClose={close} /> : null}
    {current && dialog?.kind === "promote" ? <PromoteDialog workspaceId={workspaceId} guest={current} onClose={close} /> : null}
    {current && dialog?.kind === "remove" ? <RemoveDialog workspaceId={workspaceId} guest={current} onClose={close} /> : null}
  </div>;
}

// One table; without the room for six columns each guest stacks, with the column names beside the values.
const cell = `${tableClasses.td} @max-5xl:flex @max-5xl:gap-3 @max-5xl:px-0 @max-5xl:py-1`;
const cellName = "w-24 shrink-0 text-xs font-semibold leading-5 text-text-muted @5xl:hidden";

function GuestTable({ workspaceId, viewerRole, guests, canPromote, onOpen }: { workspaceId: string; viewerRole: string | undefined; guests: GuestView[]; canPromote: boolean; onOpen: (kind: "access" | "ends" | "promote" | "remove", userId: string) => void }) {
  return <div className="@container mt-4 min-w-0"><TableFrame label="Guests">
    <table className={`${tableClasses.table} wrap-break-word @max-5xl:block`}>
      <thead className="@max-5xl:sr-only">
        <tr>{["Guest", "Invited by", "Can open", "Ends", "Last active"].map((name) => <th key={name} scope="col" className={`${tableClasses.th} whitespace-nowrap`}>{name}</th>)}<th scope="col" className={tableClasses.th}><span className="sr-only">Actions</span></th></tr>
      </thead>
      <tbody className="@max-5xl:block">
        {guests.map((guest) => <tr key={guest.userId} className={`${tableClasses.row} @max-5xl:block @max-5xl:py-3.5`}>
          <th scope="row" className={`${tableClasses.td} text-left font-normal @max-5xl:block @max-5xl:px-0 @max-5xl:py-1`}>
            <span className="flex min-w-0 items-center gap-3">
              <UserAvatar name={guest.label} photo={guest.avatarKey} className="size-9" />
              <span className="min-w-0">
                <span className="block wrap-anywhere font-semibold text-text-primary">{guest.label}</span>
                <span className="block wrap-anywhere text-xs text-text-muted">@{guest.username}{guest.emailDomain ? ` · ${guest.emailDomain}` : ""}</span>
                <NoTwoStep workspaceId={workspaceId} userId={guest.userId} viewerRole={viewerRole} />
              </span>
            </span>
          </th>
          <td className={cell}><span aria-hidden="true" className={cellName}>Invited by</span><span className="text-text-secondary">{guest.invitedBy?.label ?? "Unknown"}</span></td>
          <td className={cell}><span aria-hidden="true" className={cellName}>Can open</span><span className="min-w-0 wrap-anywhere text-text-secondary">{sharedSummary(guest)}</span></td>
          <td className={cell}><span aria-hidden="true" className={cellName}>Ends</span><span className="whitespace-nowrap text-text-secondary">{guest.expiresAt ? dayLabel(guest.expiresAt) : "No end date"}</span></td>
          <td className={cell}><span aria-hidden="true" className={cellName}>Last active</span><span className="whitespace-nowrap text-text-secondary">{guest.lastActiveAt ? timeAgo(guest.lastActiveAt) : "Not yet"}</span></td>
          <td className={`${tableClasses.td} @max-5xl:block @max-5xl:px-0 @max-5xl:pb-0 @max-5xl:pt-2`}>
            <span className="flex flex-wrap gap-1 @5xl:max-w-64 @5xl:justify-end @7xl:max-w-none @7xl:flex-nowrap">
              <Button size="sm" aria-label={`Edit access for ${guest.label}`} onClick={() => onOpen("access", guest.userId)}>Edit access</Button>
              <Button size="sm" variant="ghost" aria-label={`Change end date for ${guest.label}`} onClick={() => onOpen("ends", guest.userId)}>Change end date</Button>
              {canPromote ? <Button size="sm" variant="ghost" aria-label={`Make member: ${guest.label}`} onClick={() => onOpen("promote", guest.userId)}>Make member</Button> : null}
              <Button size="sm" variant="ghost" className="!text-danger" aria-label={`Remove ${guest.label}`} onClick={() => onOpen("remove", guest.userId)}>Remove</Button>
            </span>
          </td>
        </tr>)}
      </tbody>
    </table>
  </TableFrame></div>;
}

// "#launch, Press kit and 2 more"
export function sharedSummary(guest: Pick<GuestView, "grants">): string {
  const names = guest.grants.map((grant) => grant.target.title);
  if (!names.length) return "Nothing";
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

function PendingInvites({ workspaceId, pending }: { workspaceId: string; pending: PendingGuestInviteView[] }) {
  const { revokeInvite } = useGuestActions(workspaceId);
  const error = guestError(revokeInvite.error, "Could not revoke the invite. Please try again.");
  return <section aria-labelledby="pending-guests-heading" className="min-w-0">
    <h2 id="pending-guests-heading" className="type-card-title m-0">Waiting to join</h2>
    {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    <ul className="mt-3 border-t border-border">
      {pending.map((invite) => <li key={invite.inviteId} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3 text-sm">
        <span className="min-w-0">
          <span className="block wrap-anywhere font-semibold text-text-primary">{invite.label}</span>
          <span className="block text-xs text-text-muted">{invite.grantCount === 1 ? "1 item" : `${invite.grantCount} items`} · link works until {dayLabel(invite.expiresAt)}</span>
        </span>
        <Button size="sm" variant="ghost" disabled={revokeInvite.isPending} aria-label={`Revoke the invite for ${invite.label}`} onClick={() => revokeInvite.mutate({ workspaceId, inviteId: invite.inviteId })}>Revoke</Button>
      </li>)}
    </ul>
  </section>;
}

type DialogProps = { workspaceId: string; guest: GuestView; onClose: () => void };

function Actions({ onClose, pending, children }: { onClose: () => void; pending: boolean; children: React.ReactNode }) {
  return <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end"><Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>{children}</div>;
}

function EndDateDialog({ workspaceId, guest, onClose }: DialogProps) {
  const { setExpiry } = useGuestActions(workspaceId);
  const [day, setDay] = useState(guest.expiresAt ? dayOf(new Date(guest.expiresAt)) : "");
  const error = guestError(setExpiry.error, "Could not change the end date. Please try again.");
  return <Modal title={`How long ${guest.label} stays`} onClose={onClose} busy={setExpiry.isPending}>
    <EndDateField value={day} onChange={setDay} disabled={setExpiry.isPending} />
    {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
    <Actions onClose={onClose} pending={setExpiry.isPending}>
      <Button variant="primary" disabled={setExpiry.isPending} onClick={() => setExpiry.mutate({ workspaceId, userId: guest.userId, expiresAt: day ? endOfDay(day) : null }, { onSuccess: onClose })}>{setExpiry.isPending ? "Saving..." : "Save"}</Button>
    </Actions>
  </Modal>;
}

function PromoteDialog({ workspaceId, guest, onClose }: DialogProps) {
  const { promote } = useGuestActions(workspaceId);
  const error = guestError(promote.error, "Could not make them a member. Please try again.");
  return <Modal title={`Make ${guest.label} a member?`} description="They will see everything members see: every public channel, page, discussion and decision. Their end date goes away." onClose={onClose} busy={promote.isPending} initialFocus="[data-confirm]">
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    <Actions onClose={onClose} pending={promote.isPending}>
      <Button data-confirm="" variant="primary" disabled={promote.isPending} onClick={() => promote.mutate({ workspaceId, userId: guest.userId }, { onSuccess: onClose })}>{promote.isPending ? "Saving..." : "Make member"}</Button>
    </Actions>
  </Modal>;
}

function RemoveDialog({ workspaceId, guest, onClose }: DialogProps) {
  const { remove } = useGuestActions(workspaceId);
  const error = guestError(remove.error, "Could not remove them. Please try again.");
  return <Modal title={`Remove ${guest.label}?`} description="They lose access at once. What they wrote stays, under their name." onClose={onClose} busy={remove.isPending} initialFocus="[data-confirm]">
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    <Actions onClose={onClose} pending={remove.isPending}>
      <Button data-confirm="" variant="danger" disabled={remove.isPending} onClick={() => remove.mutate({ workspaceId, userId: guest.userId }, { onSuccess: onClose })}>{remove.isPending ? "Removing..." : "Remove guest"}</Button>
    </Actions>
  </Modal>;
}
