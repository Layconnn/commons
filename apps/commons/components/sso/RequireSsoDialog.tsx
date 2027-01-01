"use client";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";

// What requiring SSO does, before it does it (H7 FRD, F9.3, FR-62).
export function RequireSsoDialog({ domains, affected, busy, error, onConfirm, onClose }: {
  domains: string[];
  affected: number;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const people = affected === 1 ? "1 member" : `${affected} members`;
  return <Modal title={`Require SSO for ${domains.join(", ")}?`} initialFocus="[data-cancel]" onClose={onClose} busy={busy}>
    <div className="space-y-4">
      <ul className="m-0 list-disc space-y-2 pl-5 text-sm leading-6 text-text-secondary">
        <li>{affected ? <>This changes how <strong className="font-semibold text-text-primary">{people}</strong> {affected === 1 ? "signs" : "sign"} in. Passwords, Google and GitHub stop working for them.</> : "No member has an address at these domains yet. Anyone who joins with one will have to use SSO."}</li>
        <li>Their other sessions end now, and they sign in again with SSO.</li>
        <li>You keep your usual sign-in as the owner, so a problem at your provider can’t lock you out.</li>
      </ul>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button data-cancel="" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={onConfirm} disabled={busy}>{busy ? "Requiring SSO…" : "Require SSO"}</Button>
      </div>
    </div>
  </Modal>;
}
