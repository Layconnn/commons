"use client";

import { useId } from "react";

// Fields for the dialogs of the work lists (components/common/ActionModal.tsx).

const look = "mt-1.5 min-h-10 w-full min-w-0 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary pointer-coarse:min-h-11 disabled:opacity-60";
const labelLook = "block text-sm font-semibold text-text-primary";

export type SelectOption = { value: string; label: string; disabled?: boolean };

export function SelectField({ label, value, options, onChange, disabled, hint }: {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const id = useId();
  return <div className="min-w-0">
    <label htmlFor={id} className={labelLook}>{label}</label>
    <select id={id} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} aria-describedby={hint ? `${id}-hint` : undefined} className={look}>
      {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
    </select>
    {hint ? <p id={`${id}-hint`} className="m-0 mt-1.5 text-sm text-text-secondary">{hint}</p> : null}
  </div>;
}

export function TextField({ label, value, onChange, disabled, maxLength }: { label: string; value: string; onChange: (value: string) => void; disabled?: boolean; maxLength?: number }) {
  const id = useId();
  return <div className="min-w-0">
    <label htmlFor={id} className={labelLook}>{label}</label>
    <input id={id} type="text" value={value} disabled={disabled} maxLength={maxLength} onChange={(event) => onChange(event.target.value)} className={look} />
  </div>;
}

/** A day as YYYY-MM-DD, or "" for none. */
export function DayField({ label, value, onChange, disabled, clearLabel }: { label: string; value: string; onChange: (value: string) => void; disabled?: boolean; clearLabel: string }) {
  const id = useId();
  return <div className="min-w-0">
    <label htmlFor={id} className={labelLook}>{label}</label>
    <input id={id} type="date" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={look} />
    <button type="button" disabled={disabled || !value} onClick={() => onChange("")} className="mt-1.5 inline-flex min-h-9 items-center rounded-sm text-sm text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring disabled:text-text-muted disabled:no-underline pointer-coarse:min-h-11">{clearLabel}</button>
  </div>;
}
