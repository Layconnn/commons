"use client";

import { Check, Copy } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";

// A value to paste somewhere else, such as a DNS record or the redirect URI.
export function CopyField({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      field.current?.select();
      setState("failed");
    }
  };
  return <div className="min-w-0">
    <label htmlFor={id} className="text-xs font-semibold text-text-secondary">{label}</label>
    <div className="mt-1 flex min-w-0 gap-2">
      <input ref={field} id={id} readOnly value={value} spellCheck={false} onFocus={(event) => event.target.select()}
        className="min-h-9 w-full min-w-0 pointer-coarse:min-h-11 rounded-sm border border-control-border bg-surface-subtle px-3 font-mono text-xs text-text-primary" />
      <Button size="sm" aria-label={copyLabel} icon={state === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} onClick={() => void copy()}>{state === "copied" ? "Copied" : "Copy"}</Button>
    </div>
    <p role="status" className={`m-0 text-xs text-text-secondary ${state === "failed" ? "mt-1.5" : "sr-only"}`}>
      {state === "copied" ? `${label} copied.` : state === "failed" ? "Copying didn't work. The value is selected; copy it with your keyboard." : ""}
    </p>
  </div>;
}
