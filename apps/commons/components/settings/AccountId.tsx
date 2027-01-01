"use client";

import { Check, Copy } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/Button";

// The account's id with a copy button (Public Premises TDD, "The screen"): how
// the owner finds the value for PREMISE_CURATORS. It is not a secret.
export function AccountId({ id }: { id: string }) {
  const text = useRef<HTMLElement>(null);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setState("copied");
    } catch {
      // The browser refused: select it, so one key press copies it.
      if (text.current) window.getSelection()?.selectAllChildren(text.current);
      setState("failed");
    }
  };
  return <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border-subtle px-5 py-4 first:border-t-0">
    <div className="min-w-0 flex-[1_1_14rem]">
      <p className="text-sm font-medium text-text-primary">Account ID</p>
      <p className="mt-0.5 text-xs leading-snug text-text-muted">Names this account in server settings. It is not a secret.</p>
    </div>
    <code ref={text} className="min-w-0 font-mono text-sm text-text-secondary wrap-anywhere">{id}</code>
    <Button size="sm" aria-label="Copy account ID" icon={state === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} onClick={() => void copy()}>{state === "copied" ? "Copied" : "Copy"}</Button>
    <p role="status" className={state === "failed" ? "w-full text-sm text-text-secondary" : "sr-only"}>{state === "copied" ? "Account ID copied." : state === "failed" ? "Your browser did not allow copying. The ID is selected, so you can copy it yourself." : ""}</p>
  </div>;
}
