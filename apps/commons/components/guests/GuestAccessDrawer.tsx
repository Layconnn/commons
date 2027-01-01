"use client";

import { useState } from "react";

import type { GuestAccess, GuestView } from "@repo/validators/enterprise";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { useGuestActions } from "@/hooks/useGuests";

import { GuestItemPicker, KindIcon } from "./GuestItemPicker";
import { accessLabel, fieldClasses, grantInput, guestError } from "./guestUI";

// Edit access (H7 FRD, F4.4, FR-22): what one guest can open, changed one
// item at a time. Each change saves at once and reaches their open tabs live.
export function GuestAccessDrawer({ workspaceId, guest, onClose }: { workspaceId: string; guest: GuestView; onClose: () => void }) {
  const { addGrant, removeGrant } = useGuestActions(workspaceId);
  const [status, setStatus] = useState("");
  const busy = addGrant.isPending || removeGrant.isPending;
  const error = guestError(addGrant.error, "Could not share that. Please try again.") ?? guestError(removeGrant.error, "Could not unshare that. Please try again.");
  const share = (kind: GuestView["grants"][number]["kind"], targetId: string, title: string, access?: GuestAccess) => {
    removeGrant.reset();
    addGrant.mutate({ workspaceId, userId: guest.userId, grant: grantInput(kind, targetId, access) }, { onSuccess: () => setStatus(`${guest.label} can open ${title}.`) });
  };
  const unshare = (grantId: string, title: string) => {
    addGrant.reset();
    removeGrant.mutate({ workspaceId, grantId }, { onSuccess: () => setStatus(`${guest.label} can no longer open ${title}.`) });
  };

  return <Modal title={`What ${guest.label} can open`} description="Changes save as you make them." onClose={onClose}>
    <div className="space-y-5">
      {guest.grants.length ? <ul aria-label="Shared now" className="rounded-sm border border-border">
        {guest.grants.map((grant) => <li key={grant.id} className="flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border px-3 py-1.5 text-sm first:border-t-0">
          <KindIcon kind={grant.kind} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-text-primary">{grant.target.title}</span>
            {/* An archived or hidden item has no page to open here. */}
            {!grant.target.available && grant.target.id ? <span className="block text-xs text-text-muted">Archived or deleted</span> : null}
          </span>
          {grant.kind === "PAGE" && grant.target.available
            ? <select aria-label={`Access to ${grant.target.title}`} value={grant.access} disabled={busy} className={`${fieldClasses} !w-auto`}
              onChange={(event) => share("PAGE", grant.target.id, grant.target.title, event.target.value as GuestAccess)}>
              <option value="READ">Read</option>
              <option value="COMMENT">Read and comment</option>
            </select>
            : <span className="text-xs text-text-muted">{accessLabel(grant.kind, grant.access)}</span>}
          <Button size="sm" variant="ghost" disabled={busy} aria-label={`Unshare ${grant.target.title}`} onClick={() => unshare(grant.id, grant.target.title)}>Unshare</Button>
        </li>)}
      </ul> : <p className="text-sm leading-6 text-text-secondary">Nothing is shared with {guest.label} right now. They can still sign in and will see an empty page.</p>}
      <GuestItemPicker workspaceId={workspaceId} label="Share something else" taken={new Set(guest.grants.map((grant) => `${grant.kind}:${grant.target.id}`))} disabled={busy}
        onPick={(target) => share(target.kind, target.id, target.title)} />
      <p role="status" className="text-sm text-text-secondary empty:hidden">{status}</p>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex justify-end border-t border-border pt-4"><Button variant="primary" onClick={onClose}>Done</Button></div>
    </div>
  </Modal>;
}
