"use client";

import type { ReactNode } from "react";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";

// One question before something that is hard to take back.
export function ConfirmDialog({ title, children, confirm, working, danger = false, busy, error, onConfirm, onClose }: {
  title: string;
  children: ReactNode;
  confirm: string;
  working: string;
  danger?: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return <Modal title={title} initialFocus="[data-cancel]" onClose={onClose} busy={busy}>
    <div className="space-y-4">
      <div className="text-sm leading-6 text-text-secondary">{children}</div>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button data-cancel="" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} disabled={busy}>{busy ? working : confirm}</Button>
      </div>
    </div>
  </Modal>;
}
