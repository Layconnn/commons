"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

import { dialogPanelClasses, dialogTitleClasses, overlayLabelClasses, scrimClasses } from "@/components/ui/overlay";

// The modal the poll dialogs share: a bottom sheet on phones, a centred
// panel from small screens up, focus kept inside and returned on close
// (WCAG 2.2: 2.1.2, 2.4.3, 2.4.11).
export function PollModal({ titleId, label, title, description, busy, onClose, children, footer, returnFocus }: {
  titleId: string;
  label: string;
  title: string;
  description?: ReactNode;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
  // The control that opened it, focused again on close.
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]");
    (first ?? dialogRef.current)?.focus();
    const opener = returnFocus?.current ?? null;
    return () => { requestAnimationFrame(() => opener?.focus()); };
  }, [returnFocus]);
  return <div className={`${scrimClasses} z-50 flex items-end justify-center sm:items-center sm:p-4`} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }} onKeyDown={(event) => {
    if (event.key === "Escape" && !busy) { event.stopPropagation(); onClose(); }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const controls = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]"));
    const first = controls[0]; const last = controls[controls.length - 1];
    if (first && last && (event.shiftKey ? document.activeElement === first || document.activeElement === dialogRef.current : document.activeElement === last || document.activeElement === dialogRef.current)) {
      event.preventDefault(); (event.shiftKey ? last : first).focus();
    }
  }}>
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? `${titleId}-description` : undefined} className={`${dialogPanelClasses} max-h-[92dvh] w-full max-w-xl overflow-y-auto p-4 pb-[max(env(safe-area-inset-bottom),1rem)] sm:p-6`}>
      <p className={overlayLabelClasses}>{label}</p>
      <h2 id={titleId} className={`${dialogTitleClasses} mt-1.5`}>{title}</h2>
      {description ? <div id={`${titleId}-description`} className="mt-2 wrap-anywhere text-sm leading-6 text-text-secondary">{description}</div> : null}
      {children}
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">{footer}</div>
    </div>
  </div>;
}

export const pollFieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted !outline-none hover:border-text-muted focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-60";
