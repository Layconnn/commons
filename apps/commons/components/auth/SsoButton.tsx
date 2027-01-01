"use client";

import { KeyRound } from "lucide-react";
import { useRef, useState } from "react";

import { SsoEmailStep } from "./SsoEmailStep";

// "Continue with SSO" on the sign-in and sign-up forms (H7 FR-59). It sits
// inside a form, so nothing here is a submit button or a form of its own.
export function SsoButton({ intent, disabled }: { intent: "login" | "register"; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (open) {
    return <SsoEmailStep intent={intent} disabled={disabled} onCancel={() => {
      setOpen(false);
      requestAnimationFrame(() => button.current?.focus());
    }} />;
  }
  return (
    <button ref={button} type="button" disabled={disabled} onClick={() => setOpen(true)}
      className="flex min-h-[54px] w-full items-center justify-center gap-3 rounded-sm border border-control-border bg-surface px-5 py-2 text-[1.0625rem] font-semibold text-text-primary transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-65">
      <KeyRound size={18} aria-hidden="true" />
      Continue with SSO
    </button>
  );
}
