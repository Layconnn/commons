"use client";

import { Check, Copy } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/Button";

// A secret shown once, with Copy and a warning (H7 FR-32, FR-45, FR-64): API
// tokens, webhook signing secrets and SCIM tokens. Use it inside a Modal with
// initialFocus="[data-copy-secret]".
export function TokenReveal({ label, secret, onDone }: {
  label: string;
  secret: string;
  onDone: () => void;
}) {
  const id = useId();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try { await navigator.clipboard.writeText(secret); setCopied("copied"); } catch { setCopied("failed"); }
  };
  return <div className="space-y-4">
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-text-primary">{label}</label>
      <div className="mt-1.5 flex min-w-0 gap-2">
        <input id={id} readOnly value={secret} autoComplete="off" spellCheck={false} aria-describedby={`${id}-note`} onFocus={(event) => event.target.select()} className="min-h-10 min-w-0 flex-1 pointer-coarse:min-h-11 rounded-sm border border-control-border bg-surface px-3 font-mono text-xs text-text-primary" />
        <Button data-copy-secret="" variant="primary" className="min-h-10" onClick={() => void copy()} icon={copied === "copied" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}>{copied === "copied" ? "Copied" : "Copy"}</Button>
      </div>
      <p role="status" className={copied === "idle" ? "sr-only" : "mt-2 text-sm text-text-secondary"}>{copied === "failed" ? "Could not copy. Select the text and copy it yourself." : copied === "copied" ? "Copied. Keep it somewhere safe." : ""}</p>
    </div>
    <p id={`${id}-note`} className="border-l-2 border-warning px-3 text-sm leading-6 text-text-secondary"><strong className="text-text-primary">You won&rsquo;t see this again.</strong> Commons keeps only a fingerprint of it, so store it before you close this.</p>
    <div className="flex justify-end"><Button className="min-h-10" onClick={onDone}>Done</Button></div>
  </div>;
}
