"use client";

import type { ReactNode } from "react";

import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";

import { Modal } from "./Modal";

// The dialog behind one action on one item: what will happen, any fields it
// needs, and a button that says what it does ("Remove guest", not "OK").
// It stays open with the error when the action fails. It is drawn over the
// whole page, also from inside another dialog or a column of its own. A
// destructive one starts on Cancel, so a stray Enter does nothing.
export function ActionModal({ title, description, confirmLabel, busyLabel, danger = false, busy = false, disabled = false, error, onConfirm, onClose, children }: {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  /** What the button says while it works: "Removing…". */
  busyLabel?: string;
  danger?: boolean;
  busy?: boolean;
  /** The fields are not ready to be sent. */
  disabled?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return <DialogLayer><Modal title={title} description={description} onClose={onClose} busy={busy} initialFocus={children ? undefined : danger ? "[data-cancel]" : "[data-confirm]"}>
    <form noValidate onSubmit={(event) => { event.preventDefault(); if (!busy && !disabled) onConfirm(); }}>
      {children}
      {error ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{error}</p> : null}
      <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button data-cancel="" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button data-confirm="" type="submit" variant={danger ? "danger" : "primary"} disabled={busy || disabled}>{busy ? busyLabel ?? "Saving…" : confirmLabel}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}
