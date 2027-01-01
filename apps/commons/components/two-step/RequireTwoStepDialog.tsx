"use client";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";

// What requiring two-step does, before it does it (H7 FRD, FR-81).
export function RequireTwoStepDialog({ workspaceName, without, ssoEnabled, busy, error, onConfirm, onClose }: {
  workspaceName: string;
  without: number;
  ssoEnabled: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const one = without === 1;
  return <Modal title={`Require two-step sign-in in ${workspaceName}?`} initialFocus="[data-cancel]" onClose={onClose} busy={busy}>
    <div className="space-y-4">
      <ul className="m-0 list-disc space-y-2 pl-5 text-sm leading-6 text-text-secondary">
        {without ? <>
          <li><strong className="font-semibold text-text-primary">{one ? "1 person doesn’t" : `${without} people don’t`}</strong> have two-step sign-in yet. {one ? "They stay" : "They all stay"} signed in, but can’t open {workspaceName} until they turn it on.</li>
          <li>When they open {workspaceName}, Commons shows them how. It takes about a minute, and they go straight in afterwards.</li>
          <li>Until then they get no notifications or emails from {workspaceName}, and their personal API tokens can’t read it.</li>
        </> : <li>Everyone here already has two-step sign-in, so nothing changes for them. New people will need it too.</li>}
        {ssoEnabled ? <li>People who sign in with this workspace’s SSO don’t need it. Your identity provider handles it for them.</li> : null}
      </ul>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button data-cancel="" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={onConfirm} disabled={busy}>{busy ? "Requiring two-step…" : "Require two-step"}</Button>
      </div>
    </div>
  </Modal>;
}
