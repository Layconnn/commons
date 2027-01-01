"use client";

import { useId } from "react";

import { Button } from "@/components/ui/Button";
import { GUEST_EXPIRY_MAX_DAYS, GUEST_EXPIRY_PRESETS_DAYS } from "@/lib/enterprise/limits";

import { daysAhead, fieldClasses } from "./guestUI";

// When a guest's access ends (FR-25): a day, a preset, or never ("").
export function EndDateField({ value, onChange, disabled = false }: { value: string; onChange: (day: string) => void; disabled?: boolean }) {
  const id = useId();
  return <div>
    <label htmlFor={id} className="block text-sm font-semibold text-text-primary">Access ends</label>
    <div className="mt-1.5 flex flex-wrap items-center gap-2">
      <input id={id} type="date" value={value} min={daysAhead(1)} max={daysAhead(GUEST_EXPIRY_MAX_DAYS)} disabled={disabled} aria-describedby={`${id}-help`}
        onChange={(event) => onChange(event.target.value)} className={`${fieldClasses} !w-auto flex-[1_1_10rem]`} />
      {GUEST_EXPIRY_PRESETS_DAYS.map((days) => <Button key={days} size="sm" aria-pressed={value === daysAhead(days)} disabled={disabled} onClick={() => onChange(daysAhead(days))}>In {days} days</Button>)}
      <Button size="sm" aria-pressed={!value} disabled={disabled} onClick={() => onChange("")}>No end date</Button>
    </div>
    <p id={`${id}-help`} className="mt-1.5 text-xs leading-5 text-text-muted">{value ? "They are removed after this day. Whoever invited them hears three days before." : "They stay until someone removes them."}</p>
  </div>;
}
