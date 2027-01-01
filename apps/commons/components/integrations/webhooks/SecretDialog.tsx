"use client";

import { Check, Copy } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";

// The signing secret, shown once: after an endpoint is added and after a
// rotation (H7 FRD, FR-44). It lives only in this dialog's props; closing it
// forgets it, and no query returns it again.
export function SecretDialog({ host, secret, rotated, onClose }: { host: string; secret: string; rotated: boolean; onClose: () => void }) {
  const ids = { field: useId(), warning: useId() };
  const field = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopy("copied");
    } catch {
      field.current?.select();
      setCopy("failed");
    }
  };
  return <Modal title={rotated ? "New signing secret" : "Endpoint added"} initialFocus="[data-copy-secret]" onClose={onClose}
    description={rotated ? `Put this secret in ${host}. Deliveries are signed with the old and the new secret for 24 hours, so you can switch without missing any.` : `Use this secret in ${host} to check that a delivery came from Commons.`}>
    <div className="space-y-4">
      <div>
        <label htmlFor={ids.field} className="text-sm font-semibold text-text-primary">Signing secret</label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input ref={field} id={ids.field} readOnly value={secret} aria-describedby={ids.warning} onFocus={(event) => event.target.select()} spellCheck={false}
            className="min-h-10 w-full min-w-0 rounded-[10px] border border-control-border bg-surface-subtle px-3 font-mono text-xs text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25" />
          <Button data-copy-secret="" className="min-h-10" aria-label="Copy signing secret" icon={copy === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} onClick={() => void copySecret()}>
            {copy === "copied" ? "Copied" : "Copy"}
          </Button>
        </div>
        <p role="status" className={`m-0 text-xs text-text-secondary ${copy === "idle" ? "sr-only" : "mt-2"}`}>
          {copy === "copied" ? "Signing secret copied." : copy === "failed" ? "Copying didn't work. The secret is selected; copy it with your keyboard." : ""}
        </p>
      </div>
      <p id={ids.warning} className="m-0 rounded-[10px] border-l-2 border-attention bg-attention-soft px-3 py-2 text-sm text-attention-text">You won&rsquo;t see this again. Keep it somewhere safe, like your server&rsquo;s secret store.</p>
      <div className="flex justify-end border-t border-border-subtle pt-4">
        <Button variant="primary" onClick={onClose}>Done</Button>
      </div>
    </div>
  </Modal>;
}
